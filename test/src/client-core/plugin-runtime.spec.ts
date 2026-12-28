import { describe, expect, test, vi } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  createTableDef,
  fullTextIndexName,
  raw,
} from '@my/util/sql-store/interface.ts'
import { openSqliteWasmInThisThread } from '@my/util/sql-store/sqlite-wasm.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { textIndexDef } from '@nomie/client-core/plugin/builtin/text/index.ts'
import { normalizeWord } from '@nomie/client-core/plugin/builtin/text/normalize.ts'
import { records as textRecords } from '@nomie/client-core/plugin/builtin/text/table.ts'
import {
  definePlugin,
  WaitingError,
} from '@nomie/client-core/plugin/definer/index.ts'
import { NotAllowedError } from '@nomie/client-core/errors.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { createWorkspace, startRelayServer } from '../helper/c2c.ts'
import {
  setupPlugins,
  type OperationLog,
  type PluginRuntime,
} from '../helper/client-core.ts'
import { itemPluginDefs, labelPluginDefs } from '../helper/plugin.ts'
import { openStatementGatedConnection } from '../helper/sql-store.ts'

const server = await startRelayServer(48700)
// label の operator は、label と tag の 2 つのプラグインの operation を生成する
const pluginDefs = labelPluginDefs

const uuidv7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function recordEvents(pluginRuntime: PluginRuntime) {
  const applied: {
    operations: StampedOperation[]
    origin: 'local' | 'received' | 'dropped'
  }[] = []
  const broken: { operation: StampedOperation; error: unknown }[] = []
  const invalidOperation: { operation: unknown; error: string }[] = []
  const seqConflict: { operation: StampedOperation; existingId: string }[] = []
  pluginRuntime.addEventListener('applied', ({ detail }) => {
    applied.push(detail)
  })
  pluginRuntime.addEventListener('broken', ({ detail }) => {
    broken.push(detail)
  })
  pluginRuntime.addEventListener('invalidOperation', ({ detail }) => {
    invalidOperation.push(detail)
  })
  pluginRuntime.addEventListener('seqConflict', ({ detail }) => {
    seqConflict.push(detail)
  })
  return { applied, broken, invalidOperation, seqConflict }
}

/** 他の端末 (actor Y) で生成された item プラグインの operation */
function remoteItemOperation(
  props: Pick<StampedOperation, 'type' | 'body' | 'seq'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'item',
    actor: 'Y',
    lamport: props.seq,
    version: 1,
    user: null,
    ...props,
  }
}

const chainTable = {
  links: createTableDef('chainLinks', ({ string }) => ({
    id: { type: string(), notNull: true },
  })),
}

/** `put` の consume が、`after` のキーがまだ無ければ WaitingError を投げるプラグイン (待っている operation どうしの前後を試す) */
const chainPluginDef = definePlugin()
  .name('chain')
  .table(chainTable)
  .repository({
    read: ({ store }) => ({
      async fetchKeys() {
        return (await store.table(chainTable.links).select`ORDER BY id`).map(
          ({ id }) => id as string
        )
      },
    }),
    write: ({ store }) => ({
      async saveKey(key: string) {
        await store
          .table(chainTable.links)
          .saveAll([{ id: chainTable.links.columns.id.as(key) }])
      },
    }),
  })
  .schema(({ string, nullable }) => ({
    put: { version: 1, body: { key: string(), after: nullable(string()) } },
  }))
  .consumer(({ repo }) => ({
    async put(_meta, { key, after }) {
      if (after !== null && !(await repo.fetchKeys()).includes(after)) {
        throw new WaitingError(`${after} has not arrived`)
      }
      await repo.saveKey(key)
    },
  }))
  .operation(() => ({
    put: (key: string, after: string | null) => [{ key, after }],
  }))
  .core(({ repo }) => ({ getKeys: () => repo.fetchKeys() }))
  .define()

/** 他の端末 (actor Y) で生成された chain プラグインの operation */
function chainOperation(
  key: string,
  after: string | null,
  lamport: number
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'chain',
    type: 'put',
    actor: 'Y',
    seq: lamport,
    lamport,
    version: 1,
    user: null,
    body: { key, after },
  }
}

describe('operator', () => {
  test('operator は operation を記録して consume し、付帯情報つきの operation を applied で知らせる', async () => {
    // c2c communicator を持たない (接続していない) 端末でも使える
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      pluginDefs,
      { actorId: 'X' }
    )
    const { applied } = recordEvents(pluginRuntime)
    const exposed = pluginRuntime.expose(plugins)

    await exposed.label.operator.saveLabel('todo')

    expect(await plugins.label.core.getLabelNames()).toEqual(['todo'])
    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
      color: 'red',
    })
    expect(applied).toHaveLength(1)
    expect(applied[0]!.origin).toBe('local')
    const [label, tag] = assertIsNotAny(applied[0]!.operations).is<
      StampedOperation[]
    >()
    expect(label).toMatchObject({
      plugin: 'label',
      type: 'saveLabel',
      actor: 'X',
      seq: 1,
    })
    expect(tag).toMatchObject({
      plugin: 'tag',
      type: 'saveTag',
      actor: 'X',
      seq: 1,
    })
    expect(label?.id).toMatch(uuidv7Pattern)
    expect(tag!.lamport).toBeGreaterThan(label!.lamport)
    // ログにも記録されている
    expect(
      await operationLog.getOperationsAfter(
        { plugins: ['label', 'tag'], summary: {} },
        new Set(['label', 'tag'])
      )
    ).toEqual({ operations: applied[0]!.operations, hasMore: false })
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('2 つ目の consume が失敗したら、テーブルにもログにも残さずに reject し、applied を発行しない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      itemPluginDefs,
      { actorId: 'X' }
    )
    const { applied } = recordEvents(pluginRuntime)
    const exposed = pluginRuntime.expose(plugins)

    // item の operation のあとに、consume が失敗する failing の operation が続く
    await expect(exposed.item.operator.addItem('a', true)).rejects.toThrow(
      'consume failed'
    )

    expect(await plugins.item.core.getItemNames()).toEqual([])
    expect(await operationLog.getSummary(['item', 'failing'])).toEqual({
      item: {},
      failing: {},
    })
    expect(applied).toEqual([])

    // 失敗のあとも使え、ロールバックされた seq から振り直す
    await exposed.item.operator.addItem('b', false)
    expect(await plugins.item.core.getItemNames()).toEqual(['b'])
    expect(
      applied
        .flatMap(({ operations }) => operations)
        .map(({ plugin, seq }) => ({ plugin, seq }))
    ).toEqual([{ plugin: 'item', seq: 1 }])
  })

  test('consume が WaitingError を投げる operator は reject し、ログにもテーブルにも何も残さない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      itemPluginDefs,
      { actorId: 'X' }
    )
    const { applied } = recordEvents(pluginRuntime)
    const exposed = pluginRuntime.expose(plugins)

    await expect(
      exposed.item.operator.addNote(uuidv7(), 'note')
    ).rejects.toBeInstanceOf(WaitingError)

    expect(await plugins.item.core.getNotes()).toEqual([])
    expect(await operationLog.getSummary(['item'])).toEqual({ item: {} })
    expect(applied).toEqual([])
  })

  describe('版を引けない operation', () => {
    // 自身の operation のあとに、取得していないプラグインの operation か、自身に無い type の operation を生成する
    const strayPluginDef = definePlugin()
      .name('stray')
      .schema(() => ({ run: { version: 1, body: {} } }))
      .consumer(() => ({ async run() {} }))
      .operation(() => ({
        run: (target: 'unloaded' | 'missingType') => [
          {},
          target === 'unloaded'
            ? { plugin: 'unknown', type: 'run', body: {} }
            : { plugin: 'stray', type: 'missing', body: {} },
        ],
      }))
      .define()

    test.each([
      [
        '取得していないプラグインの operation',
        'unloaded',
        "plugin 'unknown' is not loaded",
      ],
      [
        'プラグインに無い type の operation',
        'missingType',
        "there is no type named 'missing' in stray plugin",
      ],
    ] as const)(
      '%s を返す operator は、何も記録せずに reject する',
      async (_, target, message) => {
        const { pluginRuntime, plugins, operationLog } = await setupPlugins({
          stray: strayPluginDef,
        })
        const { applied } = recordEvents(pluginRuntime)
        const exposed = pluginRuntime.expose(plugins)

        await expect(exposed.stray.operator.run(target)).rejects.toThrow(
          message
        )

        // 版を引ける先頭の operation も記録しない
        expect(await operationLog.getSummary(['stray', 'unknown'])).toEqual({
          stray: {},
          unknown: {},
        })
        expect(applied).toEqual([])
      }
    )
  })
})

describe('公開面', () => {
  test('expose の結果は operator / can / core だけを持ち、consume と operation と table を持たない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(pluginDefs)
    const exposed = pluginRuntime.expose(plugins)

    expect(Object.keys(exposed.tag).sort()).toEqual(['can', 'core', 'operator'])
    assertIsNotAny(exposed.tag.can.saveTag).is<
      (name: string, color: string) => Promise<boolean>
    >()
    expect(
      // @ts-expect-error -- 公開面に consume は無い
      exposed.tag.consume
    ).toBeUndefined()
    expect(
      // @ts-expect-error -- 公開面に operation は無い
      exposed.tag.operation
    ).toBeUndefined()
    expect(
      // @ts-expect-error -- 公開面に table は無い (画面の側は定義の table を使う)
      exposed.tag.table
    ).toBeUndefined()
    assertIsNotAny(exposed.tag.operator.saveTag).is<
      (name: string, color: string) => Promise<void>
    >()
  })
})

describe('JSON で往復できない body', () => {
  // 型の検査を迂回して、JSON で往復すると形が変わる body を返すプラグイン
  const unsafePluginDef = definePlugin()
    .name('unsafe')
    .schema(({ string, nullable, real }) => ({
      withUndefined: { version: 1, body: { note: nullable(string()) } },
      withNaN: { version: 1, body: { score: real() } },
    }))
    .consumer(() => ({ async withUndefined() {}, async withNaN() {} }))
    .operation(() => ({
      withUndefined: () => [{ note: undefined as unknown as null }],
      withNaN: () => [{ score: NaN }],
    }))
    .define()

  test('値が undefined のキーや real() の位置の NaN を含む body の operator は reject し、何も記録・配布しない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins({
      unsafe: unsafePluginDef,
    })
    const { applied } = recordEvents(pluginRuntime)
    const exposed = pluginRuntime.expose(plugins)

    // 往復でキーが消える
    await expect(exposed.unsafe.operator.withUndefined()).rejects.toThrowError(
      'invalid body of unsafe.withUndefined at note: expected string | null'
    )
    // 往復で NaN が null になる
    await expect(exposed.unsafe.operator.withNaN()).rejects.toThrowError(
      'invalid body of unsafe.withNaN at score: expected real'
    )

    expect(await operationLog.getSummary(['unsafe'])).toEqual({ unsafe: {} })
    expect(applied).toEqual([])
  })
})

describe('受信した operation の適用', () => {
  test('スキーマに合わない body の operation は broken で残して通知し、同じ受信の後続は適用する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { broken } = recordEvents(pluginRuntime)
    const invalid = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 1 },
      seq: 1,
    })
    const valid = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'b' },
      seq: 2,
    })

    expect(await pluginRuntime.applyReceived([invalid, valid])).toEqual([
      invalid,
      valid,
    ])

    expect(await plugins.item.core.getItemNames()).toEqual(['b'])
    expect(await operationLog.getUnapplied()).toEqual([invalid])
    expect(await operationLog.getStatus(invalid.id)).toBe('broken')
    // 後続を適用できたあとの再試行は waiting だけなので、1 回だけ失敗する
    expect(broken.map(({ operation }) => operation)).toEqual([invalid])
    expect((broken[0]?.error as Error).message).toBe(
      'invalid body of item.addItem at name: expected string'
    )
  })

  test('一部の consume が失敗しても続きを適用し、失敗したものは broken で残して通知する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { applied, broken } = recordEvents(pluginRuntime)
    const operations = [
      remoteItemOperation({
        type: 'addItem',
        body: { id: uuidv7(), name: 'a' },
        seq: 1,
      }),
      // item を保存したあとで失敗する
      remoteItemOperation({
        type: 'addBrokenItem',
        body: { id: uuidv7(), name: 'b' },
        seq: 2,
      }),
      remoteItemOperation({
        type: 'addItem',
        body: { id: uuidv7(), name: 'c' },
        seq: 3,
      }),
    ]

    const recorded = await pluginRuntime.applyReceived(operations)

    expect(assertIsNotAny(recorded).is<StampedOperation[]>()).toEqual(
      operations
    )
    // 2 つ目による変更はテーブルに残らない
    expect(await plugins.item.core.getItemNames()).toEqual(['a', 'c'])
    expect(await operationLog.getUnapplied()).toEqual([operations[1]])
    expect(
      await Promise.all(operations.map(({ id }) => operationLog.getStatus(id)))
    ).toEqual(['applied', 'broken', 'applied'])
    expect(broken.map(({ operation }) => operation)).toEqual([operations[1]])
    expect(broken[0]?.error).toBeInstanceOf(Error)
    expect((broken[0]?.error as Error).message).toBe('broken item')
    // 受信した operation は 1 件のコミットごとに通知する
    expect(applied).toEqual([
      { operations: [operations[0]], origin: 'received' },
      { operations: [operations[2]], origin: 'received' },
    ])
  })

  test('consumer が WaitingError を投げた operation は waiting で残し、broken も applied も通知しない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins({
      chain: chainPluginDef,
    })
    const { applied, broken } = recordEvents(pluginRuntime)
    const operation = chainOperation('a', 'missing', 1)

    await pluginRuntime.applyReceived([operation])

    expect(await plugins.chain.core.getKeys()).toEqual([])
    expect(await operationLog.getUnapplied()).toEqual([operation])
    expect(await operationLog.getStatus(operation.id)).toBe('waiting')
    expect(broken).toEqual([])
    expect(applied).toEqual([])
  })

  test('WaitingError を投げずに外部キーの違反で失敗した operation は broken になる', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { broken } = recordEvents(pluginRuntime)
    const note = remoteItemOperation({
      type: 'addUncheckedNote',
      body: { itemId: uuidv7(), text: 'note' },
      seq: 1,
    })

    await pluginRuntime.applyReceived([note])

    expect(await plugins.item.core.getNotes()).toEqual([])
    expect(await operationLog.getStatus(note.id)).toBe('broken')
    expect(broken.map(({ operation }) => operation)).toEqual([note])
  })

  test('参照先が後から届くと、その適用のあとで再試行されて applied になり、1 件ずつ通知される', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { applied, broken } = recordEvents(pluginRuntime)
    const itemId = uuidv7()
    const item = remoteItemOperation({
      type: 'addItem',
      body: { id: itemId, name: 'a' },
      seq: 1,
    })
    const note = remoteItemOperation({
      type: 'addNote',
      body: { itemId, text: 'note' },
      seq: 2,
    })

    // 参照先の item が無いので waiting になる
    await pluginRuntime.applyReceived([note])
    expect(await plugins.item.core.getNotes()).toEqual([])
    expect(await operationLog.getUnapplied()).toEqual([note])

    await pluginRuntime.applyReceived([item])

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'note' },
    ])
    expect(await operationLog.getUnapplied()).toEqual([])
    expect(await operationLog.getStatus(note.id)).toBe('applied')
    expect(broken).toEqual([])
    expect(applied).toEqual([
      { operations: [item], origin: 'received' },
      { operations: [note], origin: 'received' },
    ])
  })

  test('1 件も適用できなかったときは、未適用のものを再試行しない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(itemPluginDefs)
    const consume = vi.spyOn(plugins.item, 'consume')
    const first = remoteItemOperation({
      type: 'addNote',
      body: { itemId: uuidv7(), text: 'first' },
      seq: 1,
    })
    const second = remoteItemOperation({
      type: 'addNote',
      body: { itemId: uuidv7(), text: 'second' },
      seq: 2,
    })

    await pluginRuntime.applyReceived([first])
    await pluginRuntime.applyReceived([second])

    expect(consume.mock.calls.map(([{ id }]) => id)).toEqual([
      first.id,
      second.id,
    ])
  })

  test('broken の operation は、別の operation を受信して適用しても再試行しない', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const consume = vi.spyOn(plugins.item, 'consume')
    const brokenItem = remoteItemOperation({
      type: 'addBrokenItem',
      body: { id: uuidv7(), name: 'b' },
      seq: 1,
    })
    await pluginRuntime.applyReceived([brokenItem])

    const item = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'a' },
      seq: 2,
    })
    await pluginRuntime.applyReceived([item])

    expect(consume.mock.calls.map(([{ id }]) => id)).toEqual([
      brokenItem.id,
      item.id,
    ])
    expect(await operationLog.getStatus(brokenItem.id)).toBe('broken')
  })

  test('retryUnapplied で、consume が成功するようになった broken の operation を applied にする', async () => {
    const { pluginRuntime, plugins, operationLog, sqlStore } =
      await setupPlugins(itemPluginDefs)
    const { applied } = recordEvents(pluginRuntime)
    const itemId = uuidv7()
    const note = remoteItemOperation({
      type: 'addUncheckedNote',
      body: { itemId, text: 'note' },
      seq: 1,
    })
    await pluginRuntime.applyReceived([note])
    expect(await operationLog.getStatus(note.id)).toBe('broken')

    // 前提が満たされた (プラグインの更新などで) ことにする
    await sqlStore.sql`
      INSERT INTO items (id, name, created_operation_id, created_lamport)
      VALUES (${itemId}, ${'a'}, ${uuidv7()}, ${1})
    `.execute()
    await pluginRuntime.retryUnapplied()

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'note' },
    ])
    expect(await operationLog.getStatus(note.id)).toBe('applied')
    expect(applied).toEqual([{ operations: [note], origin: 'received' }])
  })

  test('retryUnapplied で、未適用のものを lamport の順に再試行する', async () => {
    const { pluginRuntime, plugins, operationLog, sqlStore } =
      await setupPlugins(itemPluginDefs)
    const itemId = uuidv7()
    const notes = [
      remoteItemOperation({
        type: 'addNote',
        body: { itemId, text: 'later' },
        seq: 2,
        lamport: 2,
      }),
      remoteItemOperation({
        type: 'addNote',
        body: { itemId, text: 'earlier' },
        seq: 1,
        lamport: 1,
      }),
    ]
    await pluginRuntime.applyReceived(notes)
    expect(await operationLog.getUnapplied()).toEqual([notes[1], notes[0]])

    await sqlStore.sql`
      INSERT INTO items (id, name, created_operation_id, created_lamport)
      VALUES (${itemId}, ${'a'}, ${uuidv7()}, ${1})
    `.execute()
    await pluginRuntime.retryUnapplied()

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'earlier' },
      { itemId, text: 'later' },
    ])
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('lamport の小さい operation が大きい operation を待つときも、同じ受信のあとの再試行で両方が applied になる', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins({
      chain: chainPluginDef,
    })
    // A は B を、B は C を待つ。lamport は A < B < C
    const a = chainOperation('a', 'b', 1)
    const b = chainOperation('b', 'c', 2)
    const c = chainOperation('c', null, 3)
    await pluginRuntime.applyReceived([a, b])
    expect(await operationLog.getUnapplied()).toEqual([a, b])

    await pluginRuntime.applyReceived([c])

    // 1 周目で B が、2 周目で A が applied になる
    expect(await plugins.chain.core.getKeys()).toEqual(['a', 'b', 'c'])
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('同じ operation を 2 回受信しても、consume は 1 回だけ行い、重なりとして通知しない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(itemPluginDefs)
    const { broken, seqConflict } = recordEvents(pluginRuntime)
    const operation = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'a' },
      seq: 1,
    })

    expect(await pluginRuntime.applyReceived([operation])).toEqual([operation])
    // 2 回目に consume すると、同じ id の item の保存で失敗するはず
    expect(await pluginRuntime.applyReceived([operation, operation])).toEqual(
      []
    )

    expect(await plugins.item.core.getItemNames()).toEqual(['a'])
    expect(broken).toEqual([])
    expect(seqConflict).toEqual([])
  })

  test('(plugin, actor, seq) がログにある別の operation と重なる operation は、記録も consume もせずに通知する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { broken, seqConflict } = recordEvents(pluginRuntime)
    const existing = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'a' },
      seq: 1,
    })
    await pluginRuntime.applyReceived([existing])

    // id だけが違う
    const operation = { ...existing, id: uuidv7() }
    expect(await pluginRuntime.applyReceived([operation])).toEqual([])

    expect(seqConflict).toEqual([{ operation, existingId: existing.id }])
    expect(await plugins.item.core.getItemNames()).toEqual(['a'])
    expect(broken).toEqual([])
    expect(
      (
        await operationLog.getOperationsAfter(
          { plugins: ['item'], summary: {} },
          new Set(['item'])
        )
      ).operations
    ).toEqual([existing])
  })

  test('同じ受信の中で重なる 2 件は、1 件目を適用し、2 件目を通知する', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(itemPluginDefs)
    const { seqConflict } = recordEvents(pluginRuntime)
    const first = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'a' },
      seq: 1,
    })
    const second = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'b' },
      seq: 1,
    })

    expect(await pluginRuntime.applyReceived([first, second])).toEqual([first])

    expect(seqConflict).toEqual([{ operation: second, existingId: first.id }])
    expect(await plugins.item.core.getItemNames()).toEqual(['a'])
  })

  test('外枠の不正な 1 件は記録せずに値と理由を通知し、同じ受信の他の operation は記録・適用する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { invalidOperation } = recordEvents(pluginRuntime)
    const operations = ['a', 'b', 'c'].map((name, i) =>
      remoteItemOperation({
        type: 'addItem',
        body: { id: uuidv7(), name },
        seq: i + 1,
      })
    )
    const invalid = { ...operations[1]!, seq: '2' }

    const recorded = await pluginRuntime.applyReceived([
      operations[0],
      invalid,
      operations[2],
    ])

    expect(recorded).toEqual([operations[0], operations[2]])
    expect(await plugins.item.core.getItemNames()).toEqual(['a', 'c'])
    expect(invalidOperation).toEqual([
      {
        operation: invalid,
        error: 'invalid operation at seq: expected integer',
      },
    ])
    expect(
      (
        await operationLog.getOperationsAfter(
          { plugins: ['item'], summary: {} },
          new Set(['item'])
        )
      ).operations.map(({ id }) => id)
    ).not.toContain(invalid.id)
  })

  test('外枠の不正な operation (UUIDv7 でない id、余分な項目、1 未満の seq) はログに残らず、通知される', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { invalidOperation } = recordEvents(pluginRuntime)
    const valid = () =>
      remoteItemOperation({
        type: 'addItem',
        body: { id: uuidv7(), name: 'x' },
        seq: 1,
      })
    const invalids = [
      { ...valid(), id: crypto.randomUUID() },
      { ...valid(), extra: 'value' },
      { ...valid(), seq: 0 },
    ]

    expect(await pluginRuntime.applyReceived(invalids)).toEqual([])

    expect(invalidOperation.map(({ operation }) => operation)).toEqual(invalids)
    expect(await plugins.item.core.getItemNames()).toEqual([])
    expect(await operationLog.getSummary(['item'])).toEqual({ item: {} })
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('手元で生成した operation を受信しても consume しない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(itemPluginDefs)
    const { applied, broken } = recordEvents(pluginRuntime)
    await pluginRuntime.expose(plugins).item.operator.addItem('a', false)

    expect(
      await pluginRuntime.applyReceived(
        applied.flatMap(({ operations }) => operations)
      )
    ).toEqual([])

    expect(await plugins.item.core.getItemNames()).toEqual(['a'])
    expect(broken).toEqual([])
  })

  test('導入していないプラグインの operation は、記録も consume もしない', async () => {
    const remote = await setupPlugins(pluginDefs, { actorId: 'Y' })
    const { applied } = recordEvents(remote.pluginRuntime)
    await remote.pluginRuntime
      .expose(remote.plugins)
      .label.operator.saveLabel('todo')
    const [label, tag] = applied.flatMap(({ operations }) => operations)

    const { pluginRuntime, operationLog } = await setupPlugins({
      tag: tagPluginDef,
    })
    const recorded = await pluginRuntime.applyReceived([label!, tag!])

    expect(recorded).toEqual([tag])
    expect(await operationLog.getSummary(['label', 'tag'])).toEqual({
      label: {},
      tag: { Y: 1 },
    })
    expect(await operationLog.getUnapplied()).toEqual([])
  })
})

describe('expose (中継サーバ)', () => {
  test('operator は operation を consume し、同じワークスペースの ally に配布する', async () => {
    const workspace = createWorkspace(server)
    const [sender, ...receivers] = await Promise.all([
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
    ])
    await workspace.waitForAllies()

    await sender!.exposed.label.operator.saveLabel('todo')

    // 手元では operator の完了時点で consume されている
    expect(await sender!.plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
      color: 'red',
    })
    for (const receiver of receivers) {
      await vi.waitFor(async () =>
        expect(
          await receiver.plugins.tag.core.getTagByName('todo')
        ).toMatchObject({ name: 'todo', color: 'red' })
      )
      // 他のプラグイン (label) の operation も一緒に届く
      expect(await receiver.operationLog.getSummary(['label', 'tag'])).toEqual({
        label: { [sender!.actorId]: 1 },
        tag: { [sender!.actorId]: 1 },
      })
    }
  })

  test('operator は、離れた ally と別のワークスペースの端末には配布しない', async () => {
    const workspace = createWorkspace(server)
    const [sender, staying, leaving] = await Promise.all([
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
      workspace.join(pluginDefs),
    ])
    const otherWorkspace = createWorkspace(server)
    const outsiders = await Promise.all([
      otherWorkspace.join(pluginDefs),
      otherWorkspace.join(pluginDefs),
    ])
    await workspace.waitForAllies()
    await otherWorkspace.waitForAllies()

    leaving!.disconnect()
    await workspace.waitForAllies()
    await sender!.exposed.tag.operator.saveTag('todo', 'red')

    await vi.waitFor(async () =>
      expect(
        await staying!.plugins.tag.core.getTagByName('todo')
      ).not.toBeNull()
    )
    expect(await leaving!.plugins.tag.core.getTagByName('todo')).toBeNull()
    for (const outsider of outsiders) {
      expect(await outsider.plugins.tag.core.getTagByName('todo')).toBeNull()
    }
  })

  test('consume に失敗した operator の operation は、ally に配布しない', async () => {
    const workspace = createWorkspace(server)
    const [sender, receiver] = await Promise.all([
      workspace.join(itemPluginDefs),
      workspace.join(itemPluginDefs),
    ])
    await workspace.waitForAllies()

    await expect(
      sender!.exposed.item.operator.addItem('a', true)
    ).rejects.toThrow('consume failed')
    // 後の operation が届いたことで、失敗した operation が送られていないことを確かめる
    await sender!.exposed.item.operator.addItem('b', false)

    await vi.waitFor(async () =>
      expect(await receiver!.plugins.item.core.getItemNames()).toEqual(['b'])
    )
    expect(await receiver!.operationLog.getUnapplied()).toEqual([])
  })
})

/** ログイン中のユーザが initialUser の端末で、item プラグインを用意する。ユーザは `currentUser.set` で切り替える */
async function setupItemPlugins(initialUser: string | null) {
  const setup = await setupPlugins(itemPluginDefs, {
    actorId: 'X',
    user: initialUser,
  })
  return {
    ...setup,
    exposed: setup.pluginRuntime.expose(setup.plugins),
  }
}

/** 他の端末で `user` が作った item の operation を受信して適用し、item の id を返す */
async function receiveItem(
  pluginRuntime: PluginRuntime,
  user: string | null,
  seq: number
) {
  const itemId = uuidv7()
  await pluginRuntime.applyReceived([
    remoteItemOperation({
      type: 'addItem',
      body: { id: itemId, name: `item-${seq}` },
      seq,
      user,
    }),
  ])
  return itemId
}

describe('consume の前の許可の判定', () => {
  test('allow で拒否された受信は、consumer を呼ばずに ignored になり、失敗の通知も適用の通知も出さない', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupItemPlugins(null)
    const itemId = await receiveItem(pluginRuntime, 'alice', 1)
    const { applied, broken } = recordEvents(pluginRuntime)
    const note = remoteItemOperation({
      type: 'addNote',
      body: { itemId, text: 'by bob' },
      seq: 2,
      user: 'bob',
    })

    await pluginRuntime.applyReceived([note])

    expect(await plugins.item.core.getNotes()).toEqual([])
    expect(await operationLog.getStatus(note.id)).toBe('ignored')
    expect(await operationLog.getUnapplied()).toEqual([])
    expect(applied).toEqual([])
    expect(broken).toEqual([])
  })

  test('ignored の operation は、明示的な再試行でも consume しない', async () => {
    const { pluginRuntime, plugins } = await setupItemPlugins(null)
    const itemId = await receiveItem(pluginRuntime, 'alice', 1)
    const note = remoteItemOperation({
      type: 'addNote',
      body: { itemId, text: 'by bob' },
      seq: 2,
      user: 'bob',
    })
    await pluginRuntime.applyReceived([note])
    const consume = vi.spyOn(plugins.item, 'consume')

    await pluginRuntime.retryUnapplied()

    expect(consume).not.toHaveBeenCalled()
  })

  test('allow で許可された受信は consume され、applied になる', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupItemPlugins(null)
    const itemId = await receiveItem(pluginRuntime, 'alice', 1)
    const note = remoteItemOperation({
      type: 'addNote',
      body: { itemId, text: 'by alice' },
      seq: 2,
      user: 'alice',
    })

    await pluginRuntime.applyReceived([note])

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'by alice' },
    ])
    expect(await operationLog.getStatus(note.id)).toBe('applied')
  })

  test('判定に要る record が未着なら waiting で残り、届いたあとの再試行で allow を評価し直す', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupItemPlugins(null)
    const { broken } = recordEvents(pluginRuntime)
    const itemId = uuidv7()
    const notes = [
      remoteItemOperation({
        type: 'addNote',
        body: { itemId, text: 'by alice' },
        seq: 2,
        user: 'alice',
      }),
      remoteItemOperation({
        type: 'addNote',
        body: { itemId, text: 'by bob' },
        seq: 3,
        user: 'bob',
      }),
    ]

    await pluginRuntime.applyReceived(notes)
    expect(await operationLog.getUnapplied()).toEqual(notes)

    await pluginRuntime.applyReceived([
      remoteItemOperation({
        type: 'addItem',
        body: { id: itemId, name: 'a' },
        seq: 1,
        user: 'alice',
      }),
    ])

    expect(
      await Promise.all(notes.map(({ id }) => operationLog.getStatus(id)))
    ).toEqual(['applied', 'ignored'])
    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'by alice' },
    ])
    expect(broken).toEqual([])
  })
})

describe('手元の operator の拒否', () => {
  test('allow で拒否される operator は NotAllowedError で reject し、ログにもテーブルにも何も残さない', async () => {
    const { pluginRuntime, plugins, operationLog, exposed } =
      await setupItemPlugins('bob')
    const itemId = await receiveItem(pluginRuntime, 'alice', 1)
    const { applied } = recordEvents(pluginRuntime)

    const error = await exposed.item.operator.addNote(itemId, 'by bob').then(
      () => undefined,
      (error: unknown) => error
    )

    expect(error).toBeInstanceOf(NotAllowedError)
    expect(error).toMatchObject({
      plugin: 'item',
      type: 'addNote',
      message: 'the operation item.addNote is not allowed',
    })
    expect(await plugins.item.core.getNotes()).toEqual([])
    // 受信した item の分 (actor Y) だけが残る
    expect(await operationLog.getSummary(['item'])).toEqual({
      item: { Y: 1 },
    })
    expect(applied).toEqual([])
  })

  test('混ざった依存先のプラグインの operation が拒否されたら reject し、先頭の operation による変更も残さない', async () => {
    const { pluginRuntime, plugins, operationLog, exposed } =
      await setupItemPlugins('guest')
    const { applied } = recordEvents(pluginRuntime)

    // item の operation は許可され、続く failing の operation は guest なので拒否される (consume の失敗より先に判定する)
    await expect(exposed.item.operator.addItem('a', true)).rejects.toThrowError(
      'the operation failing.fail is not allowed'
    )

    expect(await plugins.item.core.getItemNames()).toEqual([])
    expect(await operationLog.getSummary(['item', 'failing'])).toEqual({
      item: {},
      failing: {},
    })
    expect(applied).toEqual([])
  })
})

describe('操作できるかの判定', () => {
  /** ログとテーブルの今の状態 */
  async function snapshot({
    operationLog,
    plugins,
  }: Awaited<ReturnType<typeof setupItemPlugins>>) {
    return {
      summary: await operationLog.getSummary(['item', 'failing']),
      unapplied: await operationLog.getUnapplied(),
      items: await plugins.item.core.getItemNames(),
      notes: await plugins.item.core.getNotes(),
    }
  }

  test('現在のユーザが作った item への note は真になり、ログとテーブルは変わらない', async () => {
    const setup = await setupItemPlugins('alice')
    const itemId = await receiveItem(setup.pluginRuntime, 'alice', 1)
    const before = await snapshot(setup)

    expect(
      assertIsNotAny(
        await setup.exposed.item.can.addNote(itemId, 'text')
      ).is<boolean>()
    ).toBe(true)

    expect(await snapshot(setup)).toEqual(before)
  })

  test('他のユーザが作った item への note は偽になる', async () => {
    const setup = await setupItemPlugins('bob')
    const itemId = await receiveItem(setup.pluginRuntime, 'alice', 1)

    expect(await setup.exposed.item.can.addNote(itemId, 'text')).toBe(false)
    // ログイン中のユーザは判定のときに引く
    setup.currentUser.set('alice')
    expect(await setup.exposed.item.can.addNote(itemId, 'text')).toBe(true)
  })

  test('ログイン中のユーザを切り替えたあとは、切り替えたユーザで判定する', async () => {
    const setup = await setupItemPlugins('alice')
    const itemId = await receiveItem(setup.pluginRuntime, 'alice', 1)

    expect(await setup.exposed.item.can.addNote(itemId, 'text')).toBe(true)
    setup.currentUser.set('bob')
    expect(await setup.exposed.item.can.addNote(itemId, 'text')).toBe(false)
  })

  test('前の処理を待つ間に切り替わっても、呼んだ時点のユーザで判定する', async () => {
    const setup = await setupItemPlugins('alice')
    const itemId = await receiveItem(setup.pluginRuntime, 'alice', 1)

    // 判定は exclusive の列で前の処理のあとに行う
    const asAlice = setup.exposed.item.can.addNote(itemId, 'text')
    setup.currentUser.set('bob')
    const asBob = setup.exposed.item.can.addNote(itemId, 'text')

    expect(await asAlice).toBe(true)
    expect(await asBob).toBe(false)
  })

  test('混ざった依存先のプラグインの operation だけが拒否されるときも偽になる', async () => {
    const setup = await setupItemPlugins('guest')
    const before = await snapshot(setup)

    expect(await setup.exposed.item.can.addItem('a', true)).toBe(false)
    expect(await setup.exposed.item.can.addItem('a', false)).toBe(true)
    // consume はしないので、consume が必ず失敗する failing の operation でも真になる
    setup.currentUser.set('alice')
    expect(await setup.exposed.item.can.addItem('a', true)).toBe(true)
    expect(await snapshot(setup)).toEqual(before)
  })

  test('allow が WaitingError を投げる (判定に要る record が無い) ときは偽になる', async () => {
    const setup = await setupItemPlugins('alice')

    expect(await setup.exposed.item.can.addNote(uuidv7(), 'text')).toBe(false)
  })

  test('body の検査の失敗など、WaitingError 以外の例外は reject する', async () => {
    const unsafePluginDef = definePlugin()
      .name('unsafe')
      .schema(({ real }) => ({
        withNaN: { version: 1, body: { score: real() } },
      }))
      .consumer(() => ({ async withNaN() {} }))
      .operation(() => ({ withNaN: () => [{ score: NaN }] }))
      .define()
    const { pluginRuntime, plugins } = await setupPlugins({
      unsafe: unsafePluginDef,
    })

    // 受信側と同じく、JSON で往復させた body (NaN は null になる) で判定する
    await expect(
      pluginRuntime.expose(plugins).unsafe.can.withNaN()
    ).rejects.toThrowError(
      'invalid body of unsafe.withNaN at score: expected real'
    )
  })

  test('allow を持たない tag の can は真になり、ログとテーブルは変わらない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins({
      tag: tagPluginDef,
    })

    expect(
      await pluginRuntime.expose(plugins).tag.can.saveTag('name', 'red')
    ).toBe(true)

    expect(await operationLog.getSummary(['tag'])).toEqual({ tag: {} })
    expect(await plugins.tag.core.getTagByName('name')).toBeNull()
  })

  test('can の引数の型は operator と同じ', async () => {
    const setup = await setupItemPlugins('alice')

    expect(() =>
      setup.exposed.item.can.addNote(
        'itemId',
        // @ts-expect-error -- text は string
        1
      )
    ).toBeDefined()
  })
})

describe('公開面の読み取りの直列化', () => {
  const gateRows = createTableDef('gateRows', ({ string }) => ({
    id: { type: string(), notNull: true },
  }))

  /**
   * consume の中でテーブルに書いた後、外から与えた Promise (`release` で解決する) を待ってから失敗する `writeThenFail` と、
   * operation の関数でテーブルを読む `snapshot` を持つプラグイン。`reached` は、書いた後で待ち始めたときに解決する
   */
  function createGatePluginDef() {
    const gate = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    // snapshot の operation の関数が読んだ行
    const seenByOperation: string[][] = []
    const pluginDef = definePlugin()
      .name('gate')
      .table({ rows: gateRows })
      .repository({
        read: ({ store }) => ({
          fetchIds: async () =>
            (await store.table(gateRows).select`ORDER BY id`).map(
              ({ id }) => id as string
            ),
        }),
        write: ({ store }) => ({
          async saveRow(id: string) {
            await store
              .table(gateRows)
              .saveAll([{ id: gateRows.columns.id.as(id) }])
          },
        }),
      })
      .schema(({ string }) => ({
        writeThenFail: { version: 1, body: { id: string() } },
        snapshot: { version: 1, body: {} },
      }))
      .consumer(({ repo }) => ({
        async writeThenFail(_meta, { id }) {
          await repo.saveRow(id)
          reached.resolve()
          await gate.promise
          throw new Error('failed after writing')
        },
        async snapshot() {},
      }))
      .operation(({ repo }) => ({
        writeThenFail: (id: string) => [{ id }],
        async snapshot() {
          seenByOperation.push(await repo.fetchIds())
          return [{}]
        },
      }))
      .core(({ repo }) => ({
        getIds: () => repo.fetchIds(),
        /** 同期の core の関数 */
        getConstant: () => 42,
      }))
      .define()
    return {
      pluginDef,
      reached: reached.promise,
      release: () => gate.resolve(),
      seenByOperation,
    }
  }

  test('operator を待たずに公開面の core を呼ぶと、その operator の変化を含む結果が返る', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(pluginDefs)
    const exposed = pluginRuntime.expose(plugins)

    const operating = exposed.label.operator.saveLabel('todo')
    const names = exposed.label.core.getLabelNames()

    await operating
    expect(await names).toEqual(['todo'])
  })

  test('受信した operation の適用を待たずに公開面の core を呼ぶと、その operation の変化を含む結果が返る', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(pluginDefs)
    const exposed = pluginRuntime.expose(plugins)
    const operation: StampedOperation = {
      id: uuidv7(),
      plugin: 'tag',
      type: 'saveTag',
      version: 1,
      actor: 'Y',
      seq: 1,
      lamport: 1,
      user: null,
      body: { tagId: 'tag:todo', name: 'todo', color: 'red' },
    }

    // 読む文の検査の結果を覚えさせておく (core がすぐに読める状態にする)
    expect(await exposed.tag.core.getTagByName('todo')).toBeNull()

    const applying = pluginRuntime.applyReceived([operation])
    const tag = exposed.tag.core.getTagByName('todo')

    await applying
    expect(await tag).toMatchObject({ name: 'todo', color: 'red' })
  })

  test('consume の途中で待つ operator の間に呼んだ公開面の core は、ロールバックされる書きかけの行を読まない', async () => {
    const { pluginDef, reached, release } = createGatePluginDef()
    const { plugins, pluginRuntime } = await setupPlugins({ gate: pluginDef })
    const exposed = pluginRuntime.expose(plugins)

    expect(await exposed.gate.core.getIds()).toEqual([])

    const operating = exposed.gate.operator.writeThenFail('r1')
    await reached
    const ids = exposed.gate.core.getIds()
    // 読み取りが列に並ばなければ、ここで書きかけの行を読み終える
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()

    await expect(operating).rejects.toThrowError('failed after writing')
    expect(await ids).toEqual([])
  })

  test('consume の途中で待つ operator の間に呼んだ別の operator の operation の関数は、書きかけの行を読まない', async () => {
    const { pluginDef, reached, release, seenByOperation } =
      createGatePluginDef()
    const { plugins, pluginRuntime } = await setupPlugins({ gate: pluginDef })
    const exposed = pluginRuntime.expose(plugins)

    await exposed.gate.operator.snapshot()
    seenByOperation.length = 0

    const operating = exposed.gate.operator.writeThenFail('r1')
    await reached
    const snapshotting = exposed.gate.operator.snapshot()
    // operation の関数が列に並ばなければ、ここで書きかけの行を読み終える
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()

    await expect(operating).rejects.toThrowError('failed after writing')
    await snapshotting
    expect(seenByOperation).toEqual([[]])
  })

  test('公開面の core の関数は、同期の関数も含めて、結果を解決する Promise を返す', async () => {
    const { pluginDef } = createGatePluginDef()
    const { plugins, pluginRuntime } = await setupPlugins({ gate: pluginDef })
    const exposed = pluginRuntime.expose(plugins)

    const constant = exposed.gate.core.getConstant()
    assertIsNotAny(constant).is<Promise<number>>()
    assertIsNotAny(exposed.gate.core.getIds()).is<Promise<string[]>>()
    expect(await constant).toBe(42)
    expect(() => {
      // @ts-expect-error -- 同期の core の関数も、公開面では Promise を返す
      const value: number = exposed.gate.core.getConstant()
      return value
    }).not.toThrow()
  })
})

describe('変化の知らせ', () => {
  function recordChanged(pluginRuntime: PluginRuntime) {
    const changed: { plugins: string[] }[] = []
    pluginRuntime.addEventListener('changed', ({ detail }) => {
      assertIsNotAny(detail).is<{ plugins: string[] }>()
      changed.push(detail)
    })
    return changed
  }

  /** 他の端末 (actor Y) で生成された tag の saveTag */
  function remoteSaveTag(seq: number, name: string): StampedOperation {
    return {
      id: uuidv7(),
      plugin: 'tag',
      type: 'saveTag',
      version: 1,
      actor: 'Y',
      seq,
      lamport: seq,
      user: null,
      body: { tagId: `tag:${name}`, name, color: 'red' },
    }
  }

  test('1 回で label と tag の operation を出す operator は、changed を 1 回、label と tag を 1 回ずつ持って出す', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(pluginDefs)
    const changed = recordChanged(pluginRuntime)

    await pluginRuntime.expose(plugins).label.operator.saveLabel('todo')

    expect(changed).toEqual([{ plugins: ['label', 'tag'] }])
  })

  test('まとめて受信した 2 件が applied になると、applied は 2 回、changed は 1 回出る', async () => {
    const { pluginRuntime } = await setupPlugins(pluginDefs)
    const { applied } = recordEvents(pluginRuntime)
    const changed = recordChanged(pluginRuntime)

    await pluginRuntime.applyReceived([
      remoteSaveTag(1, 'todo'),
      remoteSaveTag(2, 'done'),
    ])

    expect(applied).toHaveLength(2)
    expect(changed).toEqual([{ plugins: ['tag'] }])
  })

  test('waiting で残っていた message の edit が、post の受信で一緒に applied になると、その受信について changed は 1 回だけ出る', async () => {
    // 端末 a で post と edit を作る
    const a = await setupPlugins(builtinPluginDefs, { user: 'alice' })
    const sent: StampedOperation[] = []
    a.pluginRuntime.addEventListener('applied', ({ detail }) => {
      sent.push(...detail.operations)
    })
    const exposedA = a.pluginRuntime.expose(a.plugins)
    await exposedA.message.operator.post('hello', [])
    const [post] = sent
    const messageId = messages.columns.id.as(String(post!.body.messageId))
    const { versionId } = (await exposedA.message.core.getMessage(messageId))!
    await exposedA.message.operator.edit(messageId, [versionId], 'edited')
    const [, edit] = sent

    const b = await setupPlugins(builtinPluginDefs)
    await b.pluginRuntime.applyReceived([edit])
    expect(await b.operationLog.getStatus(edit!.id)).toBe('waiting')
    const changed = recordChanged(b.pluginRuntime)

    await b.pluginRuntime.applyReceived([post])

    expect(await b.operationLog.getStatus(edit!.id)).toBe('applied')
    expect(changed).toEqual([{ plugins: ['message'] }])
  })

  test('broken で残っていた operation が retryUnapplied で applied になると、その retryUnapplied について changed が 1 回出る', async () => {
    const { pluginRuntime, operationLog } = await setupPlugins(itemPluginDefs)
    const itemId = uuidv7()
    const note = remoteItemOperation({
      type: 'addUncheckedNote',
      body: { itemId, text: 'note' },
      seq: 1,
    })
    await pluginRuntime.applyReceived([note])
    expect(await operationLog.getStatus(note.id)).toBe('broken')
    await pluginRuntime.applyReceived([
      remoteItemOperation({
        type: 'addItem',
        body: { id: itemId, name: 'a' },
        seq: 2,
      }),
    ])
    const changed = recordChanged(pluginRuntime)

    await pluginRuntime.retryUnapplied()

    expect(await operationLog.getStatus(note.id)).toBe('applied')
    expect(changed).toEqual([{ plugins: ['item'] }])
  })

  test('consume で searchable に登録する tag の saveTag の changed は、索引の提供者を載せない', async () => {
    const { plugins, pluginRuntime, sqlStore } = await setupPlugins(pluginDefs)
    const changed = recordChanged(pluginRuntime)

    await pluginRuntime.expose(plugins).tag.operator.saveTag('todo', 'red')

    expect(
      await sqlStore.sql`SELECT source FROM searchable_records`.fetch()
    ).toStrictEqual([{ source: 'tag' }])
    expect(changed).toEqual([{ plugins: ['tag'] }])
  })

  test('changed のリスナの中で公開面の core を呼ぶと、止まらずに、知らせた変化を含む結果が返る', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(pluginDefs)
    const exposed = pluginRuntime.expose(plugins)
    const reads: Promise<string[]>[] = []
    pluginRuntime.addEventListener('changed', () => {
      reads.push(exposed.label.core.getLabelNames())
    })

    await exposed.label.operator.saveLabel('todo')

    expect(reads).toHaveLength(1)
    expect(await reads[0]).toEqual(['todo'])
  })

  describe('変化の無い呼び出しは知らせない', () => {
    test('受信した operation がすべて ignored・waiting・broken なら、changed は出ない', async () => {
      const { pluginRuntime, operationLog } = await setupPlugins(itemPluginDefs)
      const changed = recordChanged(pluginRuntime)
      const missingItemId = uuidv7()
      const operations = [
        // allow が user 'guest' を拒否する
        {
          ...remoteItemOperation({ type: 'fail', body: {}, seq: 1 }),
          plugin: 'failing',
          user: 'guest',
        },
        // item が無いので WaitingError
        remoteItemOperation({
          type: 'addNote',
          body: { itemId: missingItemId, text: 'n1' },
          seq: 1,
        }),
        // item が無いので外部キーの違反
        remoteItemOperation({
          type: 'addUncheckedNote',
          body: { itemId: missingItemId, text: 'n2' },
          seq: 2,
        }),
      ]

      await pluginRuntime.applyReceived(operations)

      expect(
        await Promise.all(
          operations.map(({ id }) => operationLog.getStatus(id))
        )
      ).toEqual(['ignored', 'waiting', 'broken'])
      expect(changed).toEqual([])
    })

    test('consume が失敗するか allow で拒否されて operator が reject したら、changed は出ない', async () => {
      const { plugins, pluginRuntime, currentUser } =
        await setupPlugins(itemPluginDefs)
      const exposed = pluginRuntime.expose(plugins)
      const changed = recordChanged(pluginRuntime)

      await expect(exposed.failing.operator.fail()).rejects.toThrowError(
        'consume failed'
      )
      currentUser.set('guest')
      await expect(exposed.failing.operator.fail()).rejects.toThrowError(
        NotAllowedError
      )

      expect(changed).toEqual([])
    })

    test('既にログにある operation だけを受信したら、changed は出ない', async () => {
      const { pluginRuntime } = await setupPlugins(pluginDefs)
      const operation = remoteSaveTag(1, 'todo')
      await pluginRuntime.applyReceived([operation])
      const changed = recordChanged(pluginRuntime)

      await pluginRuntime.applyReceived([operation])

      expect(changed).toEqual([])
    })
  })
})

describe('作り直しの replay', () => {
  /** chain を作り直す (作り直しを待つ組に積み、排他に入る処理に作り直させる) */
  async function rebuildChain({
    pluginManager,
    pluginRuntime,
  }: Pick<
    Awaited<ReturnType<typeof setupPlugins>>,
    'pluginManager' | 'pluginRuntime'
  >) {
    pluginManager.requireRebuild('chain')
    // 1 件も受信しないので、受信の側の再試行は走らない
    await pluginRuntime.applyReceived([])
  }

  test('ログの順で前のものが後のものを待つ連なりは、作り直しの中で、applied になるものが無くなるまで waiting を再試行してすべて applied になる', async () => {
    const setup = await setupPlugins({ chain: chainPluginDef })
    // ログの順の 1 周では d だけ、続く 1 周ごとに c、b、a の順に 1 件ずつ applied になる
    const operations = [
      chainOperation('a', 'b', 1),
      chainOperation('b', 'c', 2),
      chainOperation('c', 'd', 3),
      chainOperation('d', null, 4),
    ]
    await setup.pluginRuntime.applyReceived(operations)

    await rebuildChain(setup)

    expect(await setup.plugins.chain.core.getKeys()).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    for (const { id } of operations) {
      expect(await setup.operationLog.getStatus(id)).toBe('applied')
    }
  })

  test('operation を区切って読む件数をまたぐ数の operation も、1 件も欠けずに作り直す', async () => {
    const setup = await setupPlugins({ chain: chainPluginDef })
    // plugin-runtime の rebuildBatchSize (200) の 2 倍を超える数。件数を変えたら、またぐ数にする
    const keys = Array.from({ length: 450 }, (_, i) => `key-${1000 + i}`)
    await setup.pluginRuntime.applyReceived(
      keys.map((key, i) => chainOperation(key, null, i + 1))
    )

    await rebuildChain(setup)

    expect(await setup.plugins.chain.core.getKeys()).toEqual(keys)
  })

  test('途中の operation の consume が失敗しても、その operation の変更だけが残らず、前後の operation は適用され、状態と broken の通知は受信したときと同じ', async () => {
    const setup = await setupPlugins(itemPluginDefs)
    const { pluginManager, pluginRuntime, plugins, operationLog } = setup
    const itemId = uuidv7()
    const lateItemId = uuidv7()
    const addItem = (id: string, name: string, seq: number) =>
      remoteItemOperation({ type: 'addItem', body: { id, name }, seq })
    const operations = [
      addItem(itemId, 'first', 1),
      // item を保存した後で失敗する (保存した item は残らない)
      remoteItemOperation({
        type: 'addBrokenItem',
        body: { id: uuidv7(), name: 'broken' },
        seq: 2,
      }),
      // ログの順で参照先より前なので、外部キーの違反で失敗する
      remoteItemOperation({
        type: 'addUncheckedNote',
        body: { itemId: lateItemId, text: 'unchecked' },
        seq: 3,
      }),
      // 参照先を待ち、作り直しの中の再試行で applied になる
      remoteItemOperation({
        type: 'addNote',
        body: { itemId: lateItemId, text: 'waited' },
        seq: 4,
      }),
      remoteItemOperation({
        type: 'addNote',
        body: { itemId, text: 'denied' },
        seq: 5,
        user: 'mallory',
      }),
      remoteItemOperation({
        type: 'addNote',
        body: { itemId: uuidv7(), text: 'waiting' },
        seq: 6,
      }),
      addItem(lateItemId, 'late', 7),
    ]
    const read = async () => ({
      items: await plugins.item.core.getItemNames(),
      notes: await plugins.item.core.getNotes(),
      statuses: await Promise.all(
        operations.map(({ id }) => operationLog.getStatus(id))
      ),
    })
    const received = recordEvents(pluginRuntime)
    await pluginRuntime.applyReceived(operations)
    const before = await read()
    expect(before).toEqual({
      items: ['first', 'late'],
      notes: [{ itemId: lateItemId, text: 'waited' }],
      statuses: [
        'applied',
        'broken',
        'broken',
        'applied',
        'ignored',
        'waiting',
        'applied',
      ],
    })
    expect(received.broken.map(({ operation }) => operation)).toEqual([
      operations[1],
      operations[2],
    ])

    const rebuilt = recordEvents(pluginRuntime)
    pluginManager.requireRebuild('item')
    await pluginRuntime.applyReceived([])

    expect(await read()).toEqual(before)
    expect(rebuilt.broken.map(({ operation }) => operation)).toEqual([
      operations[1],
      operations[2],
    ])
    expect(rebuilt.applied).toEqual([])
  })

  test('作り直しの確定が失敗すると、作り直しを始めた直後の状態のまま reject し、broken を通知せず、次の処理が始めからやり直す', async () => {
    let failCommit = false
    const connection = openStatementGatedConnection(':memory:', async (sql) => {
      if (failCommit && sql.startsWith('COMMIT')) {
        failCommit = false
        throw new Error('commit failed')
      }
    })
    const setup = await setupPlugins(itemPluginDefs, { connection })
    const { pluginManager, pluginRuntime, plugins, operationLog } = setup
    const operations = [
      remoteItemOperation({
        type: 'addItem',
        body: { id: uuidv7(), name: 'item' },
        seq: 1,
      }),
      remoteItemOperation({
        type: 'addBrokenItem',
        body: { id: uuidv7(), name: 'broken' },
        seq: 2,
      }),
    ]
    await pluginRuntime.applyReceived(operations)
    // 始めを済ませてから、残りの確定を失敗させる
    await setup.sqlStore.transaction(() => pluginManager.beginRebuild('item'))
    const { broken } = recordEvents(pluginRuntime)
    failCommit = true

    await expect(pluginRuntime.applyReceived([])).rejects.toThrow(
      'commit failed'
    )
    expect(await plugins.item.core.getItemNames()).toEqual([])
    expect(broken).toEqual([])

    await pluginRuntime.applyReceived([])
    expect(await plugins.item.core.getItemNames()).toEqual(['item'])
    expect(await operationLog.getStatus(operations[0]!.id)).toBe('applied')
    expect(broken.map(({ operation }) => operation)).toEqual([operations[1]])
  })

  test('作り直しの途中で SQLite がトランザクションごと取り消すと、作り直しの全体が失敗し、続く operation を書かない', async () => {
    let rollback = async () => {}
    const table = {
      rows: createTableDef('rollbackRows', ({ string }) => ({
        id: { type: string(), notNull: true },
      })),
    }
    const def = definePlugin()
      .name('rollback')
      .table(table)
      .repository({
        read: ({ store }) => ({
          fetchIds: async () =>
            (await store.table(table.rows).select`ORDER BY id`).map(
              ({ id }) => id as string
            ),
        }),
        write: ({ store }) => ({
          save: (id: string) =>
            store
              .table(table.rows)
              .saveAll([{ id: table.rows.columns.id.as(id) }]),
        }),
      })
      .schema(({ string }) => ({ put: { version: 1, body: { id: string() } } }))
      .consumer(({ repo }) => ({
        async put(_meta, { id }) {
          await repo.save(id)
          if (id === 'b') {
            await rollback()
          }
        },
      }))
      .operation(() => ({ put: (id: string) => [{ id }] }))
      .core(({ repo }) => ({ getIds: () => repo.fetchIds() }))
      .define()
    const setup = await setupPlugins({ rollback: def })
    const operations = ['a', 'b', 'c'].map((id, i) => ({
      ...remoteItemOperation({ type: 'put', body: { id }, seq: i + 1 }),
      plugin: 'rollback',
    }))
    await setup.pluginRuntime.applyReceived(operations)
    rollback = async () => {
      rollback = async () => {}
      // 容量の不足などで SQLite が自分でトランザクションを取り消した状態にする
      await setup.sqlStore.sql`ROLLBACK`.execute()
      throw new Error('disk full')
    }

    setup.pluginManager.requireRebuild('rollback')
    await expect(setup.pluginRuntime.applyReceived([])).rejects.toThrow(
      'disk full'
    )
    expect(await setup.plugins.rollback.core.getIds()).toEqual([])

    await setup.pluginRuntime.applyReceived([])
    expect(await setup.plugins.rollback.core.getIds()).toEqual(['a', 'b', 'c'])
  })

  test('作り直しは、operation と待つ周の数によらず、始めと残りの 2 回だけ確定する', async () => {
    let commits = 0
    const setup = await setupPlugins(
      { chain: chainPluginDef },
      {
        connection: openStatementGatedConnection(':memory:', async (sql) => {
          commits += sql.startsWith('COMMIT') ? 1 : 0
        }),
      }
    )
    const operations = [
      // ログの順の 1 周の後で、2 周待つ
      chainOperation('a', 'b', 1),
      chainOperation('b', 'c', 2),
      ...Array.from({ length: 210 }, (_, i) =>
        chainOperation(i === 0 ? 'c' : `key-${i}`, null, i + 3)
      ),
    ]
    await setup.pluginRuntime.applyReceived(operations)

    setup.pluginManager.requireRebuild('chain')
    commits = 0
    // 公開面の読み取りは自分では確定しない
    const { chain } = setup.pluginRuntime.expose(setup.plugins)
    expect(await chain.core.getKeys()).toHaveLength(operations.length)

    expect(commits).toBe(2)
  })

  test('1 件の変更を取り消せなければ、その変更を確定せずに作り直しの全体が失敗し、次の処理が始めからやり直す', async () => {
    let failRollbackTo = false
    const setup = await setupPlugins(itemPluginDefs, {
      connection: openStatementGatedConnection(':memory:', async (sql) => {
        if (failRollbackTo && sql.startsWith('ROLLBACK TO')) {
          failRollbackTo = false
          throw new Error('cannot roll back')
        }
      }),
    })
    const { pluginManager, pluginRuntime, plugins } = setup
    const brokenItem = remoteItemOperation({
      type: 'addBrokenItem',
      body: { id: uuidv7(), name: 'broken' },
      seq: 1,
    })
    const item = remoteItemOperation({
      type: 'addItem',
      body: { id: uuidv7(), name: 'item' },
      seq: 2,
    })
    await pluginRuntime.applyReceived([brokenItem, item])

    pluginManager.requireRebuild('item')
    failRollbackTo = true
    await expect(pluginRuntime.applyReceived([])).rejects.toThrow('broken item')
    expect(await plugins.item.core.getItemNames()).toEqual([])

    await pluginRuntime.applyReceived([])
    expect(await plugins.item.core.getItemNames()).toEqual(['item'])
  })

  test('ログの順で参照先より前にあって broken になった operation は、作り直しを含む retryUnapplied でも試し直されて applied になる', async () => {
    const { pluginManager, pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const itemId = uuidv7()
    const note = remoteItemOperation({
      type: 'addUncheckedNote',
      body: { itemId, text: 'note' },
      seq: 1,
    })
    await pluginRuntime.applyReceived([
      note,
      remoteItemOperation({
        type: 'addItem',
        body: { id: itemId, name: 'item' },
        seq: 2,
      }),
    ])
    expect(await operationLog.getStatus(note.id)).toBe('broken')

    pluginManager.requireRebuild('item')
    await pluginRuntime.retryUnapplied()

    expect(await operationLog.getStatus(note.id)).toBe('applied')
    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'note' },
    ])
  })

  test('作り直しを待つプラグインの新しい operation を受信すると、作り直した後で適用する', async () => {
    const setup = await setupPlugins({ chain: chainPluginDef })
    await setup.pluginRuntime.applyReceived([chainOperation('a', null, 1)])
    setup.pluginManager.requireRebuild('chain')

    const received = chainOperation('b', 'a', 2)
    await setup.pluginRuntime.applyReceived([received])

    expect(await setup.plugins.chain.core.getKeys()).toEqual(['a', 'b'])
    expect(await setup.operationLog.getStatus(received.id)).toBe('applied')
  })

  test('試し直しても waiting のままの operation は、DB の行を書き換えない', async () => {
    const { pluginRuntime, sqlStore } = await setupPlugins({
      chain: chainPluginDef,
    })
    await pluginRuntime.applyReceived([chainOperation('a', 'missing', 1)])
    const readChanges = () =>
      sqlStore.sql`SELECT total_changes() AS changes`.fetch()
    const before = await readChanges()

    await pluginRuntime.retryUnapplied()

    expect(await readChanges()).toEqual(before)
  })

  test.each(['node-sqlite', 'sqlite-wasm'])(
    '本文の索引に書いた後で失敗する operation を含めて作り直しても、索引と表に失敗した分は残らない (%s)',
    async (engine) => {
      const table = {
        memos: createTableDef('memos', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      }
      const def = definePlugin()
        .name('memo')
        .indexes({ text: textIndexDef })
        .table(table)
        .repository({
          read: () => ({}),
          write: ({ store }) => ({
            save: (id: string) =>
              store
                .table(table.memos)
                .saveAll([{ id: table.memos.columns.id.as(id) }]),
          }),
        })
        .schema(({ string }) => ({
          put: { version: 1, body: { id: string(), end: string() } },
        }))
        .consumer(({ repo, derived }) => ({
          async put(_meta, { id, end }) {
            await repo.save(id)
            await derived.text.put(id, `本文の索引 ${id}`)
            if (end === 'broken') {
              throw new Error('broken memo')
            }
            if (end === 'waiting') {
              throw new WaitingError('waiting memo')
            }
          },
        }))
        .operation(() => ({ put: (id: string, end: string) => [{ id, end }] }))
        .core(() => ({}))
        .define()
      const { pluginManager, pluginRuntime, sqlStore } = await setupPlugins(
        { memo: def },
        engine === 'sqlite-wasm'
          ? { connection: await openSqliteWasmInThisThread({ type: 'memory' }) }
          : {}
      )
      const ends = ['applied', 'broken', 'applied', 'waiting', 'applied']
      await pluginRuntime.applyReceived(
        ends.map((end, i) => ({
          ...remoteItemOperation({
            type: 'put',
            body: { id: `memo-${i}`, end },
            seq: i + 1,
          }),
          plugin: 'memo',
        }))
      )

      pluginManager.requireRebuild('memo')
      await pluginRuntime.applyReceived([])

      const ids = ['memo-0', 'memo-2', 'memo-4'].map((id) => ({ id }))
      expect(
        await sqlStore.sql`SELECT id FROM memos ORDER BY id`.fetch()
      ).toEqual(ids)
      const fts = fullTextIndexName(textRecords.columns.text)
      expect(
        await sqlStore.sql`
          SELECT r.id FROM ${raw(`"${fts}"`)} AS f
          INNER JOIN text_records AS r ON r.rowid = f.rowid
          WHERE f.text MATCH ${normalizeWord('本文の索引')} ORDER BY r.id
        `.fetch()
      ).toEqual(ids)
      // 索引と表が食い違えば失敗する
      await sqlStore.sql`
        INSERT INTO ${raw(`"${fts}"`)}(${raw(`"${fts}"`)}, rank) VALUES ('integrity-check', 1)
      `.execute()
      expect(
        (
          await sqlStore.sql`SELECT status FROM operations ORDER BY lamport`.fetch()
        ).map(({ status }) => status)
      ).toEqual(ends)
      await sqlStore.close()
    }
  )
})

describe('受信した operation をまとめて確定する', () => {
  /** 文を見られる接続で item のプラグインを用意し、`COMMIT` の回数を数える。`fail` に文を渡すと、その文を 1 回失敗させる */
  async function setupGated() {
    const gate = { commits: 0, fail: undefined as string | undefined }
    const setup = await setupPlugins(itemPluginDefs, {
      connection: openStatementGatedConnection(':memory:', async (sql) => {
        if (gate.fail !== undefined && sql.startsWith(gate.fail)) {
          gate.fail = undefined
          throw new Error('statement failed')
        }
        gate.commits += sql.startsWith('COMMIT') ? 1 : 0
      }),
    })
    return { ...setup, gate }
  }
  const items = (types: ('addItem' | 'addBrokenItem')[]) =>
    types.map((type, i) =>
      remoteItemOperation({
        type,
        body: { id: uuidv7(), name: `item-${i}` },
        seq: i + 1,
        lamport: i + 1,
      })
    )
  const statusesOf = (
    operationLog: OperationLog,
    operations: StampedOperation[]
  ) => Promise.all(operations.map(({ id }) => operationLog.getStatus(id)))

  test('受信した operation は、件数によらず、記録と、適用の 1 周ごとに 1 回だけ確定する', async () => {
    let commits = 0
    const { pluginRuntime, operationLog } = await setupPlugins(
      { chain: chainPluginDef },
      {
        connection: openStatementGatedConnection(':memory:', async (sql) => {
          commits += sql.startsWith('COMMIT') ? 1 : 0
        }),
      }
    )
    const operations = [
      chainOperation('a', 'b', 1),
      chainOperation('b', 'c', 2),
      ...Array.from({ length: 30 }, (_, i) =>
        chainOperation(i === 0 ? 'c' : `key-${i}`, null, i + 3)
      ),
    ]
    commits = 0

    await pluginRuntime.applyReceived(operations)

    expect(await operationLog.getUnapplied()).toEqual([])
    // 記録、受信した順の 1 周、b が applied になる周、a が applied になる周
    expect(commits).toBe(4)
  })

  test('applied と broken は、その周を確定した後に、起きた順に 1 件ずつ通知する', async () => {
    const { pluginRuntime, gate } = await setupGated()
    const operations = items(['addItem', 'addBrokenItem', 'addItem'])
    const events: unknown[] = []
    pluginRuntime.addEventListener('applied', ({ detail }) => {
      events.push(['applied', detail.operations, gate.commits])
    })
    pluginRuntime.addEventListener('broken', ({ detail }) => {
      events.push(['broken', [detail.operation], gate.commits])
    })
    gate.commits = 0

    await pluginRuntime.applyReceived(operations)

    expect(events).toEqual([
      ['applied', [operations[0]], 2],
      ['broken', [operations[1]], 2],
      ['applied', [operations[2]], 2],
    ])
  })

  test('まとめた確定が失敗すると、1 件ずつ確定し直し、同じ結果になる', async () => {
    const { pluginRuntime, plugins, operationLog, gate } = await setupGated()
    const operations = items(['addItem', 'addBrokenItem', 'addItem'])
    const { applied, broken } = recordEvents(pluginRuntime)
    // 適用の確定を失敗させる ((plugin, actor, seq) の重なりの通知は、記録の確定と適用の間に出る)
    pluginRuntime.addEventListener('seqConflict', () => {
      gate.fail = 'COMMIT'
    })

    await pluginRuntime.applyReceived([
      ...operations,
      { ...operations[0]!, id: uuidv7() },
    ])

    expect(gate.fail).toBeUndefined()
    expect(await plugins.item.core.getItemNames()).toEqual(['item-0', 'item-2'])
    expect(await statusesOf(operationLog, operations)).toEqual([
      'applied',
      'broken',
      'applied',
    ])
    expect(applied.map((detail) => detail.operations)).toEqual([
      [operations[0]],
      [operations[2]],
    ])
    expect(broken.map(({ operation }) => operation)).toEqual([operations[1]])
  })

  test('1 件ずつの確定し直しでも確定できない operation は、broken にして知らせ、続く operation と、それを待つ operation は適用する', async () => {
    /** 失敗させる `COMMIT` (数え始めてからの番号) */
    const failing = new Set<number>()
    let commits = 0
    const { pluginRuntime, operationLog, plugins } = await setupPlugins(
      { chain: chainPluginDef },
      {
        connection: openStatementGatedConnection(':memory:', async (sql) => {
          if (sql.startsWith('COMMIT') && failing.has(++commits)) {
            throw new Error(`commit ${commits} failed`)
          }
        }),
      }
    )
    const operations = [
      chainOperation('waits', 'c', 1),
      chainOperation('b', null, 2),
      chainOperation('c', null, 3),
    ]
    const { applied, broken } = recordEvents(pluginRuntime)
    commits = 0
    // 1: 記録、2: まとめた確定、3 と 4: 待つ operation の確定と b の確定
    failing.add(2).add(4)

    await pluginRuntime.applyReceived(operations)

    expect(await statusesOf(operationLog, operations)).toEqual([
      'applied',
      'broken',
      'applied',
    ])
    expect(await plugins.chain.core.getKeys()).toEqual(['c', 'waits'])
    expect(applied.map((detail) => detail.operations)).toEqual([
      [operations[2]],
      [operations[0]],
    ])
    expect(broken.map(({ operation }) => operation)).toEqual([operations[1]])
    expect((broken[0]?.error as Error).message).toContain('commit 4 failed')
  })

  test('1 件の変更を取り消せないと、その変更を残さずに、1 件ずつ確定し直す', async () => {
    const { pluginRuntime, plugins, operationLog, gate } = await setupGated()
    const operations = items(['addItem', 'addBrokenItem', 'addItem'])
    gate.fail = 'ROLLBACK TO'

    await pluginRuntime.applyReceived(operations)

    expect(gate.fail).toBeUndefined()
    expect(await plugins.item.core.getItemNames()).toEqual(['item-0', 'item-2'])
    expect(await statusesOf(operationLog, operations)).toEqual([
      'applied',
      'broken',
      'applied',
    ])
  })

  test('容量が足りずに文が失敗すると、入る分だけを適用し、残りは broken にして失敗せず、空きができた後の再試行ですべて applied になる', async () => {
    const { pluginRuntime, operationLog, sqlStore } = await setupGated()
    const operations = items(Array.from({ length: 200 }, () => 'addItem'))
    await pluginRuntime.applyReceived(operations)
    // 記録だけが済んだ状態にする
    await sqlStore.sql`DELETE FROM items`.execute()
    await sqlStore.sql`UPDATE operations SET status = ${'waiting'}`.execute()
    await sqlStore.sql`VACUUM`.execute()
    const [{ pageCount } = { pageCount: 0 }] =
      await sqlStore.sql`PRAGMA page_count`.fetch<{ pageCount: number }>()
    await sqlStore
      .sql([
        `PRAGMA max_page_count = ${pageCount + 2}`,
      ] as unknown as TemplateStringsArray)
      .fetch()

    await pluginRuntime.retryUnapplied()

    const statuses = await statusesOf(operationLog, operations)
    expect(new Set(statuses)).toEqual(new Set(['applied', 'broken']))

    await sqlStore.sql`PRAGMA max_page_count = 100000`.fetch()
    await pluginRuntime.retryUnapplied()
    expect(await operationLog.getUnapplied()).toEqual([])
  })
})
