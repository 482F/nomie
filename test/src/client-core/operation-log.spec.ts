import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { initSqlStore } from '../helper/sql-store.ts'
import { WorkspaceClosedError } from '@nomie/client-core/errors.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  initOperationLog,
  operationLogI,
  type OperationStatus,
  type Summary,
} from '@nomie/client-core/operation-log.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type {
  Operation,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../helper/client-core.ts'
import { labelPluginDefs } from '../helper/plugin.ts'

type OperationLog = ExtractAnnotatedPropTypes<typeof operationLogI>['instance']

const uuidv7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const loadedPlugins = new Set(['tag', 'label'])

type LogOptions = {
  actorId: string
  /** 省略すると `create` */
  mode?: 'create' | 'open'
  diffLimit?: number
}

/** plugin-runtime の無い scope にログを用意する (書く手段は取り出していない) */
function createRawOperationLog(options: LogOptions, fileName = ':memory:') {
  return new Promise<OperationLog>((resolve, reject) =>
    di
      .main(
        {
          dependencies: { operationLog: operationLogI },
          init(scope) {
            scope
              .init(initSqlStore, fileName)
              .init(initOperationLog, { mode: 'create', ...options })
          },
        },
        ({ operationLog }) => resolve(operationLog)
      )
      .catch(reject)
  )
}

/**
 * ログを用意し、書く手段を取り出して、読む手段と合わせて返す。
 * 手元の記録 (`recordLocal`) は、`user` (省略すると null) を付けて記録する
 */
async function createOperationLog(
  { user = null, ...options }: LogOptions & { user?: string | null },
  fileName = ':memory:'
) {
  const log = await createRawOperationLog(options, fileName)
  const writer = log.takeWriter()
  return {
    ...log,
    ...writer,
    recordLocal: (operations: readonly VersionedOperation[]) =>
      writer.recordLocal(operations, user),
  }
}

/** 手元で記録する operation (版は runtime が付ける値の代わりに 1 を付ける) */
type VersionedOperation = Operation & { version: number }

function tagOperation(name: string): VersionedOperation {
  return { plugin: 'tag', type: 'saveTag', version: 1, body: { name } }
}

function labelOperation(): VersionedOperation {
  return {
    plugin: 'label',
    type: 'saveLabel',
    version: 1,
    body: { id: 'label-1', name: 'a' },
  }
}

/** 他の端末で生成された (受信する) operation */
function remoteOperation(
  props: Pick<StampedOperation, 'actor' | 'seq'> & Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'tag',
    type: 'saveTag',
    version: 1,
    user: null,
    body: { name: `${props.actor}-${props.seq}` },
    lamport: props.seq,
    ...props,
  }
}

describe('ログを書く手段', () => {
  test('plugin-runtime を用意した scope では、取り出すとエラーになる', async () => {
    const { operationLog } = await setupPlugins(builtinPluginDefs)

    expect(() => operationLog.takeWriter()).toThrowError(
      'the writer of the operation log is already taken'
    )
  })

  test('plugin-runtime の無い scope では 1 回目は取り出せ、2 回目はエラーになる', async () => {
    const log = await createRawOperationLog({ actorId: 'X' })

    const writer = log.takeWriter()
    expect(() => log.takeWriter()).toThrowError(
      'the writer of the operation log is already taken'
    )
    // 取り出した手段で書ける
    await writer.recordLocal([tagOperation('a')], null)
    expect(await log.getSummary(['tag'])).toEqual({ tag: { X: 1 } })
  })

  test('インスタンスには読む手段と、列 (exclusive) と閉じる手段だけが残る', async () => {
    const log = await createRawOperationLog({ actorId: 'X' })

    expect(Object.keys(log).sort()).toEqual([
      'actorId',
      'close',
      'exclusive',
      'getOperationIds',
      'getOperations',
      'getOperationsAfter',
      'getStatus',
      'getSummary',
      'getUnapplied',
      'getUnappliedBodies',
      'takeWriter',
    ])
  })
})

describe('exclusive', () => {
  test('並行に呼んでも、渡した処理は呼んだ順に 1 つずつ実行される', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const events: string[] = []
    const run = (name: string, ms: number) =>
      log.exclusive(async () => {
        events.push(`start ${name}`)
        await new Promise((resolve) => setTimeout(resolve, ms))
        events.push(`end ${name}`)
        return name
      })

    const results = await Promise.all([run('a', 30), run('b', 0), run('c', 10)])

    expect(assertIsNotAny(results).is<string[]>()).toEqual(['a', 'b', 'c'])
    expect(events).toEqual([
      'start a',
      'end a',
      'start b',
      'end b',
      'start c',
      'end c',
    ])
  })

  test('前の処理が失敗しても、次の処理は実行される', async () => {
    const log = await createOperationLog({ actorId: 'X' })

    const failed = log.exclusive(async () => {
      throw new Error('failed')
    })
    const next = log.exclusive(async () => 'next')

    await expect(failed).rejects.toThrow('failed')
    expect(await next).toBe('next')
  })
})

describe('ログを閉じる', () => {
  test('閉じる前に渡した処理は順に実行され、close() はそれらが終わった後に resolve する。2 回目の close() も同じときに resolve する', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const gate = Promise.withResolvers<void>()
    const events: string[] = []

    const first = log.exclusive(async () => {
      await gate.promise
      events.push('first')
    })
    const second = log.exclusive(async () => {
      events.push('second')
    })
    const closing = log.close().then(() => events.push('closed'))
    const closingAgain = log.close().then(() => events.push('closed again'))
    gate.resolve()
    await Promise.all([first, second, closing, closingAgain])

    expect(events).toEqual(['first', 'second', 'closed', 'closed again'])
  })

  test('閉じた後に渡した処理は実行されず、exclusive は WorkspaceClosedError で reject する', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    let called = false

    await log.close()
    const result = log.exclusive(async () => {
      called = true
    })

    await expect(result).rejects.toBeInstanceOf(WorkspaceClosedError)
    expect(called).toBe(false)
  })
})

describe('手元の operation の記録', () => {
  test('手元で生成した operation は、渡した actorId・seq 1・UUIDv7 の id を持つ', async () => {
    const log = await createOperationLog({ actorId: 'X' })

    const [stamped] = await log.recordLocal([tagOperation('a')])

    expect(
      assertIsNotAny(stamped).is<StampedOperation | undefined>()
    ).toMatchObject({
      plugin: 'tag',
      type: 'saveTag',
      body: { name: 'a' },
      actor: 'X',
      seq: 1,
    })
    expect(stamped?.id).toMatch(uuidv7Pattern)
    // 手元の operation は適用済みとして記録する
    expect(await log.getUnapplied()).toEqual([])
  })

  test('seq はプラグインごとに 1 から振られる', async () => {
    const log = await createOperationLog({ actorId: 'X' })

    const first = await log.recordLocal([tagOperation('a'), labelOperation()])
    const second = await log.recordLocal([tagOperation('b')])

    expect(
      [...first, ...second].map(({ plugin, seq }) => ({ plugin, seq }))
    ).toEqual([
      { plugin: 'tag', seq: 1 },
      { plugin: 'label', seq: 1 },
      { plugin: 'tag', seq: 2 },
    ])
  })

  test('seq は他の actor の operation の seq に影響されない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    await log.recordReceived(
      [
        remoteOperation({ actor: 'Y', seq: 1 }),
        remoteOperation({ actor: 'Y', seq: 2 }),
      ],
      loadedPlugins
    )

    const [stamped] = await log.recordLocal([tagOperation('a')])

    expect(stamped).toMatchObject({ actor: 'X', seq: 1 })
  })

  test('返す body は、ログに保存した JSON を読み戻したもの', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    // JSON で往復すると形が変わる値 (型の検査を迂回して渡す)
    const body = {
      date: new Date(0),
      nested: { keep: 1, drop: undefined },
    } as unknown as Operation['body']

    const [stamped] = await log.recordLocal([
      { plugin: 'tag', type: 'saveTag', version: 1, body },
    ])

    // Date は文字列になり、値が undefined のキーは消える
    expect(stamped?.body).toStrictEqual({
      date: '1970-01-01T00:00:00.000Z',
      nested: { keep: 1 },
    })
    const { operations } = await log.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      loadedPlugins
    )
    expect(operations.map(({ body }) => body)).toStrictEqual([stamped?.body])
  })

  test('版: 読み込んでいるプラグインのスキーマの版を付ける', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(builtinPluginDefs)
    expect(plugins.tag.schema['saveTag']?.version).toBe(1)

    await pluginRuntime.expose(plugins).tag.operator.saveTag('todo', 'red')

    const { operations } = await operationLog.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      new Set(['tag'])
    )
    expect(operations.map(({ type, version }) => ({ type, version }))).toEqual([
      { type: 'saveTag', version: 1 },
    ])
  })

  test('user: ログイン中のユーザの、operator を呼んだ時点の値を付ける', async () => {
    const { pluginRuntime, plugins, operationLog, currentUser } =
      await setupPlugins(builtinPluginDefs, { user: 'alice' })
    const exposed = pluginRuntime.expose(plugins)

    await exposed.tag.operator.saveTag('a', 'red')
    currentUser.set('bob')
    await exposed.tag.operator.saveTag('b', 'red')

    const { operations } = await operationLog.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      new Set(['tag'])
    )
    expect(
      operations.map((operation) =>
        assertIsNotAny(operation.user).is<string | null>()
      )
    ).toEqual(['alice', 'bob'])
  })

  test('operator を呼んでから記録するまでにログイン中のユーザが切り替わっても、呼んだ時点の値を付ける', async () => {
    const gate = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    // consume の中で、外から与えた Promise を待つプラグイン
    const waitingPluginDef = definePlugin()
      .name('waiting')
      .schema(() => ({ wait: { version: 1, body: {} } }))
      .consumer(() => ({
        async wait() {
          reached.resolve()
          await gate.promise
        },
      }))
      .operation(() => ({ wait: () => [{}] }))
      .define()
    const { pluginRuntime, plugins, operationLog, currentUser } =
      await setupPlugins(
        { ...builtinPluginDefs, waiting: waitingPluginDef },
        { user: 'alice' }
      )
    const exposed = pluginRuntime.expose(plugins)

    const waiting = exposed.waiting.operator.wait()
    await reached.promise
    // 前の operator の記録と consume を待つ間に呼ぶ
    const tagged = exposed.tag.operator.saveTag('a', 'red')
    currentUser.set('bob')
    gate.resolve()
    await Promise.all([waiting, tagged])

    const { operations } = await operationLog.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      new Set(['tag'])
    )
    expect(operations.map(({ user }) => user)).toEqual(['alice'])
  })

  test('user を指定して記録する内部の口で、規則に合わない user を指定すると、記録せずに失敗する', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(builtinPluginDefs)

    await expect(
      pluginRuntime
        .operateAs({ tag: plugins.tag }, 'Alice')
        .tag.saveTag('a', 'red')
    ).rejects.toThrowError('invalid handle: "Alice"')

    expect(await operationLog.getSummary(['tag'])).toEqual({ tag: {} })
    expect(await plugins.tag.core.getTagByName('a')).toBeNull()
  })

  test('1 回の呼び出しで生成した複数の operation には、同じ user を付ける', async () => {
    const { pluginRuntime, plugins, operationLog } = await setupPlugins(
      labelPluginDefs,
      { user: 'alice' }
    )

    await pluginRuntime.expose(plugins).label.operator.saveLabel('a')

    const { operations } = await operationLog.getOperationsAfter(
      { plugins: ['label', 'tag'], summary: {} },
      loadedPlugins
    )
    expect(
      operations.map(({ plugin, type, user }) => ({ plugin, type, user }))
    ).toEqual([
      { plugin: 'label', type: 'saveLabel', user: 'alice' },
      { plugin: 'tag', type: 'saveTag', user: 'alice' },
    ])
  })

  test('ログイン中のユーザの初期値を渡さず、設定もしなければ null を付ける', async () => {
    const { pluginRuntime, plugins, operationLog } =
      await setupPlugins(builtinPluginDefs)

    await pluginRuntime.expose(plugins).tag.operator.saveTag('a', 'red')

    const { operations } = await operationLog.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      new Set(['tag'])
    )
    expect(operations.map(({ user }) => user)).toEqual([null])
  })

  test('actorId はワークスペース DB に保存せず、渡された値を使う', async () => {
    const fileName = join(tmpdir(), `nomie-operation-log-${uuidv7()}.sqlite`)
    try {
      const first = await createOperationLog({ actorId: 'X' }, fileName)
      await first.recordLocal([tagOperation('a')])

      // 同じワークスペース DB を別の actorId で開く
      const second = await createOperationLog(
        { actorId: 'Y', mode: 'open' },
        fileName
      )
      const [stamped] = await second.recordLocal([tagOperation('b')])

      expect(stamped).toMatchObject({ actor: 'Y', seq: 1 })
      expect(second.actorId).toBe('Y')
    } finally {
      await rm(fileName, { force: true })
    }
  })
})

describe('Lamport タイムスタンプ', () => {
  test('受信した operation の lamport より大きい lamport を付ける', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    await log.recordReceived(
      [remoteOperation({ actor: 'Y', seq: 1, lamport: 10 })],
      loadedPlugins
    )

    const [stamped] = await log.recordLocal([tagOperation('a')])

    expect(stamped?.lamport).toBeGreaterThan(10)
  })

  test('1 回の呼び出しで生成した複数の operation には、生成した順に大きくなる lamport を付ける', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const { plugins } = await setupPlugins(labelPluginDefs)
    await log.recordLocal([tagOperation('before')])

    // label の operation のあとに tag の operation が続く
    const operations = await plugins.label.operation.saveLabel('todo')
    const [label, tag] = await log.recordLocal(
      operations.map((operation) => ({ ...operation, version: 1 }))
    )

    expect(label?.plugin).toBe('label')
    expect(tag?.plugin).toBe('tag')
    expect(tag!.lamport).toBeGreaterThan(label!.lamport)
  })

  test('受信した operation の lamport は書き換えない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    await log.recordLocal([tagOperation('a'), tagOperation('b')])

    const operation = remoteOperation({ actor: 'Y', seq: 1, lamport: 1 })
    await log.recordReceived([operation], loadedPlugins)

    expect(await log.getUnapplied()).toEqual([operation])
  })
})

describe('受信した operation の記録', () => {
  test('新しく記録したものを、受け取った順に未適用として返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const operations = [
      remoteOperation({ actor: 'Y', seq: 2 }),
      remoteOperation({ actor: 'Y', seq: 1 }),
    ]

    const { recorded } = await log.recordReceived(operations, loadedPlugins)

    expect(assertIsNotAny(recorded).is<StampedOperation[]>()).toEqual(
      operations
    )
  })

  test('受信した operation の version と user は書き換えない', async () => {
    const log = await createOperationLog({ actorId: 'X', user: 'local-user' })
    const operations = [
      remoteOperation({ actor: 'Y', seq: 1, version: 3, user: 'remote-user' }),
      remoteOperation({ actor: 'Y', seq: 2, version: 1, user: null }),
    ]

    await log.recordReceived(operations, loadedPlugins)

    expect(await log.getUnapplied()).toEqual(operations)
  })

  test('既にログにある id の operation は記録しない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const operation = remoteOperation({ actor: 'Y', seq: 1 })
    const [local] = await log.recordLocal([tagOperation('a')])

    expect(
      (await log.recordReceived([operation], loadedPlugins)).recorded
    ).toEqual([operation])
    // 2 回目の受信、同じ受信の中での重複、手元で生成したもの
    expect(
      await log.recordReceived([operation, local!, operation], loadedPlugins)
    ).toEqual({ recorded: [], conflicts: [] })
    expect(await log.getUnapplied()).toEqual([operation])
  })

  test('(plugin, actor, seq) がログにある別の operation と重なるものは記録せず、ログにある operation の id と組にして返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const existing = remoteOperation({ actor: 'Y', seq: 1 })
    await log.recordReceived([existing], loadedPlugins)

    // id だけが違う
    const operation = { ...existing, id: uuidv7() }
    const result = await log.recordReceived([operation], loadedPlugins)

    expect(
      assertIsNotAny(result).is<{
        recorded: StampedOperation[]
        conflicts: { operation: StampedOperation; existingId: string }[]
      }>()
    ).toEqual({
      recorded: [],
      conflicts: [{ operation, existingId: existing.id }],
    })
    expect(await log.getUnapplied()).toEqual([existing])
  })

  test('手元で生成した operation と重なるものも、重なりとして返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const [local] = await log.recordLocal([tagOperation('a')])

    // 同じ actorId を使い回した別の端末が生成した operation
    const operation = remoteOperation({ actor: 'X', seq: 1 })
    expect(await log.recordReceived([operation], loadedPlugins)).toEqual({
      recorded: [],
      conflicts: [{ operation, existingId: local!.id }],
    })
  })

  test('同じ受信の中で重なる 2 件は、1 件目を記録し、2 件目を重なりとして返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const first = remoteOperation({ actor: 'Y', seq: 1 })
    const second = { ...first, id: uuidv7() }

    expect(await log.recordReceived([first, second], loadedPlugins)).toEqual({
      recorded: [first],
      conflicts: [{ operation: second, existingId: first.id }],
    })
  })

  test('読み込んでいないプラグインの operation は記録しない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const tag = remoteOperation({ actor: 'Y', seq: 1 })
    const label = remoteOperation({
      actor: 'Y',
      seq: 1,
      plugin: 'label',
      type: 'saveLabel',
    })

    const { recorded } = await log.recordReceived(
      [tag, label],
      new Set(['label'])
    )

    expect(recorded).toEqual([label])
    expect(await log.getUnapplied()).toEqual([label])
    expect(await log.getSummary(['tag', 'label'])).toEqual({
      tag: {},
      label: { Y: 1 },
    })
  })

  test('受信した値の余分なプロパティは記録しない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const operation = remoteOperation({ actor: 'Y', seq: 1 })

    const {
      recorded: [recorded],
    } = await log.recordReceived(
      [{ ...operation, extra: 'value' } as StampedOperation],
      loadedPlugins
    )

    expect(recorded).toStrictEqual(operation)
  })

  test('記録した直後の状態は、手元で生成したものが applied、受信したものが waiting', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const [local] = await log.recordLocal([tagOperation('a')])
    const {
      recorded: [received],
    } = await log.recordReceived(
      [remoteOperation({ actor: 'Y', seq: 1 })],
      loadedPlugins
    )

    expect(
      assertIsNotAny(await log.getStatus(local!.id)).is<
        OperationStatus | undefined
      >()
    ).toBe('applied')
    expect(await log.getStatus(received!.id)).toBe('waiting')
    expect(await log.getStatus(uuidv7())).toBeUndefined()
    expect(await log.getUnapplied()).toEqual([received])
  })

  test('applied か ignored にした operation は未適用の一覧から消える', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const {
      recorded: [first, second, third],
    } = await log.recordReceived(
      [
        remoteOperation({ actor: 'Y', seq: 1 }),
        remoteOperation({ actor: 'Y', seq: 2 }),
        remoteOperation({ actor: 'Y', seq: 3 }),
      ],
      loadedPlugins
    )

    await log.setStatus(first!.id, 'applied')
    await log.setStatus(second!.id, 'ignored')

    expect(await log.getUnapplied()).toEqual([third])
    expect(await log.getStatus(second!.id)).toBe('ignored')
  })

  test('未適用の一覧は状態で絞り込める', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const {
      recorded: [waiting, broken],
    } = await log.recordReceived(
      [
        remoteOperation({ actor: 'Y', seq: 1 }),
        remoteOperation({ actor: 'Y', seq: 2 }),
      ],
      loadedPlugins
    )

    await log.setStatus(broken!.id, 'broken')

    expect(await log.getUnapplied(['waiting'])).toEqual([waiting])
    expect(await log.getUnapplied(['broken'])).toEqual([broken])
    expect(await log.getUnapplied()).toEqual([waiting, broken])
    expect(await log.getUnapplied([])).toEqual([])
  })

  test('4 値以外の状態は書けない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const {
      recorded: [operation],
    } = await log.recordReceived(
      [remoteOperation({ actor: 'Y', seq: 1 })],
      loadedPlugins
    )

    await expect(
      log.setStatus(
        operation!.id,
        // @ts-expect-error -- 4 値以外の状態
        'unknown'
      )
    ).rejects.toThrow()
    expect(await log.getStatus(operation!.id)).toBe('waiting')
  })

  test('未適用の一覧は lamport → id の順に返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const ids = [uuidv7(), uuidv7()].sort()
    const operations = [
      remoteOperation({ actor: 'Y', seq: 1, lamport: 3 }),
      remoteOperation({ actor: 'Z', seq: 1, lamport: 2, id: ids[1] }),
      remoteOperation({ actor: 'W', seq: 1, lamport: 2, id: ids[0] }),
      remoteOperation({ actor: 'Y', seq: 2, lamport: 1 }),
    ]

    await log.recordReceived(operations, loadedPlugins)

    expect(await log.getUnapplied()).toEqual([
      operations[3],
      operations[2],
      operations[1],
      operations[0],
    ])
  })
})

describe('summary', () => {
  test('actor ごとに、1 から欠けずに持っている seq の最大値を返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    await log.recordLocal([tagOperation('a'), tagOperation('b')])
    await log.recordReceived(
      [
        // Y は 1, 2, 4 だけ持っている
        remoteOperation({ actor: 'Y', seq: 1 }),
        remoteOperation({ actor: 'Y', seq: 2 }),
        remoteOperation({ actor: 'Y', seq: 4 }),
        // Z は seq 1 を持っていない
        remoteOperation({ actor: 'Z', seq: 2 }),
        remoteOperation({
          actor: 'Y',
          seq: 1,
          plugin: 'label',
          type: 'saveLabel',
        }),
      ],
      loadedPlugins
    )

    expect(assertIsNotAny(await log.getSummary(['tag'])).is<Summary>()).toEqual(
      { tag: { X: 2, Y: 2 } }
    )
    expect(await log.getSummary(['tag', 'label'])).toEqual({
      tag: { X: 2, Y: 2 },
      label: { Y: 1 },
    })
    expect(await log.getSummary([])).toEqual({})
  })
})

describe('summary との差分', () => {
  test('相手の summary より seq が大きいものを lamport の順に返す', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    // lamport: x1 = 1, x2 = 2, y1 = 3, x3 = 4
    const [x1, x2] = await log.recordLocal([
      tagOperation('a'),
      tagOperation('b'),
    ])
    const {
      recorded: [y1],
    } = await log.recordReceived(
      [remoteOperation({ actor: 'Y', seq: 1, lamport: 3 })],
      loadedPlugins
    )
    const [x3] = await log.recordLocal([tagOperation('c')])

    const { operations, hasMore } = await log.getOperationsAfter(
      { plugins: ['tag'], summary: { tag: { X: 1 } } },
      loadedPlugins
    )

    expect(hasMore).toBe(false)
    expect(assertIsNotAny(operations).is<StampedOperation[]>()).toEqual([
      x2,
      y1,
      x3,
    ])
    // 相手が何も持っていなければ、すべて返す
    expect(
      (
        await log.getOperationsAfter(
          { plugins: ['tag'], summary: {} },
          loadedPlugins
        )
      ).operations
    ).toEqual([x1, x2, y1, x3])
  })

  test('相手のプラグインの一覧に無いプラグインの operation は返さない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const [, label] = await log.recordLocal([
      tagOperation('a'),
      labelOperation(),
    ])

    // summary に tag があっても、プラグインの一覧に無ければ返さない
    const { operations } = await log.getOperationsAfter(
      { plugins: ['label'], summary: { tag: { X: 0 } } },
      loadedPlugins
    )

    expect(operations).toEqual([label])
  })

  test('自身が読み込んでいないプラグインの operation は返さない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const [tag] = await log.recordLocal([tagOperation('a'), labelOperation()])

    const { operations } = await log.getOperationsAfter(
      { plugins: ['tag', 'label'], summary: {} },
      new Set(['tag'])
    )

    expect(operations).toEqual([tag])
  })

  test('欠番より後の operation は返さない', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const {
      recorded: [y1, y2],
    } = await log.recordReceived(
      [
        remoteOperation({ actor: 'Y', seq: 1 }),
        remoteOperation({ actor: 'Y', seq: 2 }),
        remoteOperation({ actor: 'Y', seq: 4 }),
      ],
      loadedPlugins
    )

    const { operations } = await log.getOperationsAfter(
      { plugins: ['tag'], summary: {} },
      loadedPlugins
    )

    expect(operations).toEqual([y1, y2])
  })

  test('相手の summary の不正な値は 0 とみなす', async () => {
    const log = await createOperationLog({ actorId: 'X' })
    const operations = await log.recordLocal([
      tagOperation('a'),
      tagOperation('b'),
    ])

    for (const summary of [
      { tag: { X: -1 } },
      { tag: { X: 1.5 } },
      { tag: { X: 'abc' } },
      { tag: 'abc' },
      null,
    ]) {
      expect(
        await log.getOperationsAfter(
          { plugins: ['tag'], summary: summary as unknown as Summary },
          loadedPlugins
        )
      ).toEqual({ operations, hasMore: false })
    }
  })

  test('上限を超える場合は上限まで返し、返したものを反映した summary で続きを求められる', async () => {
    const source = await createOperationLog({ actorId: 'X', diffLimit: 2 })
    await source.recordLocal([tagOperation('a'), tagOperation('b')])
    await source.recordReceived(
      [
        remoteOperation({ actor: 'Y', seq: 1, lamport: 1 }),
        remoteOperation({ actor: 'Y', seq: 2, lamport: 4 }),
      ],
      loadedPlugins
    )
    await source.recordLocal([tagOperation('c'), labelOperation()])

    // 取り寄せる側。応答を記録して summary を計算し直し、続きを求める
    const target = await createOperationLog({ actorId: 'Z' })
    const pages: StampedOperation[][] = []
    for (let hasMore = true; hasMore; ) {
      const response = await source.getOperationsAfter(
        {
          plugins: ['tag', 'label'],
          summary: await target.getSummary(['tag', 'label']),
        },
        loadedPlugins
      )
      expect(response.operations.length).toBeLessThanOrEqual(2)
      await target.recordReceived(response.operations, loadedPlugins)
      pages.push(response.operations)
      hasMore = response.hasMore
      expect(pages.length).toBeLessThan(10)
    }

    expect(pages.length).toBe(3)
    // 全体として lamport → id の順に、すべての operation を受け取る
    expect(pages.flat()).toHaveLength(6)
    expect(pages.flat()).toEqual(pages.flat().sort(compareOperations))
    expect(await target.getSummary(['tag', 'label'])).toEqual(
      await source.getSummary(['tag', 'label'])
    )
  })
})
