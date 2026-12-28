import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterEach,
  beforeAll,
  afterAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import type { DropIntakeEvents } from '@nomie/client-core/drop-intake.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { encodeSenderCredential } from '@nomie/client-core/sender-credential.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  initSender,
  openSender,
  SenderRevokedError,
  type Sender,
} from '@nomie/sender/index.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../helper/c2c.ts'
import { itemPluginDef } from '../helper/plugin.ts'
import {
  setupFileTerminal,
  setupTerminal,
  startTcpRelay,
} from '../helper/terminal.ts'

const openable = [...Object.values(builtinPluginDefs), itemPluginDef]

let server: RelayServer
let dir: string
beforeAll(async () => {
  server = await startRelayServer(48727)
  dir = await mkdtemp(join(tmpdir(), 'nomie-drop-intake-'))
})
afterAll(async () => {
  server.close()
  await rm(dir, { recursive: true, force: true })
})

const disposes: (() => unknown)[] = []
afterEach(async () => {
  for (const dispose of disposes.splice(0).reverse()) {
    await dispose()
  }
})

async function waitConnected(handle: WorkspaceHandle) {
  await vi.waitFor(
    () => expect(handle.getConnection()).toEqual({ status: 'connected' }),
    { timeout: 10_000 }
  )
}

/**
 * メンバーの端末 1 台 (ログイン済み) と、投函者を登録した送り手を用意する。送り手の登録の operation はまだ記録しない
 */
async function setup() {
  const workspace = createWorkspace(server)
  // 投函者を登録するメンバー (ワークスペースもこれがサーバに作る)
  const probe = await workspace.joinProbe({})
  disposes.push(() => probe.disconnect())
  const dropper = await probe.connection().registerDropper()

  const member = await setupTerminal({ plugins: openable })
  disposes.push(member.dispose)
  const { handle, plugins } = await member.terminal.open(workspace.settings, {
    item: itemPluginDef,
    sender: senderPluginDef,
  })
  await waitConnected(handle)
  await handle.login('alice', 'Alice')
  const events: { [K in keyof DropIntakeEvents]: DropIntakeEvents[K][] } = {
    dropRejected: [],
    dropsMissed: [],
  }
  handle.addEventListener('dropRejected', ({ detail }) => {
    events.dropRejected.push(detail)
  })
  handle.addEventListener('dropsMissed', ({ detail }) => {
    events.dropsMissed.push(detail)
  })

  const dbPath = join(dir, `${crypto.randomUUID()}.db`)
  await initSender({
    credential: encodeSenderCredential({
      url: server.url,
      dropper: dropper.credential,
      actor: 'sender-actor',
      handle: 'feed',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    }),
    dbPath,
  })
  const sender: Sender = await openSender({
    dbPath,
    plugins: { item: itemPluginDef },
  })
  disposes.push(() => sender.close())

  async function register() {
    await plugins.sender.operator.register({
      senderId: dropper.dropperId,
      publicKey: dropper.publicKey,
      actor: 'sender-actor',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    })
  }
  async function itemNames() {
    return (await plugins.item.core.getItemNames()).toSorted()
  }
  return { handle, plugins, sender, dropper, events, register, itemNames }
}

describe('投函口からの取り込み', () => {
  test('登録した送り手の投函を、接続中の端末が取り込む', async () => {
    const s = await setup()
    await vi.waitFor(async () =>
      expect(await s.handle.dropIntakeState()).toBe('supported')
    )
    await s.register()
    await s.sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'first' } },
    ])
    await vi.waitFor(
      async () => expect(await s.itemNames()).toStrictEqual(['first']),
      {
        timeout: 10_000,
      }
    )
  })

  test('登録が届く前の投函は保留し、登録が届いたら取り込む', async () => {
    const s = await setup()
    await s.sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'early' } },
    ])
    // 取り出して保留するまで待つ (取り込まれない)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await s.itemNames()).toStrictEqual([])

    await s.register()
    await vi.waitFor(
      async () => expect(await s.itemNames()).toStrictEqual(['early']),
      {
        timeout: 10_000,
      }
    )
    expect(s.events.dropRejected).toStrictEqual([])
  })

  test('取り消した送り手の投函は、取り消しの前に投函されたものも捨てて知らせ、投函口の登録も取り消す', async () => {
    const s = await setup()
    // 登録が届く前に投函されたものは保留される
    await s.sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'early' } },
    ])
    await new Promise((resolve) => setTimeout(resolve, 500))
    await s.plugins.sender.operator.revoke(s.dropper.dropperId)
    await vi.waitFor(
      () =>
        expect(s.events.dropRejected).toStrictEqual([
          { reason: 'revoked', dropperId: s.dropper.dropperId, seq: 1 },
        ]),
      { timeout: 10_000 }
    )
    expect(await s.itemNames()).toStrictEqual([])
    // 取り消しの後追いで投函口の登録も消え、送り手は止まる
    await vi.waitFor(
      () =>
        expect(
          s.sender.send([
            { plugin: 'item', type: 'addItem', body: { id: 'i2', name: 'x' } },
          ])
        ).rejects.toThrow(SenderRevokedError),
      { timeout: 10_000 }
    )
  })

  test('sender を読み込まないワークスペースは、投函を取り出さず、取り込みの失敗も出さない', async () => {
    const warn = vi.spyOn(console, 'warn')
    disposes.push(() => warn.mockRestore())
    const workspace = createWorkspace(server)
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    const member = await setupTerminal({ plugins: openable })
    disposes.push(member.dispose)
    const { handle } = await member.terminal.open(workspace.settings, {
      item: itemPluginDef,
    })
    await waitConnected(handle)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await handle.dropIntakeState()).toBe('unknown')
    expect(
      warn.mock.calls.filter(([message]) => String(message).includes('drop'))
    ).toStrictEqual([])
  })

  test('宣言していない type の投函は保留し、宣言した定義で開き直すと、接続しなくても取り込む', async () => {
    const workspace = createWorkspace(server)
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    const dropper = await probe.connection().registerDropper()
    const relay = await startTcpRelay(server.url)
    disposes.push(() => relay.close())
    const unsendable: typeof itemPluginDef = { ...itemPluginDef, sendable: [] }
    const member = await setupFileTerminal({
      plugins: [...Object.values(builtinPluginDefs), unsendable],
    })
    disposes.push(member.dispose)
    const { handle, plugins } = await member.terminal.open(
      {
        ...workspace.settings,
        server: { ...workspace.settings.server, url: relay.url },
      },
      { item: unsendable, sender: senderPluginDef }
    )
    await waitConnected(handle)
    await handle.login('alice', 'Alice')
    await plugins.sender.operator.register({
      senderId: dropper.dropperId,
      publicKey: dropper.publicKey,
      actor: 'sender-actor',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    })
    const dbPath = join(dir, `${crypto.randomUUID()}.db`)
    await initSender({
      credential: encodeSenderCredential({
        url: server.url,
        dropper: dropper.credential,
        actor: 'sender-actor',
        handle: 'feed',
        allowed: [{ plugin: 'item', type: 'addItem' }],
      }),
      dbPath,
    })
    const sender = await openSender({
      dbPath,
      plugins: { item: itemPluginDef },
    })
    disposes.push(() => sender.close())
    await sender.send([
      { plugin: 'item', type: 'addItem', body: { id: 'i1', name: 'early' } },
    ])
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await plugins.item.core.getItemNames()).toStrictEqual([])

    // 接続できなくして、宣言した定義で開き直す
    relay.block(true)
    relay.cut()
    const restarted = await member.restart({
      plugins: [...Object.values(builtinPluginDefs), itemPluginDef],
    })
    const reopened = restarted.get(handle.id)!.select({
      item: itemPluginDef,
      sender: senderPluginDef,
    })!.plugins
    await vi.waitFor(
      async () =>
        expect(await reopened.item.core.getItemNames()).toStrictEqual([
          'early',
        ]),
      { timeout: 10_000 }
    )
  })

  test('つながっていない間に期限で消えた投函を、つないだあとで知らせる', async () => {
    // 投函は 1.5 秒で期限が切れる
    const shortLived = await startRelayServer(48729, ':memory:', {
      ttlDays: 1.5 / (24 * 60 * 60),
    })
    disposes.push(() => shortLived.close())
    const workspace = createWorkspace(shortLived)
    const probe = await workspace.joinProbe({})
    disposes.push(() => probe.disconnect())
    const dropper = await probe.connection().registerDropper()
    const relay = await startTcpRelay(shortLived.url)
    disposes.push(() => relay.close())
    const member = await setupTerminal({ plugins: openable })
    disposes.push(member.dispose)
    const { handle, plugins } = await member.terminal.open(
      {
        ...workspace.settings,
        server: { ...workspace.settings.server, url: relay.url },
      },
      { item: itemPluginDef, sender: senderPluginDef }
    )
    await waitConnected(handle)
    await handle.login('alice', 'Alice')
    const missed: DropIntakeEvents['dropsMissed'][] = []
    handle.addEventListener('dropsMissed', ({ detail }) => {
      missed.push(detail)
    })
    await plugins.sender.operator.register({
      senderId: dropper.dropperId,
      publicKey: dropper.publicKey,
      actor: 'sender-actor',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [{ plugin: 'item', type: 'addItem' }],
    })
    const dbPath = join(dir, `${crypto.randomUUID()}.db`)
    await initSender({
      credential: encodeSenderCredential({
        url: shortLived.url,
        dropper: dropper.credential,
        actor: 'sender-actor',
        handle: 'feed',
        allowed: [{ plugin: 'item', type: 'addItem' }],
      }),
      dbPath,
    })
    const sender = await openSender({
      dbPath,
      plugins: { item: itemPluginDef },
    })
    disposes.push(() => sender.close())
    const send = (n: number) =>
      sender.send([
        {
          plugin: 'item',
          type: 'addItem',
          body: { id: `i${n}`, name: `n${n}` },
        },
      ])
    await send(1)
    await vi.waitFor(
      async () =>
        expect(await plugins.item.core.getItemNames()).toStrictEqual(['n1']),
      { timeout: 10_000 }
    )
    relay.block(true)
    relay.cut()
    await send(2)
    await send(3)
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await send(4)
    relay.block(false)
    await vi.waitFor(
      () =>
        expect(missed).toStrictEqual([{ reason: 'gap', fromSeq: 2, toSeq: 3 }]),
      { timeout: 15_000 }
    )
  }, 30_000)
})
