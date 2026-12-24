import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { createSqlConnection } from '@my/util/sql-store/interface.ts'
import { openSqliteWasmInThisThread } from '@my/util/sql-store/sqlite-wasm.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { coreFormatVersion } from '@nomie/client-core/core-format.ts'
import {
  ResultUnknownError,
  WorkspaceClosedError,
  WorkspaceExistsError,
} from '@nomie/client-core/errors.ts'
import { readWorkspaceId } from '@nomie/client-core/internal-tables.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import type {
  ConnectedTerminal,
  Selected,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import type {
  ConnectionSettings,
  ConnectionState,
} from '@nomie/client-core/terminal-channel/type.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../helper/c2c.ts'
import {
  actorPluginDef,
  clashPluginDef,
  itemPluginDef,
  itemV2PluginDef,
  labelPluginDef,
} from '../helper/plugin.ts'
import {
  openMemoryConnection,
  openStatementGatedConnection,
} from '../helper/sql-store.ts'
import {
  createMemoryStorage,
  firstCreatedFolder,
  listHandles,
  setupFileTerminal,
  setupTerminal,
  createWorkspaceOnServerDirect,
  defaultReconnectOptions,
  reconnectIntervalMs,
  startDroppingServer,
  startSilentServer,
  startTcpRelay,
  startUnansweringServer,
  unreachableSettings,
  type ReconnectOptions,
} from '../helper/terminal.ts'

const openable = [
  ...Object.values(builtinPluginDefs),
  labelPluginDef,
  itemPluginDef,
  clashPluginDef,
  actorPluginDef,
]

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48702)
})
afterAll(() => server.close())

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup(
  options: Parameters<typeof setupTerminal>[0] = { plugins: openable }
) {
  const setup = await setupTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** ファイルの保存先で用意する (テストの後に、本体を閉じてからディレクトリを消す) */
async function setupWithFile(
  options: Parameters<typeof setupFileTerminal>[0] = { plugins: openable }
) {
  const setup = await setupFileTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** 中継サーバ上の新しいワークスペースの接続の設定 (まだ作っていない) */
function newSettings(
  overrides: { serverPass?: string; workspacePass?: string } = {}
): ConnectionSettings {
  return {
    server: { url: server.url, pass: overrides.serverPass ?? server.pass },
    workspace: {
      name: crypto.randomUUID(),
      pass: overrides.workspacePass ?? 'pass',
    },
  }
}

/** サーバにワークスペースを作り、その設定を返す */
async function createdSettings(terminal: ConnectedTerminal) {
  const settings = newSettings()
  await terminal.createWorkspaceOnServer(settings)
  return settings
}

/** ハンドルの接続の状態の変化を記録する */
function recordConnection(handle: WorkspaceHandle) {
  const states: ConnectionState[] = [handle.getConnection()]
  handle.addEventListener('connectionChanged', ({ detail }) => {
    states.push(detail.state)
  })
  return states
}

/** 接続の状態が条件に合うまで待つ */
async function waitForConnection(
  handle: WorkspaceHandle,
  expected: ConnectionState
) {
  await vi.waitFor(() => expect(handle.getConnection()).toEqual(expected), {
    timeout: 10_000,
  })
}

/** 短い間隔で接続し直す設定 (間隔のあとの状態を、テストの時間の中で確かめるため) */
const fastReconnect: ReconnectOptions = {
  initialIntervalMs: 50,
  maxIntervalMs: 200,
  attemptTimeoutMs: 5000,
}

/** 接続し直すまでが長い設定 (失敗のあとの状態を、次の試行に変えられずに確かめるため) */
const slowRetry: ReconnectOptions = {
  initialIntervalMs: 60_000,
  maxIntervalMs: 60_000,
  attemptTimeoutMs: 5000,
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 外から解決する Promise と、待ち始めたことの知らせ */
function createGate() {
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  return {
    async wait() {
      reached.resolve()
      await gate.promise
    },
    reached: reached.promise,
    release: () => gate.resolve(),
  }
}

/**
 * 保存先 (メモリ DB)。接続の close は、gate を release するまで終わらない (release の後は待たない)。
 * 本体の側の後始末が、close を待ってから進むことを確かめるために使う
 */
function gatedCloseStorage() {
  const gate = createGate()
  let closes = 0
  return {
    gate,
    /** 接続の close が呼ばれた回数 */
    closes: () => closes,
    storage: createMemoryStorage({
      async connectWorkspace() {
        const connection = openMemoryConnection()
        const close = connection.close
        connection.close = async () => {
          closes++
          await gate.wait()
          await close()
        }
        return connection
      },
    }),
  }
}

/**
 * 同じ通り道で後から送った要求の応答を待つ。本体は応答を送った順に届けるので、これが resolve した時点で、
 * 先に送った要求の応答が送られていれば、その決着は受け取り済み
 */
async function flushResponses(terminal: ConnectedTerminal) {
  await terminal.remove('not-opened')
}

/** 識別子の表に書く文 (`saveWorkspaceId`) か */
function isWorkspaceIdWrite(sql: string) {
  return /^\s*INSERT\b/i.test(sql) && sql.includes('"workspace_identity"')
}

/** 識別子の表に書く文を、release まで待たせる (ワークスペース DB の文の直前に呼ぶ) */
function gateWorkspaceIdWrite() {
  const gate = createGate()
  return {
    gate,
    async beforeStatement(sql: string) {
      if (isWorkspaceIdWrite(sql)) {
        await gate.wait()
      }
    },
  }
}

/** ワークスペース DB のファイルの識別子 (本体の端末の層を閉じてから読む) */
async function storedWorkspaceId(
  setup: Awaited<ReturnType<typeof setupWithFile>>,
  actorId: string
) {
  const store = await setup.storage.openDbFile({ workspaceOf: actorId })
  try {
    return await readWorkspaceId(store)
  } finally {
    await store.close()
  }
}

/** 受け取り手に渡された値と例外を記録する */
function recordReceivers<T>() {
  const received: ({ value: T } | { error: unknown })[] = []
  return {
    received,
    next: (value: T) => received.push({ value }),
    error: (error: unknown) => received.push({ error }),
  }
}

describe('ワークスペースを開く', () => {
  test('接続を受け付けないサーバでも、接続を待たずに開き、operator の結果を core で読める', async () => {
    const { terminal } = await setup()

    const { plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await plugins.tag.operator.saveTag('todo', 'red')

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
    })
  })

  test('読み込みに失敗したら、サーバに接続せず、DB を閉じ終えてから、その失敗で reject する。同じ設定の 2 回目の open は resolve する', async () => {
    const { storage, gate, closes } = gatedCloseStorage()
    const { terminal } = await setup({ plugins: openable, storage })
    disposes.push(gate.release)
    const workspace = createWorkspace(server)
    // 同じワークスペースに接続して、ally の追加を見る
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    let addedAllies = 0
    probe.c2c.addEventListener('updateAllies', ({ detail }) => {
      addedAllies += detail.filter(({ type }) => type === 'added').length
    })
    const probeSettings = workspace.settings

    const opening = terminal.open(probeSettings, {
      tag: tagPluginDef,
      clash: clashPluginDef,
    })
    const settled = vi.fn()
    opening.then(settled, settled)
    await gate.reached
    await flushResponses(terminal)
    expect(settled).not.toHaveBeenCalled()
    gate.release()

    await expect(opening).rejects.toThrow('is already owned by')
    expect(closes()).toBe(1)
    const { handle } = await terminal.open(probeSettings, { tag: tagPluginDef })
    await waitForConnection(handle, { status: 'connected' })

    await vi.waitFor(() => expect(addedAllies).toBe(1))
    expect(listHandles(terminal)).toEqual([handle])
  })
})

describe('ワークスペースを開く (actorId)', () => {
  test('用意し直した後も、operation を同じ actorId で記録する', async () => {
    const setup = await setupWithFile()
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { actor: actorPluginDef }
    )
    await plugins.actor.operator.record('before')

    const restarted = await setup.restart()
    const reopened = restarted.get(handle.id)!.select({
      actor: actorPluginDef,
    })!.plugins
    await reopened.actor.operator.record('after')

    const before = await reopened.actor.core.getActor('before')
    expect(before).toEqual(expect.any(String))
    expect(await reopened.actor.core.getActor('after')).toBe(before)
  })

  test('外して同じ設定で開き直すと、operation を新しい actorId で記録し、その operation も同じワークスペースの別の端末に届く', async () => {
    const a = await setup()
    const b = await setup()
    const settings = await createdSettings(a.terminal)
    const first = await a.terminal.open(settings, { actor: actorPluginDef })
    const { handle, plugins } = await b.terminal.open(settings, {
      actor: actorPluginDef,
    })
    await waitForConnection(first.handle, { status: 'connected' })
    await waitForConnection(handle, { status: 'connected' })
    await first.plugins.actor.operator.record('first')
    await vi.waitFor(
      async () =>
        expect(await plugins.actor.core.getActor('first')).not.toBeNull(),
      { timeout: 10_000 }
    )

    await a.terminal.remove(first.handle.id)
    const second = await a.terminal.open(settings, { actor: actorPluginDef })
    await second.plugins.actor.operator.record('second')

    await vi.waitFor(
      async () =>
        expect(await plugins.actor.core.getActor('second')).not.toBeNull(),
      { timeout: 10_000 }
    )
    expect(await plugins.actor.core.getActor('second')).not.toBe(
      await plugins.actor.core.getActor('first')
    )
  })
})

describe('開く関数と初期化の順の後始末', () => {
  test('DI の組み立てに失敗したら、保存先の接続を閉じ終えてから、その失敗で reject する', async () => {
    const gate = createGate()
    let closes = 0
    const failing = createSqlConnection({
      all: () => Promise.reject(new Error('the statement failed')),
      // store に登録するときの設定の文 (tsutil が全文索引のために送る) だけは通し、最初の部品の初期化で失敗させる
      run: (sql) =>
        sql === 'PRAGMA recursive_triggers = ON'
          ? Promise.resolve()
          : Promise.reject(new Error('the statement failed')),
      close: async () => {
        closes++
        await gate.wait()
      },
    })
    const { terminal } = await setup({
      plugins: openable,
      storage: createMemoryStorage({ connectWorkspace: async () => failing }),
    })
    disposes.push(gate.release)

    const opening = terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const settled = vi.fn()
    opening.then(settled, settled)
    await gate.reached
    await flushResponses(terminal)
    expect(settled).not.toHaveBeenCalled()
    gate.release()

    // DI は組み立ての失敗を、失敗した部品の名前で包む
    await expect(opening).rejects.toThrow('injection error: operationLog')
    expect(closes).toBe(1)
    expect(terminal.list()).toEqual([])
  })
})

describe('ハンドル', () => {
  test('識別子で引いたハンドルは open が返したものと同じで、select の公開面で open の公開面の結果を読める', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await plugins.tag.operator.saveTag('todo', 'red')

    const got = terminal.get(handle.id)
    const selected = got?.select({ tag: tagPluginDef })

    expect(got).toBe(handle)
    expect(await selected?.plugins.tag.core.getTagByName('todo')).toMatchObject(
      { name: 'todo' }
    )
  })
})

describe('開いた定義の公開面', () => {
  test('operator の結果を core で読む', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    await plugins.tag.operator.saveTag('todo', 'red')

    const tag = await plugins.tag.core.getTagByName('todo')
    expect(tag).toMatchObject({ name: 'todo', color: 'red' })
    assertIsNotAny(plugins.tag.core.getTagByName).is<
      (name: string) => Promise<{ name: string; color: string } | null>
    >()
  })

  test('組に無いキーと table は型エラーになる', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    expect(
      // @ts-expect-error -- 組に無いキー
      plugins.message
    ).toBeUndefined()
    expect(
      // @ts-expect-error -- 公開面に table は無い
      plugins.tag.table
    ).toBeUndefined()
  })
})

describe('開いた定義の watch', () => {
  test('watch が返す関数で止めると、その後の変化で読む関数を実行し直さない', async () => {
    const { terminal } = await setup()
    const { plugins, watch } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const receivers = recordReceivers<unknown>()
    const stop = watch((p) => p.tag.core.getTagByName('todo'), receivers)
    await vi.waitFor(() => expect(receivers.received).toHaveLength(1))

    stop()
    await plugins.tag.operator.saveTag('todo', 'red')
    // 止めていなければ、ここまでに実行し直しの core の呼び出しが届いている
    await plugins.tag.core.getTagByName('todo')

    expect(receivers.received).toEqual([{ value: null }])
  })

  test('同じワークスペースを開いた別の端末の層の operator で、取り直す', async () => {
    const a = await setup()
    const b = await setup()
    const settings = await createdSettings(a.terminal)
    const opened = await a.terminal.open(settings, { tag: tagPluginDef })
    const { handle, watch } = await b.terminal.open(settings, {
      tag: tagPluginDef,
    })
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(handle, { status: 'connected' })
    const receivers = recordReceivers<{ name: string } | null>()
    watch((p) => p.tag.core.getTagByName('todo'), receivers)
    await vi.waitFor(() => expect(receivers.received).toHaveLength(1))

    await opened.plugins.tag.operator.saveTag('todo', 'red')

    await vi.waitFor(
      () =>
        expect(receivers.received).toEqual([
          { value: null },
          { value: expect.objectContaining({ name: 'todo' }) },
        ]),
      { timeout: 10_000 }
    )
  })

  test('実行中の変化があると、その実行の結果を渡さずに実行し直し、変化を含む結果を渡す', async () => {
    const { terminal } = await setup()
    const { plugins, watch } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const gate = createGate()
    let runs = 0
    const receivers = recordReceivers<string[]>()
    watch(async (p) => {
      runs++
      const tag = await p.tag.core.getTagByName('todo')
      if (runs === 1) {
        await gate.wait()
      }
      return tag ? [tag.name] : []
    }, receivers)
    await gate.reached

    await plugins.tag.operator.saveTag('todo', 'red')
    gate.release()

    await vi.waitFor(() => expect(receivers.received).toHaveLength(1))
    expect(receivers.received).toEqual([{ value: ['todo'] }])
    expect(runs).toBe(2)
  })
})

describe('定義から公開面を引く', () => {
  test('依存先として読み込んだ定義で select すると公開面を返し、依存元の operator で作った値を読める', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      label: labelPluginDef,
    })
    await plugins.label.operator.saveLabel('todo')

    const selected = handle.select({ tag: tagPluginDef })

    assertIsNotAny(selected).is<Selected<{ tag: typeof tagPluginDef }> | null>()
    expect(await selected?.plugins.tag.core.getTagByName('todo')).toMatchObject(
      { name: 'todo' }
    )
  })

  test('読み込んでいない定義を含む組は無いことを返し、プラグインを読み込まない', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    expect(
      handle.select({ tag: tagPluginDef, message: messagePluginDef })
    ).toBeNull()
    expect(handle.select({ message: messagePluginDef })).toBeNull()
  })

  test('同じ名前で形式の違う定義は、無いことを返す', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      item: itemPluginDef,
    })

    expect(handle.select({ item: itemV2PluginDef })).toBeNull()
  })
})

describe('ハンドルのログイン', () => {
  test('user の定義を渡さずに開いても、ログインでき、user の定義で select した公開面で読める', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const users: (string | null)[] = []
    handle.addEventListener('userChanged', ({ detail }) => {
      users.push(detail.user)
    })

    await handle.login('alice', 'Alice')

    expect(handle.getUser()).toBe('alice')
    expect(users).toEqual(['alice'])
    const { plugins } = handle.select({ user: userPluginDef })!
    expect(await plugins.user.core.getUser('alice')).toMatchObject({
      displayName: 'Alice',
    })
  })

  test('ログアウトすると null になり、前の値が alice の変化の event が出る', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await handle.login('alice', 'Alice')
    const changes: { user: string | null; previous: string | null }[] = []
    handle.addEventListener('userChanged', ({ detail }) => {
      changes.push(detail)
    })

    await handle.logout()

    expect(handle.getUser()).toBeNull()
    expect(changes).toEqual([{ user: null, previous: 'alice' }])
  })

  test('規則に合わない handle のログインは reject し、ログイン中のユーザは変わらない', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    await expect(handle.login('Alice', 'Alice')).rejects.toThrow()

    expect(handle.getUser()).toBeNull()
  })
})

describe('ハンドルのログイン (用意し直す)', () => {
  test('用意し直しても、ログインしたワークスペースのユーザは alice で、もう一方は null', async () => {
    const setup = await setupWithFile()
    const first = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const second = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await first.handle.login('alice', 'Alice')

    const restarted = await setup.restart()

    expect(restarted.get(first.handle.id)!.getUser()).toBe('alice')
    expect(restarted.get(second.handle.id)!.getUser()).toBeNull()
  })

  test('用意し直したハンドルでログインすると、もう一度用意し直してもログイン中のユーザが残る', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const restarted = await setup.restart()

    await restarted.get(handle.id)!.login('alice', 'Alice')
    const again = await setup.restart()

    expect(again.get(handle.id)!.getUser()).toBe('alice')
  })

  test('ログインしてからログアウトすると、用意し直したハンドルのログイン中のユーザは null', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await handle.login('alice', 'Alice')
    await handle.logout()

    const restarted = await setup.restart()

    expect(restarted.get(handle.id)!.getUser()).toBeNull()
  })
})

describe('接続の状態', () => {
  /** 間隔を過ぎても状態が変わらないことを確かめるために待つ時間 (`fastReconnect` の最大の間隔より長い) */
  const pastIntervalMs = 400

  test('サーバに作ったワークスペースの正しい設定で開くと、接続中から接続済みになり、変化の event が出る', async () => {
    const { terminal } = await setup()
    const settings = await createdSettings(terminal)

    const { handle } = await terminal.open(settings, { tag: tagPluginDef })
    const states = recordConnection(handle)
    await waitForConnection(handle, { status: 'connected' })

    expect(states).toEqual([{ status: 'connecting' }, { status: 'connected' }])
  })

  test('接続を受け付けないサーバは、サーバへの接続の失敗 (接続し直す予定あり) になり、間隔のあとに接続中に戻る', async () => {
    const { terminal } = await setup({
      plugins: openable,
      reconnect: fastReconnect,
    })

    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)

    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(3), {
      timeout: 10_000,
    })
    expect(states.slice(0, 3)).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'connect', retrying: true },
      { status: 'connecting' },
    ])
  })

  test('サーバのパスワードが違うと、サーバのログインの失敗 (接続し直す予定なし) になり、間隔を過ぎても接続中に戻らない', async () => {
    const { terminal } = await setup({
      plugins: openable,
      reconnect: fastReconnect,
    })

    const { handle } = await terminal.open(
      newSettings({ serverPass: 'wrong' }),
      { tag: tagPluginDef }
    )
    const states = recordConnection(handle)
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'serverLogin',
      retrying: false,
    })
    await sleep(pastIntervalMs)

    expect(states).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'serverLogin', retrying: false },
    ])
  })

  test('ワークスペースのパスワードが違うと、ワークスペースのログインの失敗 (接続し直す予定なし) になって接続中に戻らず、その後も operator の結果を core で読める', async () => {
    const { terminal } = await setup({
      plugins: openable,
      reconnect: fastReconnect,
    })
    const settings = await createdSettings(terminal)

    const { handle, plugins } = await terminal.open(
      {
        ...settings,
        workspace: { ...settings.workspace, pass: 'wrong' },
      },
      { tag: tagPluginDef }
    )
    const states = recordConnection(handle)
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceLogin',
      retrying: false,
    })
    await plugins.tag.operator.saveTag('todo', 'red')
    await sleep(pastIntervalMs)

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
    })
    expect(states).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'workspaceLogin', retrying: false },
    ])
  })

  test('サーバに無いワークスペースは、ワークスペースのログインの失敗になり、サーバに作られない', async () => {
    const { terminal } = await setup()
    const settings = newSettings()

    const { handle } = await terminal.open(settings, { tag: tagPluginDef })
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceLogin',
      retrying: false,
    })

    // 作られていなければ、同じ名前で作れる
    await expect(
      terminal.createWorkspaceOnServer(settings)
    ).resolves.toBeUndefined()
  })

  test('サーバのログインに応答する前にサーバが接続を切ると、サーバのログインの失敗 (接続し直す予定あり) になり、間隔のあとに接続中に戻る', async () => {
    const dropping = await startDroppingServer()
    disposes.push(dropping.close)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: fastReconnect,
    })

    const { handle } = await terminal.open(dropping.settings(), {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)

    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(3), {
      timeout: 10_000,
    })
    expect(states.slice(0, 3)).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'serverLogin', retrying: true },
      { status: 'connecting' },
    ])
  })

  test('接続済みの端末とサーバの間の接続が切れると、切断から接続中を経て接続済みに戻り、そのあと別の端末の operation が届く', async () => {
    const a = await setup({ plugins: openable, reconnect: fastReconnect })
    const b = await setup()
    const settings = await createdSettings(a.terminal)
    const relay = await startTcpRelay(settings.server.url)
    disposes.push(relay.close)
    const opened = await a.terminal.open(
      { ...settings, server: { ...settings.server, url: relay.url } },
      { tag: tagPluginDef }
    )
    const other = await b.terminal.open(settings, { tag: tagPluginDef })
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(other.handle, { status: 'connected' })
    const states = recordConnection(opened.handle)

    relay.cut()
    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(4), {
      timeout: 10_000,
    })
    await other.plugins.tag.operator.saveTag('todo', 'red')

    expect(states).toEqual([
      { status: 'connected' },
      { status: 'disconnected' },
      { status: 'connecting' },
      { status: 'connected' },
    ])
    await vi.waitFor(
      async () =>
        expect(
          await opened.plugins.tag.core.getTagByName('todo')
        ).toMatchObject({ name: 'todo' }),
      { timeout: 10_000 }
    )
  })

  test('接続済みのまま応答しなくなった接続は、切断から接続中を経て接続済みに戻り、そのあと別の端末の operation が届く', async () => {
    // pinipi の生存確認のタイマーを、1 分待たずに進めるため。通信は本物のまま動く
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    disposes.push(() => {
      vi.useRealTimers()
    })
    const a = await setup({ plugins: openable, reconnect: fastReconnect })
    const b = await setup()
    const settings = await createdSettings(a.terminal)
    const relay = await startTcpRelay(settings.server.url)
    disposes.push(relay.close)
    const opened = await a.terminal.open(
      { ...settings, server: { ...settings.server, url: relay.url } },
      { tag: tagPluginDef }
    )
    const other = await b.terminal.open(settings, { tag: tagPluginDef })
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(other.handle, { status: 'connected' })
    const states = recordConnection(opened.handle)

    relay.stall()
    // 確かめと確かめの間 (本物の時計で 50 ms) に、応答する側の接続の応答は届く
    await vi.waitFor(() => {
      vi.advanceTimersByTime(5000)
      expect(states).toContainEqual({ status: 'disconnected' })
    })
    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(4), {
      timeout: 10_000,
    })
    await other.plugins.tag.operator.saveTag('todo', 'red')

    expect(states).toEqual([
      { status: 'connected' },
      { status: 'disconnected' },
      { status: 'connecting' },
      { status: 'connected' },
    ])
    await vi.waitFor(
      async () =>
        expect(
          await opened.plugins.tag.core.getTagByName('todo')
        ).toMatchObject({ name: 'todo' }),
      { timeout: 10_000 }
    )
  })

  test('握手に答えないサーバは、試行の上限のあとにサーバへの接続の失敗 (接続し直す予定あり) になり、次の試行で新しい TCP の接続を開く', async () => {
    const unanswering = await startUnansweringServer()
    disposes.push(unanswering.close)
    // 鍵の導出 (この環境で 0.2 秒ほど) より十分長い上限にして、上限の時点で TCP の接続を開いているようにする。
    // 打ち切った接続のサーバの側の TCP が閉じることは確かめない (Node の WebSocket は、開く途中の close() で TCP を閉じない。
    // ブラウザは閉じる。pinipi のテストが、開く途中の物理接続に close() を呼ぶことを確かめている)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: {
        initialIntervalMs: 100,
        maxIntervalMs: 100,
        attemptTimeoutMs: 2000,
      },
    })

    const { handle } = await terminal.open(unanswering.settings(), {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)
    await vi.waitFor(() => expect(unanswering.accepted()).toBe(1), {
      timeout: 5000,
    })
    expect(handle.getConnection()).toEqual({ status: 'connecting' })

    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(3), {
      timeout: 10_000,
    })
    expect(states.slice(0, 3)).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'connect', retrying: true },
      { status: 'connecting' },
    ])
    await vi.waitFor(() => expect(unanswering.accepted()).toBe(2), {
      timeout: 5000,
    })
  })

  test('サーバのログインに答えないサーバは、試行の上限のあとにサーバのログインの失敗 (接続し直す予定あり) になり、サーバの側の接続が閉じる', async () => {
    const silent = await startSilentServer()
    disposes.push(silent.close)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: { ...slowRetry, attemptTimeoutMs: 2000 },
    })

    const { handle } = await terminal.open(silent.settings(), {
      tag: tagPluginDef,
    })
    await vi.waitFor(() => expect(silent.received()).toBe(1), {
      timeout: 5000,
    })
    expect(handle.getConnection()).toEqual({ status: 'connecting' })

    await waitForConnection(handle, {
      status: 'failed',
      stage: 'serverLogin',
      retrying: true,
    })
    await vi.waitFor(() => expect(silent.openConnections()).toBe(0))
  })

  test('試行の途中で閉じると、本体のハンドルの接続の状態は閉じたのままで、打ち切った試行の失敗を書かず、警告も出さない', async () => {
    const silent = await startSilentServer()
    disposes.push(silent.close)
    const prepared = await setup({ plugins: openable, reconnect: slowRetry })
    const { handle } = await prepared.terminal.open(silent.settings(), {
      tag: tagPluginDef,
    })
    await vi.waitFor(() => expect(silent.received()).toBe(1), {
      timeout: 5000,
    })
    // 画面の側は、外した項目の知らせを受けないので、本体のハンドルで確かめる
    const hostHandle = prepared.host().get(handle.id)!
    const warn = vi.spyOn(console, 'warn')
    disposes.push(() => warn.mockRestore())

    await prepared.terminal.remove(handle.id)
    await vi.waitFor(() => expect(silent.openConnections()).toBe(0))
    await sleep(100)

    expect(hostHandle.getConnection()).toEqual({ status: 'closed' })
    expect(warn).not.toHaveBeenCalled()
  })

  test('ワークスペースのログインを拒否されて失敗したら、その接続を終える', async () => {
    // サーバのログインの拒否はサーバがセッションを終えるが、ワークスペースのログインの拒否では終えないので、端末の側が終える
    const relay = await startTcpRelay(server.url)
    disposes.push(relay.close)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: fastReconnect,
    })
    const settings = await createdSettings(terminal)

    const { handle } = await terminal.open(
      {
        server: { ...settings.server, url: relay.url },
        workspace: { ...settings.workspace, pass: 'wrong' },
      },
      { tag: tagPluginDef }
    )
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceLogin',
      retrying: false,
    })

    await vi.waitFor(() => expect(relay.openConnections()).toBe(0))
  })

  test('接続済みのあとは、試行の上限を過ぎても接続を打ち切らない', async () => {
    const { terminal } = await setup({
      plugins: openable,
      reconnect: { ...slowRetry, attemptTimeoutMs: 1500 },
    })
    const settings = await createdSettings(terminal)

    const { handle } = await terminal.open(settings, { tag: tagPluginDef })
    const states = recordConnection(handle)
    await waitForConnection(handle, { status: 'connected' })
    await sleep(2000)

    expect(states).toEqual([{ status: 'connecting' }, { status: 'connected' }])
  })

  test('識別子の保存の途中で接続が終わると、接続済みにならずにワークスペースのログインの失敗 (接続し直す予定あり) になる', async () => {
    const { gate, beforeStatement } = gateWorkspaceIdWrite()
    const prepared = await setupWithFile({
      plugins: openable,
      reconnect: slowRetry,
      beforeWorkspaceStatement: (_, sql) => beforeStatement(sql),
    })
    const settings = await createdSettings(prepared.terminal)
    const relay = await startTcpRelay(settings.server.url)
    disposes.push(relay.close)
    const { handle } = await prepared.terminal.open(
      { ...settings, server: { ...settings.server, url: relay.url } },
      { tag: tagPluginDef }
    )
    const states = recordConnection(handle)
    await gate.reached

    relay.cut()
    await vi.waitFor(() => expect(relay.openConnections()).toBe(0))
    // 端末の側が接続の終わりを受け取るのを待つ
    await sleep(200)
    gate.release()
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceLogin',
      retrying: true,
    })

    expect(states.slice(0, 2)).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'workspaceLogin', retrying: true },
    ])
  })

  test('鍵の導出より短い上限では、打ち切った試行が終わってから次の試行を始め、サーバの側で同時に開いている接続は 1 本まで', async () => {
    const unanswering = await startUnansweringServer()
    disposes.push(unanswering.close)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: {
        initialIntervalMs: 20,
        maxIntervalMs: 20,
        attemptTimeoutMs: 20,
      },
    })
    let maxOpen = 0
    const sampler = setInterval(() => {
      maxOpen = Math.max(maxOpen, unanswering.openConnections())
    }, 5)
    disposes.push(() => clearInterval(sampler))

    const { handle } = await terminal.open(unanswering.settings(), {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)
    await vi.waitFor(() => expect(states.length).toBeGreaterThanOrEqual(7), {
      timeout: 10_000,
    })

    expect(states.slice(0, 7)).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'connect', retrying: true },
      { status: 'connecting' },
      { status: 'failed', stage: 'connect', retrying: true },
      { status: 'connecting' },
      { status: 'failed', stage: 'connect', retrying: true },
      { status: 'connecting' },
    ])
    expect(maxOpen).toBeLessThanOrEqual(1)
  })

  test('接続し直す間隔は、失敗のたびに倍になり、接続済みになったら最初の間隔に戻る', async () => {
    const { terminal } = await setup({
      plugins: openable,
      reconnect: {
        initialIntervalMs: 100,
        maxIntervalMs: 10_000,
        attemptTimeoutMs: 5000,
      },
    })
    const settings = await createdSettings(terminal)
    const relay = await startTcpRelay(settings.server.url)
    disposes.push(relay.close)
    relay.block(true)
    const { handle } = await terminal.open(
      { ...settings, server: { ...settings.server, url: relay.url } },
      { tag: tagPluginDef }
    )
    const events: { status: string; at: number }[] = []
    handle.addEventListener('connectionChanged', ({ detail }) => {
      events.push({ status: detail.state.status, at: performance.now() })
    })
    /** n 番目の status の event から、次の connecting の event までの時間 */
    const gapAfter = (status: string, n: number) => {
      const index = events.filter((e) => e.status === status)[n]!
      const next = events.find(
        (e) => e.at > index.at && e.status === 'connecting'
      )!
      return next.at - index.at
    }
    // 失敗 → 接続中を 3 回繰り返してから、接続できるようにする
    await vi.waitFor(
      () =>
        expect(
          events.filter((e) => e.status === 'connecting').length
        ).toBeGreaterThanOrEqual(3),
      { timeout: 10_000 }
    )
    relay.block(false)
    await waitForConnection(handle, { status: 'connected' })

    const beforeCut = events.length
    relay.cut()
    await vi.waitFor(
      () =>
        expect(events.slice(beforeCut).map((e) => e.status)).toEqual([
          'disconnected',
          'connecting',
          'connected',
        ]),
      { timeout: 10_000 }
    )

    // 100 ms、200 ms、400 ms と倍になる (event が届くまでの遅れの分の幅を持たせる)
    expect(gapAfter('failed', 0)).toBeLessThan(180)
    expect(gapAfter('failed', 2)).toBeGreaterThanOrEqual(380)
    // 切断のあとは 100 ms に戻る
    expect(gapAfter('disconnected', 0)).toBeLessThan(180)
  })

  test('接続し直す間隔は、1 秒から再試行のたびに倍になり、30 秒より長くならない', () => {
    expect(
      [1, 2, 3, 4, 5, 6, 7].map((n) =>
        reconnectIntervalMs(n, defaultReconnectOptions)
      )
    ).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000])
  })

  test('再試行を待つ間に閉じると、閉じたのままで、間隔を過ぎても接続を試みない', async () => {
    const dropping = await startDroppingServer()
    disposes.push(dropping.close)
    const { terminal } = await setup({
      plugins: openable,
      reconnect: { ...fastReconnect, initialIntervalMs: 300 },
    })
    const { handle } = await terminal.open(dropping.settings(), {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'serverLogin',
      retrying: true,
    })

    await terminal.remove(handle.id)
    await sleep(600)

    expect(dropping.accepted()).toBe(1)
    expect(states).toEqual([
      { status: 'connecting' },
      { status: 'failed', stage: 'serverLogin', retrying: true },
      { status: 'closed' },
    ])
  })
})

describe('接続の状態 (ワークスペースの識別子)', () => {
  /** c2c の helper でサーバにワークスペースを作り、そのワークスペースにログインした probe と設定を返す */
  async function createdByProbe() {
    const workspace = createWorkspace(server)
    const probe = await workspace.joinProbe({})
    return { settings: workspace.settings, probe }
  }

  /** probe のワークスペースをサーバで削除し、同じ名前とパスワードで作り直す */
  async function recreate(
    { settings, probe }: Awaited<ReturnType<typeof createdByProbe>>,
    terminal: ConnectedTerminal
  ) {
    await probe.connection().deleteWorkspace()
    await terminal.createWorkspaceOnServer(settings)
  }

  test('新しく開いて接続済みになると受け取った識別子を保存し、開き直したハンドルはその識別子でログインして接続済みになる', async () => {
    const setup = await setupWithFile()
    const settings = await createdSettings(setup.terminal)
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    await waitForConnection(handle, { status: 'connected' })
    const actorId = firstCreatedFolder(setup.storage)
    await setup.host().close()
    const saved = await storedWorkspaceId(setup, actorId)

    const restarted = await setup.restart()

    expect(saved).toEqual(expect.any(String))
    await waitForConnection(restarted.get(handle.id)!, { status: 'connected' })
    await setup.host().close()
    expect(await storedWorkspaceId(setup, actorId)).toBe(saved)
  })

  test('サーバで作り直したワークスペースを、作り直す前に保存した識別子で開き直すと、ワークスペースの識別子の失敗になり、その後も operator の結果を core で読める', async () => {
    const file = await setupWithFile()
    const other = await setup()
    const created = await createdByProbe()
    const { handle } = await file.terminal.open(created.settings, {
      tag: tagPluginDef,
    })
    await waitForConnection(handle, { status: 'connected' })
    await file.host().close()
    await recreate(created, other.terminal)

    const restarted = await file.restart()
    const reopened = restarted.get(handle.id)!
    await waitForConnection(reopened, {
      status: 'failed',
      stage: 'workspaceId',
      retrying: false,
    })
    const { plugins } = reopened.select({ tag: tagPluginDef })!
    await plugins.tag.operator.saveTag('todo', 'red')

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
    })
  })

  test('サーバで作り直したワークスペースを、別の保存先で新しく開くと、接続済みになる', async () => {
    const { terminal } = await setup()
    const created = await createdByProbe()
    await recreate(created, terminal)

    const { handle } = await terminal.open(created.settings, {
      tag: tagPluginDef,
    })

    await waitForConnection(handle, { status: 'connected' })
  })

  test('ワークスペースのログインが成功してから識別子の保存が終わる前に閉じると、接続済みにならずに閉じたになり、開き直すと接続済みになる', async () => {
    const { gate, beforeStatement } = gateWorkspaceIdWrite()
    const setup = await setupWithFile({
      plugins: openable,
      beforeWorkspaceStatement: (_, sql) => beforeStatement(sql),
    })
    const settings = await createdSettings(setup.terminal)
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)
    await gate.reached

    const closing = setup.host().close()
    await waitForConnection(handle, { status: 'closed' })
    gate.release()
    await closing
    const restarted = await setup.restart()

    expect(states).toEqual([{ status: 'connecting' }, { status: 'closed' }])
    await waitForConnection(restarted.get(handle.id)!, { status: 'connected' })
  })
})

describe('識別子を保存するまで同期しない', () => {
  test('ワークスペースのログインが成功してから識別子の保存が終わるまで、ally にプラグインの一覧の問い合わせを送らず、届いた配布をログに書かない。保存が終わると取り寄せて consume する', async () => {
    const workspace = createWorkspace(server)
    const operation: StampedOperation = {
      id: uuidv7(),
      plugin: 'tag',
      type: 'saveTag',
      version: 1,
      user: null,
      body: { tagId: 'tag:from-a', name: 'from-a', color: 'red' },
      actor: 'A',
      seq: 1,
      lamport: 1,
    }
    const received: string[] = []
    const a = await workspace.joinProbe({
      getPluginNames() {
        received.push('getPluginNames')
        return { version: coreFormatVersion, plugins: ['tag'] }
      },
      getOperationsAfter(_, request) {
        received.push('getOperationsAfter')
        const fetched = !request.summary.some(
          ({ plugin, actor }) => plugin === 'tag' && actor === 'A'
        )
        return {
          version: coreFormatVersion,
          operations: fetched ? [operation] : [],
          hasMore: false,
        }
      },
      operate: () => null,
    })
    const { gate, beforeStatement } = gateWorkspaceIdWrite()
    const { terminal } = await setup({
      plugins: openable,
      storage: createMemoryStorage({
        connectWorkspace: async () =>
          openStatementGatedConnection(':memory:', beforeStatement),
      }),
    })
    const { handle, plugins } = await terminal.open(workspace.settings, {
      tag: tagPluginDef,
    })
    await gate.reached
    await vi.waitFor(() => expect(a.allyIds.size).toBe(1))

    const { responses } = await a.senderToSoleAlly().operate({
      version: coreFormatVersion,
      operations: [operation],
    })

    expect(Object.values(responses)).toEqual([{ succeeded: true, value: null }])
    expect(received).toEqual([])
    expect(handle.getConnection()).toEqual({ status: 'connecting' })

    gate.release()

    await waitForConnection(handle, { status: 'connected' })
    await vi.waitFor(
      async () =>
        expect(await plugins.tag.core.getTagByName('from-a')).toMatchObject({
          name: 'from-a',
        }),
      { timeout: 10_000 }
    )
    // 並べて送る要求なので、届く順は決まらない
    expect(received.toSorted()).toEqual([
      'getOperationsAfter',
      'getPluginNames',
    ])
  })
})

describe('失敗の知らせ', () => {
  test('受信した operation の consume が失敗すると、broken の event でその operation と失敗を知らせる', async () => {
    const a = await setup({ plugins: [itemV2PluginDef] })
    const b = await setup({ plugins: [itemPluginDef] })
    const settings = await createdSettings(a.terminal)
    const opened = await a.terminal.open(settings, { item: itemV2PluginDef })
    const { handle } = await b.terminal.open(settings, { item: itemPluginDef })
    const broken: { type: string; version: number; errorName: string }[] = []
    handle.addEventListener('broken', ({ detail }) => {
      broken.push({
        type: detail.operation.type,
        version: detail.operation.version,
        errorName: detail.error.name,
      })
    })
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(handle, { status: 'connected' })

    await opened.plugins.item.operator.addItem('a', false)

    await vi.waitFor(
      () =>
        expect(broken).toEqual([
          {
            type: 'addItem',
            version: 2,
            errorName: 'UnsupportedOperationError',
          },
        ]),
      { timeout: 10_000 }
    )
  })
})

/** consume の振る舞いだけが違う、同じ名前と形式の定義を作る */
function echoPluginDef(consume: () => Promise<void>) {
  return definePlugin()
    .name('echo')
    .schema(() => ({ say: { version: 1, body: {} } }))
    .consumer(() => ({ say: consume }))
    .operation(() => ({ say: () => [{}] }))
    .define()
}

describe('失敗の知らせ (Error でない値)', () => {
  test('Error でない値を投げた consume の broken の event は、失敗の名前を Error、message をその値の文字列にする', async () => {
    const sayingDef = echoPluginDef(async () => {})
    const throwingDef = echoPluginDef(async () => {
      // Error でない値を投げる
      throw 'boom' as unknown
    })
    const a = await setup({ plugins: [sayingDef] })
    const b = await setup({ plugins: [throwingDef] })
    const settings = await createdSettings(a.terminal)
    const opened = await a.terminal.open(settings, { echo: sayingDef })
    const { handle } = await b.terminal.open(settings, { echo: throwingDef })
    const broken: unknown[] = []
    handle.addEventListener('broken', ({ detail }) => {
      broken.push({ type: detail.operation.type, error: detail.error })
    })
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(handle, { status: 'connected' })

    await opened.plugins.echo.operator.say()

    await vi.waitFor(
      () =>
        expect(broken).toEqual([
          { type: 'say', error: { name: 'Error', message: 'boom' } },
        ]),
      { timeout: 10_000 }
    )
  })
})

describe('閉じている途中に開く', () => {
  test('閉じている途中に同じ設定で開くと、前のハンドルが閉じ終わってから開く (sqlite-wasm のメモリ DB)', async () => {
    const { terminal } = await setup({
      plugins: openable,
      storage: createMemoryStorage({
        connectWorkspace: () => openSqliteWasmInThisThread({ type: 'memory' }),
      }),
    })
    const settings = unreachableSettings()
    const first = await terminal.open(settings, { tag: tagPluginDef })
    const events: string[] = []

    const closing = terminal
      .remove(first.handle.id)
      .then(() => events.push('closed'))
    const reopening = terminal
      .open(settings, { tag: tagPluginDef })
      .then((opened) => {
        events.push('reopened')
        return opened
      })
    const [, second] = await Promise.all([closing, reopening])

    expect(events).toEqual(['closed', 'reopened'])
    expect(second.handle.id).not.toBe(first.handle.id)
    expect(listHandles(terminal)).toEqual([second.handle])
  })
})

describe('ハンドルを閉じる', () => {
  test('外すと、同じワークスペースに接続している端末の ally から外れ、閉じたになり、ワークスペース DB を閉じてから resolve する', async () => {
    const { terminal, storage } = await setup()
    const workspace = createWorkspace(server)
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    const { handle } = await terminal.open(workspace.settings, {
      tag: tagPluginDef,
    })
    await waitForConnection(handle, { status: 'connected' })
    await vi.waitFor(() => expect(probe.allyIds.size).toBe(1))

    await terminal.remove(handle.id)

    expect(handle.getConnection()).toEqual({ status: 'closed' })
    expect(storage.closeCounts()).toEqual([1])
    await vi.waitFor(() => expect(probe.allyIds.size).toBe(0))
  })

  test('閉じ始めた直後に同じ通り道から呼んだ logout と operator は、本体で WorkspaceClosedError になる', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    // 画面の側の写しが閉じたになる前に送る (本体は届いた順に処理する)
    const closing = terminal.remove(handle.id)
    const loggingOut = handle.logout()
    const operating = plugins.tag.operator.saveTag('todo', 'red')

    await expect(loggingOut).rejects.toBeInstanceOf(WorkspaceClosedError)
    await expect(operating).rejects.toBeInstanceOf(WorkspaceClosedError)
    await closing
  })

  test('閉じ始めてから DB を閉じ終えるまでに同じ通り道から呼んだ core・検索・operator・can・login・logout は、本体で WorkspaceClosedError になる', async () => {
    const { storage, gate } = gatedCloseStorage()
    const { terminal } = await setup({ plugins: openable, storage })
    disposes.push(gate.release)
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    // 画面の側の写しが閉じたになる前に送る (本体は DB を閉じ終えるまで、ハンドルを識別子から引ける)
    const closing = terminal.remove(handle.id)
    const calls = [
      plugins.tag.core.getTagByName('todo'),
      handle.search({ connection: 'and', children: [] }, { limit: 1 }),
      plugins.tag.operator.saveTag('todo', 'red'),
      plugins.tag.can.saveTag('todo', 'red'),
      handle.login('alice', 'Alice'),
      handle.logout(),
    ]

    for (const call of calls) {
      await expect(call).rejects.toBeInstanceOf(WorkspaceClosedError)
    }
    gate.release()
    await closing
  })

  test('読む関数の実行中に閉じると、その実行の結果も受け取り手に渡さない', async () => {
    const { terminal } = await setup()
    const { handle, watch } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const gate = createGate()
    const receivers = recordReceivers<unknown>()
    watch(async (p) => {
      const tag = await p.tag.core.getTagByName('todo')
      await gate.wait()
      return tag
    }, receivers)
    await gate.reached

    await terminal.remove(handle.id)
    gate.release()
    // 受け取り手が呼ばれうる時間をとる (読む関数の決着は、release の後のマイクロタスクで済む)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(receivers.received).toEqual([])
  })

  test('閉じた後の operator・select・login・logout・watch は WorkspaceClosedError で失敗し、watch の受け取り手は閉じた後に呼ばれない', async () => {
    const { terminal } = await setup()
    const { handle, plugins, watch } = await terminal.open(
      unreachableSettings(),
      { tag: tagPluginDef }
    )
    const receivers = recordReceivers<unknown>()
    watch((p) => p.tag.core.getTagByName('todo'), receivers)
    await vi.waitFor(() => expect(receivers.received).toHaveLength(1))

    await terminal.remove(handle.id)

    await expect(
      plugins.tag.operator.saveTag('todo', 'red')
    ).rejects.toBeInstanceOf(WorkspaceClosedError)
    expect(() => handle.select({ tag: tagPluginDef })).toThrow(
      WorkspaceClosedError
    )
    await expect(handle.login('alice', 'Alice')).rejects.toBeInstanceOf(
      WorkspaceClosedError
    )
    await expect(handle.logout()).rejects.toBeInstanceOf(WorkspaceClosedError)
    expect(() => watch(() => null, receivers)).toThrow(WorkspaceClosedError)
    expect(receivers.received).toHaveLength(1)
  })

  test('ログインの途中に本体の端末の層を閉じると、login と close は resolve し、用意し直したハンドルのログイン中のユーザは alice', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const closedOnScreen = Promise.withResolvers<void>()
    handle.addEventListener('connectionChanged', ({ detail }) => {
      if (detail.state.status === 'closed') {
        closedOnScreen.resolve()
      }
    })
    // ワークスペース DB の文を止める (login の文で止まる)
    const stopped = setup.storage.gate.stop({
      statementsOf: { workspaceOf: firstCreatedFolder(setup.storage) },
    })
    const loggingIn = handle.login('alice', 'Alice')
    await stopped.reached

    const closing = setup.host().close()
    await closedOnScreen.promise
    stopped.release()
    await Promise.all([loggingIn, closing])

    const restarted = await setup.restart()
    expect(restarted.get(handle.id)!.getUser()).toBe('alice')
  })

  test('2 回目の remove は、1 回目の remove が終わったときに resolve する', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const events: string[] = []

    await Promise.all([
      terminal.remove(handle.id).then(() => events.push('first')),
      terminal.remove(handle.id).then(() => events.push('second')),
    ])

    expect(events).toEqual(['first', 'second'])
  })

  test('開いた直後 (接続中) に閉じると、接続済みにならずに閉じたのままで、接続済みの別の端末の ally に現れない', async () => {
    const { terminal } = await setup()
    const workspace = createWorkspace(server)
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    const addedAllies: string[] = []
    probe.c2c.addEventListener('updateAllies', ({ detail }) => {
      for (const { type, allyId } of detail) {
        if (type === 'added') {
          addedAllies.push(allyId)
        }
      }
    })

    const { handle } = await terminal.open(workspace.settings, {
      tag: tagPluginDef,
    })
    const states = recordConnection(handle)
    await terminal.remove(handle.id)
    // 同じ物理接続で後から接続したハンドルが ally に現れるまで待つ (先に閉じたハンドルの接続の結果は、それより先に出る)
    const later = await setup()
    const { handle: sentinel } = await later.terminal.open(workspace.settings, {
      tag: tagPluginDef,
    })
    await waitForConnection(sentinel, { status: 'connected' })
    await vi.waitFor(() => expect(addedAllies).toHaveLength(1))

    expect(states).toEqual([{ status: 'connecting' }, { status: 'closed' }])
    expect(handle.getConnection()).toEqual({ status: 'closed' })
  })
})

describe('サーバにワークスペースを作る', () => {
  test('新しい名前で作ってから同じ設定で開くと、接続済みになる', async () => {
    const { terminal } = await setup()
    const settings = newSettings()

    await expect(
      terminal.createWorkspaceOnServer(settings)
    ).resolves.toBeUndefined()
    const { handle } = await terminal.open(settings, { tag: tagPluginDef })

    await waitForConnection(handle, { status: 'connected' })
  })

  test('既存の名前で、別のパスワードで作ると WorkspaceExistsError で reject し、最初のパスワードで開ける', async () => {
    const { terminal } = await setup()
    const settings = await createdSettings(terminal)

    await expect(
      terminal.createWorkspaceOnServer({
        ...settings,
        workspace: { ...settings.workspace, pass: 'another' },
      })
    ).rejects.toBeInstanceOf(WorkspaceExistsError)
    const { handle } = await terminal.open(settings, { tag: tagPluginDef })

    await waitForConnection(handle, { status: 'connected' })
  })

  test('サーバのパスワードが違うと reject する (既存の名前の失敗ではない)', async () => {
    const { terminal } = await setup()

    const result = terminal.createWorkspaceOnServer(
      newSettings({ serverPass: 'wrong' })
    )

    await expect(result).rejects.toThrow('failed to log in to the server')
    await expect(result).rejects.not.toBeInstanceOf(WorkspaceExistsError)
  })

  test('サーバのログインに応答する前にサーバが接続を切ると、待ち続けずに ResultUnknownError で reject する (既存の名前の失敗ではない)', async () => {
    const dropping = await startDroppingServer()
    disposes.push(dropping.close)
    const { terminal } = await setup()

    const result = terminal.createWorkspaceOnServer(dropping.settings())

    await expect(result).rejects.toBeInstanceOf(ResultUnknownError)
    await expect(result).rejects.not.toBeInstanceOf(WorkspaceExistsError)
  })

  test('握手の後に応答しないサーバでは、上限時間の後に ResultUnknownError で reject し、接続を終える', async () => {
    const silent = await startSilentServer()
    disposes.push(silent.close)

    // 鍵の導出 (この環境で 0.2 秒ほど) より十分長い上限にして、上限の時点でログインの要求を送り終えているようにする
    const started = performance.now()
    const result = createWorkspaceOnServerDirect(silent.settings(), {
      timeoutMs: 3000,
    })

    await expect(result).rejects.toBeInstanceOf(ResultUnknownError)
    expect(performance.now() - started).toBeGreaterThanOrEqual(2900)
    expect(silent.received()).toBeGreaterThanOrEqual(1)
    await vi.waitFor(() => expect(silent.openConnections()).toBe(0))
  })

  test('作り終えたら、その接続を終える', async () => {
    const relay = await startTcpRelay(server.url)
    disposes.push(relay.close)
    const settings = newSettings()

    await createWorkspaceOnServerDirect({
      ...settings,
      server: { ...settings.server, url: relay.url },
    })

    await vi.waitFor(() => expect(relay.openConnections()).toBe(0))
  })

  test('鍵の導出の途中で上限が過ぎたら、ResultUnknownError で reject し、そのあとも接続を開かない', async () => {
    const silent = await startSilentServer()
    disposes.push(silent.close)

    // 鍵の導出より短い上限にする (上限の時点では接続がまだ無い)
    const result = createWorkspaceOnServerDirect(silent.settings(), {
      timeoutMs: 1,
    })

    await expect(result).rejects.toBeInstanceOf(ResultUnknownError)
    // 導出が終わるより長く待つ
    await sleep(1000)
    expect(silent.accepted()).toBe(0)
  })

  test('握手に答えないサーバでは、上限時間の後に ResultUnknownError で reject する', async () => {
    const unanswering = await startUnansweringServer()
    disposes.push(unanswering.close)

    // サーバの側の TCP が閉じることは確かめない (Node の WebSocket は、開く途中の close() で TCP を閉じない)
    const result = createWorkspaceOnServerDirect(unanswering.settings(), {
      timeoutMs: 2000,
    })

    await expect(result).rejects.toBeInstanceOf(ResultUnknownError)
    expect(unanswering.accepted()).toBe(1)
  })
})
