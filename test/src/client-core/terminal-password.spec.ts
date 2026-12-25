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
  PasswordRequiredError,
  SecretStoreUnavailableError,
} from '@nomie/client-core/errors.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  importRegistrationPasswordKey,
  sealedPasswordPrefix,
  type RegistrationPasswords,
} from '@nomie/client-core/registration-password.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import type {
  ConnectionSettings,
  ConnectionState,
} from '@nomie/client-core/terminal-channel/type.ts'
import { startRelayServer, type RelayServer } from '../helper/c2c.ts'
import { setupFileTerminal, type ReconnectOptions } from '../helper/terminal.ts'

/*
 * 登録のパスワードの暗号化と、読めない登録と、保管庫を使えないとき
 * (spec の terminal の「登録のパスワードを暗号化する」「保存したパスワードを読めない登録」「保管庫を使えないとき」「保存した接続の設定を変える」、
 * workspace-handle の「接続の状態」の段階 `password`)
 */

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48724)
})
afterAll(() => server.close())

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup(options: Parameters<typeof setupFileTerminal>[0] = {}) {
  const setup = await setupFileTerminal({ reconnect: slowRetry, ...options })
  disposes.push(setup.dispose)
  return setup
}

/** 接続し直すまでが長い設定 (パスワードの無い設定が接続を試さないことを見るため) */
const slowRetry: ReconnectOptions = {
  initialIntervalMs: 60_000,
  maxIntervalMs: 60_000,
  attemptTimeoutMs: 5000,
}

const tagDefs = { tag: tagPluginDef }

async function keyOf(byte: number): Promise<RegistrationPasswords> {
  const secret = new Uint8Array(32).fill(byte)
  return {
    kind: 'sealed',
    key: await importRegistrationPasswordKey(secret.buffer),
  }
}

const unavailable: RegistrationPasswords = {
  kind: 'unavailable',
  error: { name: 'NoStorageAccess', message: 'locked' },
}

function newSettings(): ConnectionSettings {
  return {
    server: { url: server.url, pass: server.pass },
    workspace: { name: crypto.randomUUID(), pass: crypto.randomUUID() },
  }
}

async function waitForConnection(
  handle: WorkspaceHandle,
  expected: ConnectionState
) {
  await vi.waitFor(() => expect(handle.getConnection()).toEqual(expected), {
    timeout: 10_000,
  })
}

const passwordMissing: ConnectionState = {
  status: 'failed',
  stage: 'password',
  retrying: false,
}

/** 保存先のただ 1 つのフォルダの登録の行の 2 列 */
async function readPasswordColumns(
  storage: Awaited<ReturnType<typeof setup>>['storage']
) {
  const [folder, ...rest] = await storage.listFolders()
  expect(rest).toEqual([])
  const store = await storage.openDbFile({ localOf: folder! })
  try {
    const [row] = await store.sql`
      SELECT server_pass AS serverPass, workspace_pass AS workspacePass FROM registration
    `.fetch<{ serverPass: string; workspacePass: string }>()
    return row!
  } finally {
    await store.close()
  }
}

/** ワークスペースをサーバに作り、鍵 (か平文) で開いて接続済みになるまで待つ */
async function openConnected(passwords: RegistrationPasswords) {
  const terminal = await setup({ passwords })
  const settings = newSettings()
  await terminal.terminal.createWorkspaceOnServer(settings)
  const { handle } = await terminal.terminal.open(settings, tagDefs)
  await waitForConnection(handle, { status: 'connected' })
  return { ...terminal, settings, handle }
}

describe('登録のパスワードを暗号化する', () => {
  test('フォルダに平文が残らない', async () => {
    const passwords = await keyOf(1)
    const a = await openConnected(passwords)
    await a.terminal.changeConnection(a.handle.id, {
      serverUrl: server.url,
      serverPass: a.settings.server.pass,
      workspacePass: a.settings.workspace.pass,
    })
    await a.host().close()
    const row = await readPasswordColumns(a.storage)
    for (const value of Object.values(row)) {
      expect(value.startsWith(sealedPasswordPrefix)).toBe(true)
      expect(value).not.toContain(a.settings.server.pass)
      expect(value).not.toContain(a.settings.workspace.pass)
    }
  })

  test('用意し直すと同じ鍵で読める', async () => {
    const passwords = await keyOf(1)
    const a = await openConnected(passwords)
    const terminal = await a.restart()
    const handle = terminal.get(a.handle.id)!
    await waitForConnection(handle, { status: 'connected' })
  })

  test('平文の扱いは平文で書く', async () => {
    const a = await openConnected({ kind: 'plain' })
    await a.host().close()
    expect(await readPasswordColumns(a.storage)).toEqual({
      serverPass: a.settings.server.pass,
      workspacePass: a.settings.workspace.pass,
    })
  })

  test('平文の行を、鍵で用意したときに開く前に書き直す', async () => {
    const passwords = await keyOf(1)
    const a = await openConnected({ kind: 'plain' })
    await a.restart({ passwords })
    await a.host().close()
    const row = await readPasswordColumns(a.storage)
    expect(row.serverPass.startsWith(sealedPasswordPrefix)).toBe(true)
    expect(row.workspacePass.startsWith(sealedPasswordPrefix)).toBe(true)
    const terminal = await a.restart({ passwords })
    await waitForConnection(terminal.get(a.handle.id)!, { status: 'connected' })
  })
})

describe('保存したパスワードを読めない登録', () => {
  test('別の鍵で用意すると、開いた項目で、接続を試さずに段階 password の失敗になり、前の投稿を読める', async () => {
    const a = await openConnected(await keyOf(1))
    await a.handle
      .select(tagDefs)!
      .plugins.tag.operator.saveTag('before', 'red')
    const terminal = await a.restart({ passwords: await keyOf(2) })
    const entry = terminal.list()[0]!
    expect(entry.status).toBe('opened')
    const handle = terminal.get(a.handle.id)!
    expect(handle.getConnection()).toEqual(passwordMissing)
    const states: ConnectionState[] = []
    handle.addEventListener('connectionChanged', ({ detail }) => {
      states.push(detail.state)
    })
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(states).toEqual([])
    expect(
      await handle.select(tagDefs)!.plugins.tag.core.getTagByName('before')
    ).toMatchObject({ name: 'before' })
  })

  test('読めないパスワードを null のまま渡すと PasswordRequiredError で、状態は変わらない', async () => {
    const a = await openConnected(await keyOf(1))
    const terminal = await a.restart({ passwords: await keyOf(2) })
    await expect(
      terminal.changeConnection(a.handle.id, {
        serverUrl: server.url,
        serverPass: a.settings.server.pass,
        workspacePass: null,
      })
    ).rejects.toThrow(PasswordRequiredError)
    expect(terminal.get(a.handle.id)!.getConnection()).toEqual(passwordMissing)
  })

  test('両方を入れ直すと接続済みになり、用意し直しても接続済み', async () => {
    const b = await keyOf(2)
    const a = await openConnected(await keyOf(1))
    const terminal = await a.restart({ passwords: b })
    await terminal.changeConnection(a.handle.id, {
      serverUrl: server.url,
      serverPass: a.settings.server.pass,
      workspacePass: a.settings.workspace.pass,
    })
    await waitForConnection(terminal.get(a.handle.id)!, { status: 'connected' })
    const again = await a.restart({ passwords: b })
    await waitForConnection(again.get(a.handle.id)!, { status: 'connected' })
  })
})

describe('保管庫を使えないとき', () => {
  test('鍵の登録は読めない登録、平文の登録は接続し、行は平文のまま。端末の状態は理由を持つ', async () => {
    const sealed = await openConnected(await keyOf(1))
    const sealedTerminal = await sealed.restart({ passwords: unavailable })
    expect(sealedTerminal.secretStore()).toEqual({
      status: 'unavailable',
      error: unavailable.kind === 'unavailable' ? unavailable.error : null,
    })
    expect(sealedTerminal.get(sealed.handle.id)!.getConnection()).toEqual(
      passwordMissing
    )

    const plain = await openConnected({ kind: 'plain' })
    const plainTerminal = await plain.restart({ passwords: unavailable })
    await waitForConnection(plainTerminal.get(plain.handle.id)!, {
      status: 'connected',
    })
    await plain.host().close()
    expect(await readPasswordColumns(plain.storage)).toEqual({
      serverPass: plain.settings.server.pass,
      workspacePass: plain.settings.workspace.pass,
    })
  })

  test('使えないときは、サーバに作らず、登録もしない', async () => {
    const { terminal, storage } = await setup({ passwords: unavailable })
    const settings = newSettings()
    await expect(terminal.createWorkspaceOnServer(settings)).rejects.toThrow(
      SecretStoreUnavailableError
    )
    await expect(terminal.open(settings, tagDefs)).rejects.toThrow(
      SecretStoreUnavailableError
    )
    expect(terminal.list()).toEqual([])
    expect(await storage.listFolders()).toEqual([])
    // サーバに作られていれば、平文の扱いの端末で同じ名前を作ると「既にある」になる
    const other = await setup()
    await other.terminal.createWorkspaceOnServer(settings)
  })

  test('使えないときに、保存せずにつなぐ', async () => {
    const a = await openConnected(await keyOf(1))
    const peer = await setup()
    const { handle: peerHandle } = await peer.terminal.open(a.settings, tagDefs)
    await waitForConnection(peerHandle, { status: 'connected' })
    await a.host().close()
    const before = await readPasswordColumns(a.storage)
    const terminal = await a.restart({ passwords: unavailable })
    await terminal.changeConnection(a.handle.id, {
      serverUrl: server.url,
      serverPass: a.settings.server.pass,
      workspacePass: a.settings.workspace.pass,
    })
    const handle = terminal.get(a.handle.id)!
    await waitForConnection(handle, { status: 'connected' })
    await handle.select(tagDefs)!.plugins.tag.operator.saveTag('sent', 'red')
    await vi.waitFor(
      async () =>
        expect(
          await peerHandle
            .select(tagDefs)!
            .plugins.tag.core.getTagByName('sent')
        ).toMatchObject({ name: 'sent' }),
      { timeout: 10_000 }
    )
    await a.host().close()
    expect(await readPasswordColumns(a.storage)).toEqual(before)
  })
})
