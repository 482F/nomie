import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import {
  AlreadyOpenError,
  TerminalClosedError,
  WorkspaceClosedError,
} from '@nomie/client-core/errors.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import {
  connectTerminal,
  type ConnectedTerminal,
  type WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import type {
  ConnectionSettings,
  ConnectionState,
  TerminalPort,
} from '@nomie/client-core/terminal-channel/type.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../helper/c2c.ts'
import {
  serveSetup,
  setupFileTerminal,
  setupTerminal,
  startSilentServer,
  startTcpRelay,
  startUnansweringServer,
  unreachableServerUrl,
  unreachableSettings,
  type ReconnectOptions,
} from '../helper/terminal.ts'

/*
 * 保存した接続の設定を変える (spec の terminal の「保存した接続の設定を変える」と、workspace-handle の「接続の設定を替える」)
 */

/** 中継サーバ。`other` は、同じ名前のワークスペースを別に作れる別のサーバ */
let server: RelayServer
let other: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48717)
  other = await startRelayServer(48718)
})
afterAll(() => {
  server.close()
  other.close()
})

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup(options: Parameters<typeof setupTerminal>[0] = {}) {
  const setup = await setupTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** ファイルの保存先で用意する (テストの後に、本体を閉じてからディレクトリを消す) */
async function setupWithFile(
  options: Parameters<typeof setupFileTerminal>[0] = {}
) {
  const setup = await setupFileTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** 接続し直すまでが長い設定 (次の試行を待つ間と、待たずに接続し直すことを確かめるため) */
const slowRetry: ReconnectOptions = {
  initialIntervalMs: 60_000,
  maxIntervalMs: 60_000,
  attemptTimeoutMs: 5000,
}

const tagDefs = { tag: tagPluginDef }

/** パスワードを変えない変更 */
function toUrl(serverUrl: string) {
  return { serverUrl, serverPass: null, workspacePass: null }
}

function settingsAt(
  relay: { url: string; pass: string },
  name: string = crypto.randomUUID()
): ConnectionSettings {
  return {
    server: { url: relay.url, pass: relay.pass },
    workspace: { name, pass: 'pass' },
  }
}

/** ハンドルの接続の状態の変化を記録する */
function recordConnection(handle: WorkspaceHandle) {
  const states: ConnectionState[] = []
  handle.addEventListener('connectionChanged', ({ detail }) => {
    states.push(detail.state)
  })
  return states
}

async function waitForConnection(
  handle: WorkspaceHandle,
  expected: ConnectionState
) {
  await vi.waitFor(() => expect(handle.getConnection()).toEqual(expected), {
    timeout: 10_000,
  })
}

/** ハンドルの tag の公開面 */
function tagOf(handle: WorkspaceHandle) {
  return handle.select(tagDefs)!.plugins.tag
}

/** その名前のタグが core で読めるまで待つ */
async function waitForTag(handle: WorkspaceHandle, name: string) {
  await vi.waitFor(
    async () =>
      expect(await tagOf(handle).core.getTagByName(name)).toMatchObject({
        name,
      }),
    { timeout: 10_000 }
  )
}

function serverUrls(terminal: ConnectedTerminal) {
  return terminal.list().map(({ serverUrl }) => serverUrl)
}

/** operationLog の列を塞ぐ core を持つテスト用のプラグイン */
function createBlockingPluginDef() {
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  const pluginDef = definePlugin()
    .name('blocking')
    .schema(() => ({ noop: { version: 1, body: {} } }))
    .consumer(() => ({ async noop() {} }))
    .operation(() => ({ noop: () => [{}] }))
    .core(() => ({
      async block() {
        reached.resolve()
        await gate.promise
        return null
      },
    }))
    .define()
  return {
    pluginDef,
    reached: reached.promise,
    release: () => gate.resolve(),
  }
}

describe('保存した接続の設定を変える', () => {
  test('中継サーバを DB のファイルごと別の URL に移し、2 台の URL を変えると、止めている間の operation も届き、同じハンドルと watch が続く', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nomie-relay-'))
    disposes.push(() => rm(dir, { recursive: true, force: true }))
    const before = await startRelayServer(48719, join(dir, 'before.sqlite'))
    disposes.push(before.close)
    const a = await setupWithFile()
    const b = await setupWithFile()
    const settings = settingsAt(before)
    await a.terminal.createWorkspaceOnServer(settings)
    const opened = await a.terminal.open(settings, tagDefs)
    const { handle: handleB } = await b.terminal.open(settings, tagDefs)
    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(handleB, { status: 'connected' })
    const seen: unknown[] = []
    opened.watch(async (p) => await p.tag.core.getTagByName('from-b'), {
      next: (tag) => seen.push(tag),
      error: (error) => seen.push(error),
    })

    before.close()
    await tagOf(opened.handle).operator.saveTag('while-stopped', 'red')
    await copyFile(join(dir, 'before.sqlite'), join(dir, 'after.sqlite'))
    const after = await startRelayServer(48720, join(dir, 'after.sqlite'))
    disposes.push(after.close)
    await a.terminal.changeConnection(opened.handle.id, toUrl(after.url))
    await b.terminal.changeConnection(handleB.id, toUrl(after.url))

    await waitForConnection(opened.handle, { status: 'connected' })
    await waitForConnection(handleB, { status: 'connected' })
    await waitForTag(handleB, 'while-stopped')
    expect(a.terminal.get(opened.handle.id)).toBe(opened.handle)
    expect(serverUrls(a.terminal)).toEqual([after.url])
    await tagOf(handleB).operator.saveTag('from-b', 'red')
    await vi.waitFor(
      () => expect(seen.at(-1)).toMatchObject({ name: 'from-b' }),
      { timeout: 10_000 }
    )
  })

  test('URL と 2 つのパスワードを変えて用意し直すと、同じ識別子で、新しい設定でつながる', async () => {
    const { terminal, restart } = await setupWithFile({ reconnect: slowRetry })
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(
      {
        server: { url: unreachableServerUrl, pass: 'wrong' },
        workspace: { ...settings.workspace, pass: 'wrong' },
      },
      tagDefs
    )

    await terminal.changeConnection(handle.id, {
      serverUrl: server.url,
      serverPass: server.pass,
      workspacePass: 'pass',
    })
    await waitForConnection(handle, { status: 'connected' })
    const restarted = await restart()

    expect(serverUrls(restarted)).toEqual([server.url])
    await waitForConnection(restarted.get(handle.id)!, { status: 'connected' })
  })

  test('resolve した時点で、一覧のサーバの URL は新しく、接続の状態は前のものでない。変えたの event は 1 回で、その時点の一覧も新しい', async () => {
    const { terminal } = await setup()
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(settings, tagDefs)
    await waitForConnection(handle, { status: 'connected' })
    const events: unknown[] = []
    terminal.addEventListener('changed', ({ detail }) => {
      events.push({ ...detail, serverUrls: serverUrls(terminal) })
    })

    await terminal.changeConnection(handle.id, toUrl(unreachableServerUrl))

    expect(handle.getConnection()).not.toEqual({ status: 'connected' })
    expect(events).toEqual([
      { id: handle.id, type: 'updated', serverUrls: [unreachableServerUrl] },
    ])
  })

  test('端末固有の DB に書けなければ reject し、一覧のサーバの URL と接続の状態は変わらない', async () => {
    const { terminal, storage } = await setupWithFile()
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(settings, tagDefs)
    await waitForConnection(handle, { status: 'connected' })
    const states = recordConnection(handle)
    // 本体が開いている端末固有の DB のファイルを別の接続で開き、登録の表を消す (書く文が失敗する)
    const store = await storage.openDbFile({ localOf: handle.id })
    await store.sql`DROP TABLE registration`.execute()
    await store.close()

    await expect(
      terminal.changeConnection(handle.id, toUrl(unreachableServerUrl))
    ).rejects.toThrowError('no such table')

    expect(serverUrls(terminal)).toEqual([server.url])
    expect(states).toEqual([])
    // 失敗した変更の URL は空いている (取っておいたキーを放している。新しい登録は別のフォルダの端末固有の DB に書く)
    await terminal.open(
      {
        ...settings,
        server: { ...settings.server, url: unreachableServerUrl },
      },
      tagDefs
    )
    expect(serverUrls(terminal)).toEqual([server.url, unreachableServerUrl])
  })

  test('ほかの項目と同じになる URL は AlreadyOpenError で断り、変えた後の前の URL には開ける', async () => {
    const { terminal } = await setup()
    const first = unreachableSettings('ws')
    const second = {
      ...first,
      server: { ...first.server, url: 'ws://localhost:2' },
    }
    await terminal.open(first, tagDefs)
    const { handle } = await terminal.open(second, tagDefs)

    await expect(
      terminal.changeConnection(handle.id, toUrl(first.server.url))
    ).rejects.toBeInstanceOf(AlreadyOpenError)
    expect(serverUrls(terminal)).toEqual([
      unreachableServerUrl,
      'ws://localhost:2',
    ])

    await terminal.changeConnection(handle.id, toUrl('ws://localhost:3'))
    await terminal.open(second, tagDefs)
    expect(serverUrls(terminal)).toEqual([
      unreachableServerUrl,
      'ws://localhost:3',
      'ws://localhost:2',
    ])
  })

  test('変えている途中の新しい URL と同じ名前で開くと AlreadyOpenError で reject し、変更は resolve する', async () => {
    const { terminal, storage } = await setup()
    const settings = unreachableSettings()
    const { handle } = await terminal.open(settings, tagDefs)
    const stop = storage.gate.stop({ statementsOf: { localOf: handle.id } })
    const changing = terminal.changeConnection(
      handle.id,
      toUrl('ws://localhost:2')
    )
    await stop.reached

    await expect(
      terminal.open(
        {
          ...settings,
          server: { ...settings.server, url: 'ws://localhost:2' },
        },
        tagDefs
      )
    ).rejects.toBeInstanceOf(AlreadyOpenError)
    stop.release()
    await changing

    expect(serverUrls(terminal)).toEqual(['ws://localhost:2'])
  })

  test('外している途中のワークスペースと同じ URL への変更は、そのハンドルが閉じ終わってから行う', async () => {
    const blocking = createBlockingPluginDef()
    const { terminal } = await setup({
      plugins: [...Object.values(builtinPluginDefs), blocking.pluginDef],
    })
    disposes.push(blocking.release)
    const first = unreachableSettings()
    const removed = await terminal.open(first, { blocking: blocking.pluginDef })
    const { handle } = await terminal.open(
      { ...first, server: { ...first.server, url: 'ws://localhost:2' } },
      tagDefs
    )
    // ログの列を塞ぐと、ハンドルが閉じ終わらない
    const blocked = removed.plugins.blocking.core.block()
    await blocking.reached
    const removing = terminal.remove(removed.handle.id)
    await vi.waitFor(() => expect(terminal.get(removed.handle.id)).toBe(null))

    const changing = terminal.changeConnection(
      handle.id,
      toUrl(first.server.url)
    )
    // 同じ通り道で後から送った要求の応答が届いても、変わっていない
    await terminal.remove('not-opened')
    expect(serverUrls(terminal)).toEqual(['ws://localhost:2'])
    blocking.release()
    await Promise.allSettled([blocked, removing])
    await changing

    expect(serverUrls(terminal)).toEqual([first.server.url])
  })

  test('書く間に外すと WorkspaceClosedError で reject し、用意し直しても一覧に無い', async () => {
    const { terminal, storage, restart } = await setupWithFile()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const stop = storage.gate.stop({ statementsOf: { localOf: handle.id } })
    const changing = terminal.changeConnection(
      handle.id,
      toUrl('ws://localhost:2')
    )
    const rejected =
      expect(changing).rejects.toBeInstanceOf(WorkspaceClosedError)
    await stop.reached
    const removing = terminal.remove(handle.id)
    await vi.waitFor(() => expect(terminal.list()).toEqual([]))
    stop.release()

    await rejected
    await removing
    expect((await restart()).list()).toEqual([])
  })

  test('一覧に無い識別子と開けなかった項目は WorkspaceClosedError で、端末の層を閉じた後は TerminalClosedError で reject する', async () => {
    const { terminal, host, storage, restart } = await setupWithFile()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    await host().close()
    await storage.deleteWorkspaceDb(storage.createdFolders()[0]!)
    const restarted = await restart()

    await expect(
      restarted.changeConnection('not-opened', toUrl('ws://localhost:2'))
    ).rejects.toBeInstanceOf(WorkspaceClosedError)
    expect(restarted.list()).toMatchObject([{ status: 'failed' }])
    await expect(
      restarted.changeConnection(handle.id, toUrl('ws://localhost:2'))
    ).rejects.toBeInstanceOf(WorkspaceClosedError)

    await host().close()
    await expect(
      host().changeConnection(handle.id, toUrl('ws://localhost:2'))
    ).rejects.toBeInstanceOf(TerminalClosedError)
  })

  test('応答を待たずに続けて変えると、呼んだ順に行い、前の変更のパスワードを後の変更が残す', async () => {
    const { terminal, storage, restart } = await setupWithFile()
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(
      { ...settings, workspace: { ...settings.workspace, pass: 'wrong' } },
      tagDefs
    )

    // 1 つ目を書く間に、残りの要求も本体に届くようにする
    const stop = storage.gate.stop({ statementsOf: { localOf: handle.id } })
    const changes = [
      terminal.changeConnection(handle.id, toUrl('ws://localhost:2')),
      terminal.changeConnection(handle.id, {
        ...toUrl(unreachableServerUrl),
        workspacePass: 'pass',
      }),
      terminal.changeConnection(handle.id, toUrl(server.url)),
    ]
    await stop.reached
    // 同じ通り道で後から送った要求の応答が届けば、変更の要求は届いている
    await terminal.remove('not-opened')
    stop.release()
    await Promise.all(changes)

    expect(serverUrls(terminal)).toEqual([server.url])
    await waitForConnection(handle, { status: 'connected' })
    const restarted = await restart()
    expect(serverUrls(restarted)).toEqual([server.url])
    await waitForConnection(restarted.get(handle.id)!, { status: 'connected' })
  })

  test('変えている途中に本体の端末の層を閉じると、変更と close は resolve し、用意し直すと新しい URL になる', async () => {
    const { terminal, host, storage, restart } = await setupWithFile()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const stop = storage.gate.stop({ statementsOf: { localOf: handle.id } })
    const changing = terminal.changeConnection(
      handle.id,
      toUrl('ws://localhost:2')
    )
    await stop.reached
    const closing = host().close()
    stop.release()

    await changing
    await closing
    expect(serverUrls(await restart())).toEqual(['ws://localhost:2'])
  })

  test('別の通り道の一覧のサーバの URL も新しくなり、本体が送るメッセージに、渡したパスワードは含まれない', async () => {
    const served = serveSetup()
    disposes.push(served.dispose)
    const sent: string[] = []
    /** 本体が送るメッセージを記録する通り道をつなぐ */
    function connectRecorded() {
      const { port1, port2 } = new MessageChannel()
      disposes.push(() => port1.close())
      const port: TerminalPort = {
        postMessage(message) {
          sent.push(String(message))
          port1.postMessage(message)
        },
        get onmessage() {
          return port1.onmessage
        },
        set onmessage(listener) {
          port1.onmessage = listener
        },
      }
      served.connectPort(port)
      return connectTerminal(port2)
    }
    const terminal = await connectRecorded()
    const another = await connectRecorded()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)

    await terminal.changeConnection(handle.id, {
      serverUrl: 'ws://localhost:2',
      serverPass: 'secret-of-server',
      workspacePass: 'secret-of-workspace',
    })

    await vi.waitFor(() =>
      expect(serverUrls(another)).toEqual(['ws://localhost:2'])
    )
    expect(sent.join('\n')).toContain('ws://localhost:2')
    expect(sent.join('\n')).not.toContain('secret-of')
  })
})

describe('接続の設定を替える', () => {
  test('接続済みから、パスワードを変えずに同じ中継サーバに届く別の URL に替えると、切断も失敗も出さずに接続し直す', async () => {
    const { terminal } = await setup({ reconnect: slowRetry })
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const relay = await startTcpRelay(server.url)
    disposes.push(relay.close)
    const { handle } = await terminal.open(settings, tagDefs)
    await waitForConnection(handle, { status: 'connected' })
    const states = recordConnection(handle)

    await terminal.changeConnection(handle.id, toUrl(relay.url))
    await waitForConnection(handle, { status: 'connected' })

    expect(states).toEqual([{ status: 'connecting' }, { status: 'connected' }])
    expect(relay.openConnections()).toBe(1)
  })

  test('握手に答えないサーバへの試行の途中に替えると、失敗を出さずに接続済みになる', async () => {
    const unanswering = await startUnansweringServer()
    disposes.push(unanswering.close)
    const { terminal } = await setup({ reconnect: slowRetry })
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(
      { ...settings, server: { ...settings.server, url: unanswering.url } },
      tagDefs
    )
    await vi.waitFor(() => expect(unanswering.accepted()).toBe(1))
    const states = recordConnection(handle)

    await terminal.changeConnection(handle.id, toUrl(server.url))
    await waitForConnection(handle, { status: 'connected' })

    expect(states).toEqual([{ status: 'connecting' }, { status: 'connected' }])
  })

  test('ログインに答えないサーバから替えると、接続済みになり、前のサーバの側の接続は閉じる', async () => {
    const silent = await startSilentServer()
    disposes.push(silent.close)
    const { terminal } = await setup({ reconnect: slowRetry })
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(
      { ...settings, server: { ...settings.server, url: silent.url } },
      tagDefs
    )
    await vi.waitFor(() => expect(silent.received()).toBeGreaterThan(0))

    await terminal.changeConnection(handle.id, toUrl(server.url))

    await waitForConnection(handle, { status: 'connected' })
    await vi.waitFor(() => expect(silent.openConnections()).toBe(0))
  })

  test('次の試行を待つ間に替えると、間隔を待たずに接続済みになる', async () => {
    const { terminal } = await setup({ reconnect: slowRetry })
    const settings = settingsAt(server)
    await terminal.createWorkspaceOnServer(settings)
    const { handle } = await terminal.open(
      {
        ...settings,
        server: { ...settings.server, url: unreachableServerUrl },
      },
      tagDefs
    )
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'connect',
      retrying: true,
    })

    await terminal.changeConnection(handle.id, toUrl(server.url))

    await waitForConnection(handle, { status: 'connected' })
  })

  // 1 回の試行は、合言葉からの鍵の導出 (PBKDF2) で CPU を使う。混んだ機械では試行が遅れるので、
  // 試行の長さを含まない「失敗から次の試行までの待ち」を測り、10 回近い試行の分の上限を取る
  test(
    '替えると、接続し直す間隔は最初の値に戻る',
    { timeout: 30_000 },
    async () => {
      const { terminal } = await setup({
        reconnect: {
          initialIntervalMs: 50,
          maxIntervalMs: 60_000,
          attemptTimeoutMs: 5000,
        },
      })
      const { handle } = await terminal.open(unreachableSettings(), tagDefs)
      // 接続の状態と、それになった時刻
      const timeline: { status: ConnectionState['status']; at: number }[] = []
      handle.addEventListener('connectionChanged', ({ detail }) => {
        timeline.push({ status: detail.state.status, at: performance.now() })
      })
      const failuresAfter = (start: number) =>
        timeline.slice(start).filter(({ status }) => status === 'failed').length
      // 5 回失敗すると、次の間隔は 800 ミリ秒になる
      await vi.waitFor(() => expect(failuresAfter(0)).toBe(5), {
        timeout: 10_000,
      })

      const changedAt = timeline.length
      await terminal.changeConnection(handle.id, toUrl('ws://localhost:2'))
      await vi.waitFor(() => expect(failuresAfter(changedAt)).toBe(3), {
        timeout: 15_000,
        interval: 5,
      })
      // 替えると待たずに試し、その後の失敗から次の試行までの待ちは 50 と 100 ミリ秒 (戻らなければ 1600 と 3200 ミリ秒)
      const after = timeline.slice(changedAt)
      const waits = after.flatMap(({ status, at }, i) => {
        const next = after[i + 1]
        return status === 'failed' && next?.status === 'connecting'
          ? [next.at - at]
          : []
      })
      expect(waits).toHaveLength(2)
      for (const wait of waits) {
        expect(wait).toBeLessThan(400)
      }
    }
  )

  test('パスワードの違いで拒否されたあとに正しいパスワードに替えると、接続済みになり、その間の operation が別の端末に届く', async () => {
    const a = await setup()
    const b = await setup()
    const settings = settingsAt(server)
    await a.terminal.createWorkspaceOnServer(settings)
    const { handle: handleB } = await b.terminal.open(settings, tagDefs)
    const { handle } = await a.terminal.open(
      {
        server: { ...settings.server, pass: 'wrong' },
        workspace: { ...settings.workspace, pass: 'wrong' },
      },
      tagDefs
    )
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'serverLogin',
      retrying: false,
    })
    await tagOf(handle).operator.saveTag('while-rejected', 'red')

    await a.terminal.changeConnection(handle.id, {
      ...toUrl(server.url),
      serverPass: server.pass,
    })
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceLogin',
      retrying: false,
    })
    await a.terminal.changeConnection(handle.id, {
      ...toUrl(server.url),
      workspacePass: 'pass',
    })

    await waitForConnection(handle, { status: 'connected' })
    await waitForTag(handleB, 'while-rejected')
  })

  test('同じ名前とパスワードで別に作ったワークスペースのサーバに替えると、識別子の失敗になって同期せず、戻すと接続済みになる', async () => {
    const { terminal } = await setup()
    const there = await setup()
    const settings = settingsAt(server)
    const elsewhere = settingsAt(other, settings.workspace.name)
    await terminal.createWorkspaceOnServer(settings)
    await there.terminal.createWorkspaceOnServer(elsewhere)
    const { handle } = await terminal.open(settings, tagDefs)
    const { handle: handleThere } = await there.terminal.open(
      elsewhere,
      tagDefs
    )
    await waitForConnection(handle, { status: 'connected' })
    await waitForConnection(handleThere, { status: 'connected' })

    await terminal.changeConnection(handle.id, toUrl(other.url))
    await waitForConnection(handle, {
      status: 'failed',
      stage: 'workspaceId',
      retrying: false,
    })
    await tagOf(handle).operator.saveTag('mine', 'red')
    expect(await tagOf(handleThere).core.getTagByName('mine')).toBe(null)
    await terminal.changeConnection(handle.id, toUrl(server.url))

    await waitForConnection(handle, { status: 'connected' })
    await waitForTag(handle, 'mine')
    expect(await tagOf(handleThere).core.getTagByName('mine')).toBe(null)
  })

  test('識別子の保存を待つ間に替えると、前のサーバの識別子を保存せず、替えた先で接続済みになる', async () => {
    const blocking = createBlockingPluginDef()
    /** 識別子を読む文の直前に 1 回だけ呼ぶ (接続の試行の始まり) */
    let onReadIdentity: (() => void) | undefined
    const { terminal } = await setupWithFile({
      plugins: [...Object.values(builtinPluginDefs), blocking.pluginDef],
      reconnect: slowRetry,
      async beforeWorkspaceStatement(_, sql) {
        if (/^\s*SELECT\b/i.test(sql) && sql.includes('"workspace_identity"')) {
          onReadIdentity?.()
          onReadIdentity = undefined
        }
      },
    })
    disposes.push(blocking.release)
    // 間違えたサーバの、同じ名前とパスワードのワークスペースに、ログインの成功を ally の追加で知る端末を置く
    const wrong = createWorkspace(other)
    const probe = await wrong.joinProbe({})
    disposes.push(() => probe.disconnect())
    const added = Promise.withResolvers<void>()
    probe.c2c.addEventListener('updateAllies', ({ detail }) => {
      if (detail.some(({ type }) => type === 'added')) {
        added.resolve()
      }
    })
    await terminal.createWorkspaceOnServer({
      ...wrong.settings,
      server: { url: server.url, pass: server.pass },
    })
    const opened = await terminal.open(
      {
        ...wrong.settings,
        server: { ...wrong.settings.server, url: unreachableServerUrl },
      },
      { blocking: blocking.pluginDef }
    )
    await waitForConnection(opened.handle, {
      status: 'failed',
      stage: 'connect',
      retrying: true,
    })

    // 試行が識別子を読んだ直後にログの列を塞ぎ、識別子の保存を待たせる
    let blocked: Promise<null> | undefined
    onReadIdentity = () => {
      blocked = opened.plugins.blocking.core.block()
    }
    await terminal.changeConnection(opened.handle.id, toUrl(other.url))
    await blocking.reached
    await added.promise
    // ログインの応答は ally の知らせの後に届くので、届いて保存を待ち始めるまで待つ
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(opened.handle.getConnection()).toEqual({ status: 'connecting' })
    await terminal.changeConnection(opened.handle.id, toUrl(server.url))
    blocking.release()
    await blocked

    await waitForConnection(opened.handle, { status: 'connected' })
  })
})
