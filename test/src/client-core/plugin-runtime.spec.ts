import { describe, expect, test, vi } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { searchablePluginDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { createWorkspace, startRelayServer } from '../helper/c2c.ts'
import { setupPlugins, type PluginRuntime } from '../helper/client-core.ts'
import { itemPluginDefs } from '../helper/plugin.ts'

const server = await startRelayServer(48700)
const pluginDefs = builtinPluginDefs

const uuidv7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function recordEvents(pluginRuntime: PluginRuntime) {
  const operated: StampedOperation[][] = []
  const consumeFailed: { operation: StampedOperation; error: unknown }[] = []
  const invalidOperation: { operation: unknown; error: string }[] = []
  const seqConflict: { operation: StampedOperation; existingId: string }[] = []
  pluginRuntime.addEventListener('operated', ({ detail }) => {
    operated.push(detail)
  })
  pluginRuntime.addEventListener('consumeFailed', ({ detail }) => {
    consumeFailed.push(detail)
  })
  pluginRuntime.addEventListener('invalidOperation', ({ detail }) => {
    invalidOperation.push(detail)
  })
  pluginRuntime.addEventListener('seqConflict', ({ detail }) => {
    seqConflict.push(detail)
  })
  return { operated, consumeFailed, invalidOperation, seqConflict }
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

describe('operator', () => {
  test('operator は operation を記録して consume し、付帯情報つきの operation を operated で知らせる', async () => {
    // c2c communicator を持たない (接続していない) 端末でも使える
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      pluginDefs,
      { actorId: 'X' }
    )
    const { operated } = recordEvents(pluginRuntime)
    const exposed = pluginRuntime.expose(plugins)

    await exposed.tag.operator.saveTag('todo', 'red')

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
      color: 'red',
    })
    expect(operated).toHaveLength(1)
    const [tag, searchable] = assertIsNotAny(operated[0]!).is<
      StampedOperation[]
    >()
    expect(tag).toMatchObject({
      plugin: 'tag',
      type: 'saveTag',
      actor: 'X',
      seq: 1,
    })
    expect(searchable).toMatchObject({
      plugin: 'searchable',
      type: 'saveRecord',
      actor: 'X',
      seq: 1,
    })
    expect(tag?.id).toMatch(uuidv7Pattern)
    expect(searchable!.lamport).toBeGreaterThan(tag!.lamport)
    // ログにも記録されている
    expect(
      await operationLog.getOperationsAfter(
        { plugins: ['tag', 'searchable'], summary: {} },
        new Set(['tag', 'searchable'])
      )
    ).toEqual({ operations: operated[0], hasMore: false })
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('2 つ目の consume が失敗したら、テーブルにもログにも残さずに reject し、operated を発行しない', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      itemPluginDefs,
      { actorId: 'X' }
    )
    const { operated } = recordEvents(pluginRuntime)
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
    expect(operated).toEqual([])

    // 失敗のあとも使え、ロールバックされた seq から振り直す
    await exposed.item.operator.addItem('b')
    expect(await plugins.item.core.getItemNames()).toEqual(['b'])
    expect(operated.flat().map(({ plugin, seq }) => ({ plugin, seq }))).toEqual(
      [{ plugin: 'item', seq: 1 }]
    )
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
        const { operated } = recordEvents(pluginRuntime)
        const exposed = pluginRuntime.expose(plugins)

        await expect(exposed.stray.operator.run(target)).rejects.toThrow(
          message
        )

        // 版を引ける先頭の operation も記録しない
        expect(await operationLog.getSummary(['stray', 'unknown'])).toEqual({
          stray: {},
          unknown: {},
        })
        expect(operated).toEqual([])
      }
    )
  })
})

describe('公開面', () => {
  test('expose の結果は operator / core / table だけを持ち、consume と operation を持たない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(pluginDefs)
    const exposed = pluginRuntime.expose(plugins)

    expect(Object.keys(exposed.tag).sort()).toEqual([
      'core',
      'operator',
      'table',
    ])
    expect(
      // @ts-expect-error -- 公開面に consume は無い
      exposed.tag.consume
    ).toBeUndefined()
    expect(
      // @ts-expect-error -- 公開面に operation は無い
      exposed.tag.operation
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
    const { operated } = recordEvents(pluginRuntime)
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
    expect(operated).toEqual([])
  })
})

describe('受信した operation の適用', () => {
  test('スキーマに合わない body の operation は未適用で残して通知し、同じ受信の後続は適用する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { consumeFailed } = recordEvents(pluginRuntime)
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
    // 受信したときと、後続を適用できたあとの再試行で、2 回失敗する
    expect(consumeFailed.map(({ operation }) => operation)).toEqual([
      invalid,
      invalid,
    ])
    expect((consumeFailed[0]?.error as Error).message).toBe(
      'invalid body of item.addItem at name: expected string'
    )
  })

  test('一部の consume が失敗しても続きを適用し、失敗したものは未適用として残して通知する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { consumeFailed } = recordEvents(pluginRuntime)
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
    // 受信したときと、1 件以上を適用できたあとの再試行で、2 回失敗する
    expect(consumeFailed.map(({ operation }) => operation)).toEqual([
      operations[1],
      operations[1],
    ])
    expect(consumeFailed[0]?.error).toBeInstanceOf(Error)
    expect((consumeFailed[0]?.error as Error).message).toBe('broken item')
  })

  test('参照先が後から届くと、その適用のあとで再試行されて適用済みになる', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { consumeFailed } = recordEvents(pluginRuntime)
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

    // 参照先の item が無いので失敗する
    await pluginRuntime.applyReceived([note])
    expect(await plugins.item.core.getNotes()).toEqual([])
    expect(await operationLog.getUnapplied()).toEqual([note])

    await pluginRuntime.applyReceived([item])

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'note' },
    ])
    expect(await operationLog.getUnapplied()).toEqual([])
    expect(consumeFailed.map(({ operation }) => operation)).toEqual([note])
  })

  test('1 件も適用できなかったときは、未適用のものを再試行しない', async () => {
    const { pluginRuntime } = await setupPlugins(itemPluginDefs)
    const { consumeFailed } = recordEvents(pluginRuntime)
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

    expect(consumeFailed.map(({ operation }) => operation)).toEqual([
      first,
      second,
    ])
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

    // 前提が満たされた (プラグインの更新などで) ことにする
    await sqlStore.sql`
      INSERT INTO items (id, name) VALUES (${itemId}, ${'a'})
    `.execute()
    await pluginRuntime.retryUnapplied()

    expect(await plugins.item.core.getNotes()).toEqual([
      { itemId, text: 'earlier' },
      { itemId, text: 'later' },
    ])
    expect(await operationLog.getUnapplied()).toEqual([])
  })

  test('同じ operation を 2 回受信しても、consume は 1 回だけ行い、重なりとして通知しない', async () => {
    const { pluginRuntime, plugins } = await setupPlugins(itemPluginDefs)
    const { consumeFailed, seqConflict } = recordEvents(pluginRuntime)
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
    expect(consumeFailed).toEqual([])
    expect(seqConflict).toEqual([])
  })

  test('(plugin, actor, seq) がログにある別の operation と重なる operation は、記録も consume もせずに通知する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(itemPluginDefs)
    const { consumeFailed, seqConflict } = recordEvents(pluginRuntime)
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
    expect(consumeFailed).toEqual([])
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
    const { operated, consumeFailed } = recordEvents(pluginRuntime)
    await pluginRuntime.expose(plugins).item.operator.addItem('a')

    expect(await pluginRuntime.applyReceived(operated.flat())).toEqual([])

    expect(await plugins.item.core.getItemNames()).toEqual(['a'])
    expect(consumeFailed).toEqual([])
  })

  test('導入していないプラグインの operation は、記録も consume もしない', async () => {
    const remote = await setupPlugins(pluginDefs, { actorId: 'Y' })
    const { operated } = recordEvents(remote.pluginRuntime)
    await remote.pluginRuntime
      .expose(remote.plugins)
      .tag.operator.saveTag('todo', 'red')
    const [tag, searchable] = operated.flat()

    const { pluginRuntime, operationLog } = await setupPlugins({
      searchable: searchablePluginDef,
    })
    const recorded = await pluginRuntime.applyReceived([tag!, searchable!])

    expect(recorded).toEqual([searchable])
    expect(await operationLog.getSummary(['tag', 'searchable'])).toEqual({
      tag: {},
      searchable: { Y: 1 },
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

    await sender!.exposed.tag.operator.saveTag('todo', 'red')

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
      // 他のプラグイン (searchable) の operation も一緒に届く
      expect(
        await receiver.operationLog.getSummary(['tag', 'searchable'])
      ).toEqual({
        tag: { [sender!.actorId]: 1 },
        searchable: { [sender!.actorId]: 1 },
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
      expect(await staying!.plugins.tag.core.getTagByName('todo')).toBeDefined()
    )
    expect(await leaving!.plugins.tag.core.getTagByName('todo')).toBeUndefined()
    for (const outsider of outsiders) {
      expect(
        await outsider.plugins.tag.core.getTagByName('todo')
      ).toBeUndefined()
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
    await sender!.exposed.item.operator.addItem('b')

    await vi.waitFor(async () =>
      expect(await receiver!.plugins.item.core.getItemNames()).toEqual(['b'])
    )
    expect(await receiver!.operationLog.getUnapplied()).toEqual([])
  })
})
