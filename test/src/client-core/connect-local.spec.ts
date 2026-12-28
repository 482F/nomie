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
  AlreadyConnectedError,
  LocalWorkspaceError,
  ResultUnknownError,
  SecretStoreUnavailableError,
  WorkspaceClosedError,
  WorkspaceExistsError,
} from '@nomie/client-core/errors.ts'
import { saveWorkspaceId } from '@nomie/client-core/internal-tables.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import type {
  ConnectionSettings,
  ConnectionState,
} from '@nomie/client-core/terminal-channel/type.ts'
import { startRelayServer, type RelayServer } from '../helper/c2c.ts'
import {
  setupFileTerminal,
  setupTerminal,
  startTcpRelay,
  unreachableServerUrl,
} from '../helper/terminal.ts'

/*
 * つながないワークスペースをサーバに作ってつなぐ (change connect-local-workspace。
 * spec の local-workspace の「つながないワークスペースをサーバに作ってつなぐ」「つなげないときは何も変えない」と、
 * workspace-handle の「つながないハンドルの接続を始める」)
 */

const tagDefs = { tag: tagPluginDef }

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48725)
})
afterAll(() => {
  server.close()
})

const disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.splice(0).reverse()) {
    await dispose()
  }
})

async function setup(options: Parameters<typeof setupTerminal>[0] = {}) {
  const setup = await setupTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

async function setupWithFile(
  options: Parameters<typeof setupFileTerminal>[0] = {}
) {
  const setup = await setupFileTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** 中継サーバへの、名前を変えた設定 */
function settingsOf(name: string, url = server.url): ConnectionSettings {
  return {
    server: { url, pass: server.pass },
    workspace: { name, pass: 'pass' },
  }
}

/** `connectLocal` に渡す設定 */
function inputOf(settings: ConnectionSettings) {
  return {
    serverUrl: settings.server.url,
    serverPass: settings.server.pass,
    workspacePass: settings.workspace.pass,
  }
}

async function waitForConnection(
  handle: { getConnection(): ConnectionState },
  expected: ConnectionState
) {
  await vi.waitFor(() => expect(handle.getConnection()).toEqual(expected), {
    timeout: 10_000,
  })
}

async function waitForTag(handle: WorkspaceHandle, name: string) {
  await vi.waitFor(
    async () =>
      expect(
        (await handle.select(tagDefs)!.plugins.tag.core.getTagByName(name))
          ?.name
      ).toBe(name),
    { timeout: 10_000 }
  )
}

describe('つながないワークスペースをサーバに作ってつなぐ', () => {
  test('つないで別の端末と同期する', async () => {
    const a = await setupWithFile()
    const name = crypto.randomUUID()
    const { handle, plugins } = await a.terminal.openLocal(name, tagDefs)
    await handle.login('alice', 'Alice')
    await plugins.tag.operator.saveTag('before', 'red')
    const settings = settingsOf(name)
    const changes: unknown[] = []
    a.terminal.addEventListener('changed', ({ detail }) => {
      // event を出す時点で、一覧はその変化を反映している
      changes.push({ ...detail, local: a.terminal.list()[0]?.local })
    })

    await a.terminal.connectLocal(handle.id, inputOf(settings))

    // resolve した時点で、画面の側の一覧の項目はつながる項目で、サーバの URL を持つ
    expect(a.terminal.list()).toMatchObject([
      {
        id: handle.id,
        local: false,
        serverUrl: server.url,
        workspaceName: name,
      },
    ])
    await vi.waitFor(() =>
      expect(changes).toEqual([
        { id: handle.id, type: 'updated', local: false },
      ])
    )
    expect(handle.getConnection().status).not.toBe('local')
    await waitForConnection(handle, { status: 'connected' })

    const b = await setup()
    const opened = await b.terminal.open(settings, tagDefs)
    await waitForTag(opened.handle, 'before')
    // つないだ後の書き込みも届く
    await plugins.tag.operator.saveTag('after', 'blue')
    await waitForTag(opened.handle, 'after')
  })

  test('用意し直すと、つながる項目として開き、保存したパスワードでつながる', async () => {
    const a = await setupWithFile()
    const name = crypto.randomUUID()
    const { handle, plugins } = await a.terminal.openLocal(name, tagDefs)
    await handle.login('alice', 'Alice')
    await plugins.tag.operator.saveTag('before', 'red')
    await a.terminal.connectLocal(handle.id, inputOf(settingsOf(name)))
    await waitForConnection(handle, { status: 'connected' })

    const restarted = await a.restart()

    expect(restarted.list()).toMatchObject([
      { id: handle.id, local: false, serverUrl: server.url },
    ])
    const reopened = restarted.get(handle.id)!
    await waitForConnection(reopened, { status: 'connected' })
    const { plugins: again } = reopened.select(tagDefs)!
    expect((await again.tag.core.getTagByName('before'))?.name).toBe('before')
  })

  test('つないだ後に、接続の設定を替えられる', async () => {
    const a = await setupWithFile()
    const name = crypto.randomUUID()
    const { handle } = await a.terminal.openLocal(name, tagDefs)
    await a.terminal.connectLocal(handle.id, inputOf(settingsOf(name)))
    await waitForConnection(handle, { status: 'connected' })

    await a.terminal.changeConnection(handle.id, {
      serverUrl: server.url,
      serverPass: 'wrong',
      workspacePass: null,
    })

    await waitForConnection(handle, {
      status: 'failed',
      stage: 'serverLogin',
      retrying: false,
    })
  })
})

describe('つなげないときは何も変えない', () => {
  test('サーバに同じ名前があれば WorkspaceExistsError で、ほかの端末の operation は入らない', async () => {
    const name = crypto.randomUUID()
    const settings = settingsOf(name)
    const b = await setup()
    await b.terminal.createWorkspaceOnServer(settings)
    const other = await b.terminal.open(settings, tagDefs)
    await other.handle.login('bob', 'Bob')
    await other.plugins.tag.operator.saveTag('other', 'red')
    await waitForConnection(other.handle, { status: 'connected' })

    const a = await setupWithFile()
    const { handle, plugins } = await a.terminal.openLocal(name, tagDefs)
    await expect(
      a.terminal.connectLocal(handle.id, inputOf(settings))
    ).rejects.toBeInstanceOf(WorkspaceExistsError)

    expect(a.terminal.list()).toMatchObject([
      { id: handle.id, local: true, serverUrl: null },
    ])
    expect(handle.getConnection()).toEqual({ status: 'local' })
    // ほかの端末の operation は入らない (少し待ってから確かめる)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await plugins.tag.core.getTagByName('other')).toBeNull()
    // 用意し直しても、つながないまま
    const restarted = await a.restart()
    expect(restarted.list()).toMatchObject([{ local: true }])
  })

  test('作れたか分からなければ ResultUnknownError で、つながないまま', async () => {
    const relay = await startTcpRelay(server.url)
    try {
      relay.hold(true)
      const a = await setupWithFile()
      const name = crypto.randomUUID()
      const { handle } = await a.terminal.openLocal(name, tagDefs)

      await expect(
        a.host().connectLocal(handle.id, inputOf(settingsOf(name, relay.url)), {
          timeoutMs: 300,
        })
      ).rejects.toBeInstanceOf(ResultUnknownError)

      expect(a.terminal.list()).toMatchObject([
        { local: true, serverUrl: null },
      ])
      expect(handle.getConnection()).toEqual({ status: 'local' })
    } finally {
      await relay.close()
    }
  })

  test('つながる項目には、サーバに作らずに AlreadyConnectedError', async () => {
    const a = await setupWithFile()
    const name = crypto.randomUUID()
    const opened = await a.terminal.open(
      settingsOf(name, unreachableServerUrl),
      tagDefs
    )
    await expect(
      a.terminal.connectLocal(opened.handle.id, inputOf(settingsOf(name)))
    ).rejects.toBeInstanceOf(AlreadyConnectedError)
    // サーバに作っていない (同じ名前で作れる)
    await a.terminal.createWorkspaceOnServer(settingsOf(name))

    // つないだ後にもう一度呼んでも同じ
    const local = await a.terminal.openLocal(crypto.randomUUID(), tagDefs)
    const localName = a.terminal
      .list()
      .find((e) => e.id === local.handle.id)!.workspaceName!
    await a.terminal.connectLocal(
      local.handle.id,
      inputOf(settingsOf(localName))
    )
    await expect(
      a.terminal.connectLocal(local.handle.id, inputOf(settingsOf(localName)))
    ).rejects.toBeInstanceOf(AlreadyConnectedError)
  })

  test('ワークスペース DB が識別子を持てば、サーバに作らずに AlreadyConnectedError', async () => {
    const a = await setupWithFile()
    const name = crypto.randomUUID()
    const { handle } = await a.terminal.openLocal(name, tagDefs)
    await a.host().close()
    const store = await a.storage.openDbFile({ workspaceOf: handle.id })
    await saveWorkspaceId(store, crypto.randomUUID())
    await store.close()
    const restarted = await a.restart()

    await expect(
      restarted.connectLocal(handle.id, inputOf(settingsOf(name)))
    ).rejects.toBeInstanceOf(AlreadyConnectedError)
    expect(restarted.list()).toMatchObject([{ local: true }])
    await restarted.createWorkspaceOnServer(settingsOf(name))
  })

  test('local の URL は LocalWorkspaceError', async () => {
    const a = await setupWithFile()
    const { handle } = await a.terminal.openLocal('w', tagDefs)
    await expect(
      a.terminal.connectLocal(handle.id, {
        serverUrl: 'local://x',
        serverPass: 'pass',
        workspacePass: 'pass',
      })
    ).rejects.toBeInstanceOf(LocalWorkspaceError)
    expect(a.terminal.list()).toMatchObject([{ local: true }])
  })

  test('保管庫を使えなければ、サーバに作らずに SecretStoreUnavailableError', async () => {
    const a = await setupWithFile({
      passwords: {
        kind: 'unavailable',
        error: { name: 'Error', message: 'no store' },
      },
    })
    const name = crypto.randomUUID()
    const { handle } = await a.terminal.openLocal(name, tagDefs)
    await expect(
      a.terminal.connectLocal(handle.id, inputOf(settingsOf(name)))
    ).rejects.toBeInstanceOf(SecretStoreUnavailableError)
    expect(a.terminal.list()).toMatchObject([{ local: true }])
    const b = await setup()
    await b.terminal.createWorkspaceOnServer(settingsOf(name))
  })

  test('作る間に外されたら WorkspaceClosedError で、項目は戻らない', async () => {
    const relay = await startTcpRelay(server.url)
    try {
      relay.hold(true)
      const a = await setupWithFile()
      const name = crypto.randomUUID()
      const { handle } = await a.terminal.openLocal(name, tagDefs)
      const connecting = a.terminal.connectLocal(
        handle.id,
        inputOf(settingsOf(name, relay.url))
      )
      connecting.catch(() => {})
      await vi.waitFor(() => expect(relay.heldConnections()).toBe(1))
      await a.terminal.remove(handle.id)
      relay.hold(false)

      await expect(connecting).rejects.toBeInstanceOf(WorkspaceClosedError)
      expect(a.terminal.list()).toEqual([])
    } finally {
      await relay.close()
    }
  })

  test('作る間に閉じ始めても、作れたら登録を書いてから閉じる', async () => {
    const relay = await startTcpRelay(server.url)
    try {
      relay.hold(true)
      const a = await setupWithFile()
      const name = crypto.randomUUID()
      const { handle } = await a.terminal.openLocal(name, tagDefs)
      const connecting = a.terminal.connectLocal(
        handle.id,
        inputOf(settingsOf(name, relay.url))
      )
      connecting.catch(() => {})
      await vi.waitFor(() => expect(relay.heldConnections()).toBe(1))
      let closed = false
      const closing = a
        .host()
        .close()
        .then(() => {
          closed = true
        })
      await new Promise((resolve) => setTimeout(resolve, 100))
      // 作る要求の決着を待っている
      expect(closed).toBe(false)
      relay.hold(false)
      await closing

      const restarted = await a.restart()
      expect(restarted.list()).toMatchObject([
        { id: handle.id, local: false, serverUrl: relay.url },
      ])
    } finally {
      await relay.close()
    }
  })
})
