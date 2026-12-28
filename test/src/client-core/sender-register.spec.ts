import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { decodeSenderCredential } from '@nomie/client-core/sender-credential.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../helper/c2c.ts'
import { itemPluginDef } from '../helper/plugin.ts'
import {
  createMemoryStorage,
  setupTerminal,
  startTcpRelay,
} from '../helper/terminal.ts'

const openable = [...Object.values(builtinPluginDefs), itemPluginDef]

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48728)
})
afterAll(() => {
  server.close()
})

const disposes: (() => unknown)[] = []
afterEach(async () => {
  for (const dispose of disposes.splice(0).reverse()) {
    await dispose()
  }
})

async function waitStatus(handle: WorkspaceHandle, status: string) {
  await vi.waitFor(() => expect(handle.getConnection().status).toBe(status), {
    timeout: 10_000,
  })
}

const allowed = [{ plugin: 'item', type: 'addItem' }]

/** ログインしたメンバーの端末 1 台と、投函口の登録を読むメンバー (probe) を用意する */
async function setup(options: { viaTcpRelay?: boolean } = {}) {
  const workspace = createWorkspace(server)
  const probe = await workspace.joinProbe({})
  disposes.push(() => probe.disconnect())
  const relay = options.viaTcpRelay ? await startTcpRelay(server.url) : null
  if (relay) {
    disposes.push(() => relay.close())
  }
  const storage = createMemoryStorage()
  const member = await setupTerminal({ plugins: openable, storage })
  disposes.push(member.dispose)
  const settings = relay
    ? {
        ...workspace.settings,
        server: { ...workspace.settings.server, url: relay.url },
      }
    : workspace.settings
  const { handle, plugins } = await member.terminal.open(settings, {
    item: itemPluginDef,
    sender: senderPluginDef,
    user: userPluginDef,
  })
  await waitStatus(handle, 'connected')
  await handle.login('alice', 'Alice')
  const droppers = async () =>
    (await probe.connection().listDroppers()).map(({ dropperId }) => dropperId)
  return { handle, plugins, probe, relay, storage, droppers }
}

describe('送り手を登録する口', () => {
  test('登録して資格を受け取る。送り手の一覧と user の一覧にその handle が現れ、投函口に投函者がある', async () => {
    const s = await setup()
    const credential = await s.handle.registerSender({
      handle: 'feed',
      displayName: 'Feed',
      allowed,
    })
    const decoded = decodeSenderCredential(credential)
    expect(decoded).toMatchObject({ url: server.url, handle: 'feed', allowed })

    const listing = await s.handle.listSenders()
    expect(listing.senders).toHaveLength(1)
    expect(listing.senders[0]).toMatchObject({
      registered: true,
      handle: 'feed',
      displayName: 'Feed',
      actor: decoded.actor,
      allowed,
      revoked: false,
      onServer: true,
    })
    expect(listing.serverOnly).toStrictEqual([])
    expect(await s.droppers()).toStrictEqual([listing.senders[0]!.senderId])
    expect(await s.plugins.user.core.getUser('feed')).toMatchObject({
      handle: 'feed',
      displayName: 'Feed',
    })
  })

  test('ログインしていない・handle が規則に合わないか人に使われている・送ってよいと宣言されていない type は、何も登録せずに失敗する', async () => {
    const s = await setup()
    await expect(
      s.handle.registerSender({ handle: 'Feed', displayName: 'Feed', allowed })
    ).rejects.toThrow('invalid handle')
    await expect(
      s.handle.registerSender({ handle: 'alice', displayName: 'A', allowed })
    ).rejects.toThrow('used by a person')
    await expect(
      s.handle.registerSender({
        handle: 'feed',
        displayName: 'Feed',
        allowed: [{ plugin: 'item', type: 'addNote' }],
      })
    ).rejects.toThrow('not declared as sendable')
    await expect(
      s.handle.registerSender({
        handle: 'feed',
        displayName: 'Feed',
        allowed: [],
      })
    ).rejects.toThrow('at least one type')
    await s.handle.logout()
    await expect(
      s.handle.registerSender({ handle: 'feed', displayName: 'Feed', allowed })
    ).rejects.toThrow('log in')

    expect((await s.handle.listSenders()).senders).toStrictEqual([])
    expect(await s.droppers()).toStrictEqual([])
  })

  test('取り消さずに同じ handle で登録すると失敗し、取り消したあとは使い回せる (user.register は新しく記録しない)', async () => {
    const s = await setup()
    await s.handle.registerSender({
      handle: 'rss',
      displayName: 'RSS',
      allowed,
    })
    await expect(
      s.handle.registerSender({ handle: 'rss', displayName: 'RSS', allowed })
    ).rejects.toThrow('used by another sender')
    const [first] = (await s.handle.listSenders()).senders
    await s.handle.revokeSender(first!.senderId)
    expect(await s.droppers()).toStrictEqual([])

    const credential = await s.handle.registerSender({
      handle: 'rss',
      displayName: 'RSS 2',
      allowed,
    })
    expect(decodeSenderCredential(credential).handle).toBe('rss')
    const listing = await s.handle.listSenders()
    expect(
      listing.senders.map(({ handle, revoked }) => ({ handle, revoked }))
    ).toHaveLength(2)
    expect(listing.senders.filter(({ revoked }) => !revoked)).toHaveLength(1)
    // 表示名は最初の登録のまま (user.register を記録し直していない)
    expect(await s.plugins.user.core.getUser('rss')).toMatchObject({
      displayName: 'RSS',
    })
  })

  test('user.register の記録が失敗すると、登録は失敗し、送り手は取り消し済みになり、投函口からも取り消される', async () => {
    const s = await setup()
    s.storage.failsStatementIn = (db, _, sql) =>
      db === 'workspace' && /INSERT[^]*users/i.test(sql)
    await expect(
      s.handle.registerSender({ handle: 'feed', displayName: 'Feed', allowed })
    ).rejects.toThrow()
    s.storage.failsStatementIn = () => false

    const listing = await s.handle.listSenders()
    expect(listing.senders.map(({ revoked }) => revoked)).toStrictEqual([true])
    expect(listing.senders[0]?.onServer).toBe(false)
    expect(await s.droppers()).toStrictEqual([])
  })

  test('接続していない間に取り消すと、接続したあとで投函口からその投函者が取り消される', async () => {
    const s = await setup({ viaTcpRelay: true })
    await s.handle.registerSender({
      handle: 'feed',
      displayName: 'Feed',
      allowed,
    })
    const [sender] = (await s.handle.listSenders()).senders
    // 取り消さない送り手は、後追いで消さない
    await s.handle.registerSender({
      handle: 'news',
      displayName: 'News',
      allowed,
    })
    const kept = (await s.handle.listSenders()).senders.find(
      ({ handle }) => handle === 'news'
    )!
    s.relay!.block(true)
    s.relay!.cut()
    await waitStatus(s.handle, 'failed')
    await expect(
      s.handle.registerSender({ handle: 'late', displayName: 'Late', allowed })
    ).rejects.toThrow('connect to the server')

    await s.handle.revokeSender(sender!.senderId)
    expect(
      (await s.handle.listSenders()).senders.find(
        ({ senderId }) => senderId === sender!.senderId
      )
    ).toMatchObject({
      revoked: true,
      onServer: null,
    })
    expect((await s.droppers()).toSorted()).toStrictEqual(
      [sender!.senderId, kept.senderId].toSorted()
    )

    s.relay!.block(false)
    await vi.waitFor(
      async () => expect(await s.droppers()).toStrictEqual([kept.senderId]),
      { timeout: 15_000 }
    )
    // 後追いが終わったあとも、取り消さない送り手は残る (一時的に [kept] に見えるだけでないこと)
    await vi.waitFor(
      async () =>
        expect(
          (await s.handle.listSenders()).senders.find(
            ({ senderId }) => senderId === sender!.senderId
          )?.onServer
        ).toBe(false),
      { timeout: 15_000 }
    )
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await s.droppers()).toStrictEqual([kept.senderId])
  })

  test('ほかの送り手がいても別の handle なら登録でき、人の handle は使えない', async () => {
    const s = await setup()
    await s.handle.registerSender({
      handle: 'feed',
      displayName: 'Feed',
      allowed,
    })
    await s.handle.registerSender({
      handle: 'news',
      displayName: 'News',
      allowed,
    })
    await expect(
      s.handle.registerSender({ handle: 'alice', displayName: 'A', allowed })
    ).rejects.toThrow('used by a person')
    expect(
      (await s.handle.listSenders()).senders
        .map(({ handle }) => handle)
        .toSorted()
    ).toStrictEqual(['feed', 'news'])
  })

  test('sender.register の記録が失敗すると、登録は失敗し、送り手の一覧に何も残らず、投函口からも取り消される', async () => {
    const s = await setup()
    // 最初の sender.register の書き込みだけを失敗させる (取り消しの書き込みは通す)
    let failed = false
    s.storage.failsStatementIn = (db, _, sql) => {
      if (!failed && db === 'workspace' && /INSERT[^]*senders/i.test(sql)) {
        failed = true
        return true
      }
      return false
    }
    await expect(
      s.handle.registerSender({ handle: 'feed', displayName: 'Feed', allowed })
    ).rejects.toThrow()
    s.storage.failsStatementIn = () => false
    expect((await s.handle.listSenders()).senders).toStrictEqual([])
    expect(await s.droppers()).toStrictEqual([])
    expect(await s.plugins.user.core.getUser('feed')).toBeNull()
  })

  test('投函口にあって送り手の一覧に無い投函者も返す', async () => {
    const s = await setup()
    const dropper = await s.probe.connection().registerDropper()
    const listing = await s.handle.listSenders()
    expect(listing.senders).toStrictEqual([])
    expect(listing.serverOnly).toStrictEqual([
      { dropperId: dropper.dropperId, registeredAt: expect.any(Number) },
    ])
  })
})
