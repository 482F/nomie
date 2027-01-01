import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { decodeSenderCredential } from '@nomie/client-core/sender-credential.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  senderFormProblem,
  useSenders,
  type SenderForm,
} from '@nomie/client-web/src/shell/use-senders.ts'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { defineComponent } from 'vue'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../../helper/c2c.ts'
import { itemPluginDef } from '../../helper/plugin.ts'
import { feedPluginDef } from '../../helper/sendable-plugin.ts'
import { setupTerminal, unreachableSettings } from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

const openable = [...Object.values(builtinPluginDefs), itemPluginDef]

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48730)
})
afterAll(() => {
  server.close()
})

const disposes: (() => unknown)[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const dispose of disposes.splice(0).reverse()) {
    await dispose()
  }
})

const addItem = { plugin: 'item', type: 'addItem' }

/** 接続したメンバーの端末を用意する (ログインは呼ぶ側) */
async function open() {
  const workspace = createWorkspace(server)
  const probe = await workspace.joinProbe({})
  disposes.push(() => probe.disconnect())
  const member = await setupTerminal({ plugins: openable })
  disposes.push(member.dispose)
  const { handle } = await member.terminal.open(workspace.settings, {
    item: itemPluginDef,
    sender: senderPluginDef,
    user: userPluginDef,
  })
  await vi.waitFor(
    () => expect(handle.getConnection().status).toBe('connected'),
    { timeout: 10_000 }
  )
  const droppers = async () =>
    (await probe.connection().listDroppers()).map(({ dropperId }) => dropperId)
  return { handle, droppers, terminal: member.terminal }
}

function mountSenders(handle: WorkspaceHandle) {
  let senders: ReturnType<typeof useSenders> | undefined
  const { unmount } = mountComponent(
    defineComponent({
      setup() {
        senders = useSenders(handle)
        return () => null
      },
    })
  )
  disposes.push(unmount)
  return senders!
}

const form = (values: Partial<SenderForm> = {}): SenderForm => ({
  handle: 'feed',
  displayName: 'Feed',
  allowed: [addItem],
  ...values,
})

describe('送り手の画面の振る舞い', () => {
  test('登録すると資格を 1 度だけ持ち、一覧に投函口の登録のある送り手が出る。閉じると資格を捨てる', async () => {
    const { handle, droppers } = await open()
    await handle.login('alice', 'Alice')
    const senders = mountSenders(handle)
    expect(senders.available).toBe(true)
    expect(senders.sendableTypes).toStrictEqual([addItem])
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())
    expect(senders.listing.value!.senders).toStrictEqual([])
    // 取り込めるかは、接続したあとで投函口を確かめてから決まる (知らせは無いので、次の読み直しで写る)
    expect(senders.intake.value).toMatch(/^(unknown|supported)$/)

    expect(await senders.register(form())).toBeNull()
    expect(senders.busy.value).toBe(false)
    await vi.waitFor(() => expect(senders.intake.value).toBe('supported'))
    expect(senders.issued.value?.handle).toBe('feed')
    expect(
      decodeSenderCredential(senders.issued.value!.credential)
    ).toMatchObject({ handle: 'feed', allowed: [addItem] })
    await vi.waitFor(() =>
      expect(senders.listing.value!.senders).toMatchObject([
        { handle: 'feed', displayName: 'Feed', revoked: false, onServer: true },
      ])
    )
    expect(await droppers()).toStrictEqual([
      senders.listing.value!.senders[0]!.senderId,
    ])

    senders.dismissIssued()
    expect(senders.issued.value).toBeNull()
  })

  test('同じ handle の送り手がいれば、送らずに理由を返す。本体が断った登録は、その失敗の文言を返す', async () => {
    const { handle, droppers } = await open()
    await handle.login('alice', 'Alice')
    const senders = mountSenders(handle)
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())
    expect(await senders.register(form())).toBeNull()
    await vi.waitFor(() =>
      expect(senders.listing.value!.senders).toHaveLength(1)
    )
    senders.dismissIssued()

    expect(await senders.register(form())).toBe(
      'この handle はほかの送り手が使っています'
    )
    // 人の handle は画面では分からないので、本体の失敗を返す
    expect(await senders.register(form({ handle: 'alice' }))).toMatch(
      'used by a person'
    )
    expect(senders.issued.value).toBeNull()
    expect(await droppers()).toHaveLength(1)
  })

  test('ほかの口で送り手が増えると読み直し、取り消すと取り消した送り手になって投函口の登録も消える', async () => {
    const { handle, droppers } = await open()
    await handle.login('alice', 'Alice')
    const senders = mountSenders(handle)
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())

    await handle.registerSender(form())
    await vi.waitFor(() =>
      expect(senders.listing.value!.senders).toMatchObject([
        { handle: 'feed', onServer: true },
      ])
    )
    const { senderId } = senders.listing.value!.senders[0]!

    await senders.revoke(senderId)
    expect(senders.error.value).toBeNull()
    expect(senders.listing.value!.senders).toMatchObject([
      { senderId, revoked: true, onServer: false },
    ])
    expect(await droppers()).toStrictEqual([])
  })

  test('取り消しに失敗すると、その文言を出す', async () => {
    const { handle } = await open()
    const senders = mountSenders(handle)
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())
    handle.revokeSender = () => Promise.reject(new Error('refused'))
    await senders.revoke('x')
    expect(senders.error.value).toBe('Error: refused')
    expect(senders.busy.value).toBe(false)
  })

  test('資格をクリップボードに写す。クリップボードが無いか断られれば false', async () => {
    const { handle } = await open()
    await handle.login('alice', 'Alice')
    const senders = mountSenders(handle)
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())
    expect(await senders.copyIssued()).toBe(false)
    expect(await senders.register(form())).toBeNull()

    const written: string[] = []
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: (text: string) => {
          written.push(text)
          return Promise.resolve()
        },
      },
    })
    expect(await senders.copyIssued()).toBe(true)
    expect(written).toStrictEqual([senders.issued.value!.credential])

    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.reject(new Error('denied')) },
    })
    expect(await senders.copyIssued()).toBe(false)
    vi.stubGlobal('navigator', {})
    expect(await senders.copyIssued()).toBe(false)
  })

  test('接続の状態が変わると読み直す (つながっていなければ投函口の登録は分からない)', async () => {
    const { handle, terminal } = await open()
    const senders = mountSenders(handle)
    await vi.waitFor(() =>
      expect(senders.listing.value?.serverOnly).toStrictEqual([])
    )
    await terminal.changeConnection(handle.id, {
      serverUrl: 'ws://localhost:1',
      serverPass: null,
      workspacePass: null,
    })
    await vi.waitFor(() => expect(senders.listing.value?.serverOnly).toBeNull())
  })

  test('外すと、送り手の変化でも接続の変化でも読み直さない', async () => {
    const { handle } = await open()
    await handle.login('alice', 'Alice')
    let calls = 0
    const listSenders = handle.listSenders.bind(handle)
    handle.listSenders = () => {
      calls++
      return listSenders()
    }
    const senders = mountSenders(handle)
    await vi.waitFor(() => expect(senders.listing.value).not.toBeNull())
    disposes.pop()!()
    const before = calls
    await handle.registerSender(form())
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(calls).toBe(before)
    expect(senders.listing.value!.senders).toStrictEqual([])
  })

  test('送ってよい type は、プラグインの名前の順に並べる (開いた定義の順に依らない)', async () => {
    const member = await setupTerminal({
      plugins: [...openable, feedPluginDef],
    })
    disposes.push(member.dispose)
    for (const defs of [
      { item: itemPluginDef, feed: feedPluginDef, sender: senderPluginDef },
      { feed: feedPluginDef, item: itemPluginDef, sender: senderPluginDef },
    ]) {
      const { handle } = await member.terminal.open(unreachableSettings(), defs)
      expect(mountSenders(handle).sendableTypes).toStrictEqual([
        { plugin: 'feed', type: 'addEntry' },
        addItem,
      ])
    }
  })

  test('sender を読み込まないワークスペースでは何も読まない', async () => {
    const member = await setupTerminal({ plugins: [itemPluginDef] })
    disposes.push(member.dispose)
    const { handle } = await member.terminal.open(unreachableSettings(), {
      item: itemPluginDef,
    })
    let called = false
    handle.listSenders = () => {
      called = true
      return Promise.reject(new Error('not loaded'))
    }
    const senders = mountSenders(handle)
    expect(senders.available).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(called).toBe(false)
    expect(senders.listing.value).toBeNull()
  })
})

describe('登録を送る前に分かる理由', () => {
  const context = {
    user: 'alice',
    connected: true,
    intake: 'supported' as const,
    listing: { senders: [], serverOnly: [] },
  }

  test('順に: 取り込めない端末・ログインしていない・つないでいない・handle の規則・type が無い・handle が送り手に使われている', () => {
    expect(senderFormProblem(form(), context)).toBeNull()
    expect(
      senderFormProblem(form(), { ...context, intake: 'unsupported' })
    ).toBe('この端末では投函を取り込めないので、送り手を登録できません')
    expect(senderFormProblem(form(), { ...context, user: null })).toBe(
      'ログインしてから登録してください'
    )
    expect(senderFormProblem(form(), { ...context, connected: false })).toBe(
      'サーバにつないでから登録してください'
    )
    expect(senderFormProblem(form({ handle: 'Feed' }), context)).toMatch(
      'handle は英小文字か数字で始め'
    )
    expect(senderFormProblem(form({ allowed: [] }), context)).toBe(
      '送ってよい type を 1 つ以上選んでください'
    )
    const sender = {
      senderId: 's',
      registered: true,
      publicKey: 'k',
      actor: 'a',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [addItem],
      onServer: true,
    }
    expect(
      senderFormProblem(form(), {
        ...context,
        listing: { senders: [{ ...sender, revoked: false }], serverOnly: [] },
      })
    ).toBe('この handle はほかの送り手が使っています')
    // 取り消した送り手の handle は使える (本体も同じ)
    expect(
      senderFormProblem(form(), {
        ...context,
        listing: { senders: [{ ...sender, revoked: true }], serverOnly: [] },
      })
    ).toBeNull()
  })
})
