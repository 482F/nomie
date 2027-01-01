import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { parseQuery, toSearchTree } from '@nomie/client-core/query-language.ts'
import type {
  ConnectedTerminal,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { formatAnchor } from '@nomie/client-web/src/ui/chat/anchor.ts'
import { messagesQuery } from '@nomie/client-web/src/ui/chat/ui.ts'
import {
  aroundSize,
  maxItems,
  newCountCap,
  pageSize,
  useTimeline,
  type Timeline,
} from '@nomie/client-web/src/ui/chat/use-timeline.ts'
import { provideWorkspaceId } from '@nomie/client-web/src/workspace/use-workspace.ts'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { defineComponent, h, shallowRef, type ShallowRef } from 'vue'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../../../helper/c2c.ts'
import { setupTerminal, unreachableSettings } from '../../../helper/terminal.ts'
import { mountComponent } from '../../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48710)
})
afterAll(() => server.close())

async function setup() {
  const setupped = await setupTerminal()
  disposes.push(setupped.dispose)
  return setupped
}

/**
 * 端末の層の項目を開き、その識別子を provide した部品の子で `useTimeline()` を呼ぶ。
 * `at` は URL の `at` の代わり (書いた値は `writes` に残し、`at` に入れる。router.replace と同じ)。`q` は検索の文字列
 */
function mountTimeline(
  terminal: ConnectedTerminal,
  id: string,
  at: ShallowRef<string> = shallowRef(''),
  writes: string[] = [],
  q = messagesQuery
) {
  const parsed = parseQuery(q)
  if (!parsed.succeeded) {
    throw new Error(`cannot parse ${q}`)
  }
  const { tree } = toSearchTree(parsed.query)
  let timeline: Timeline | undefined
  const Child = defineComponent({
    setup() {
      timeline = useTimeline(
        tree,
        () => at.value,
        (value) => {
          writes.push(value)
          at.value = value
        }
      )
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideWorkspaceId(id)
      return () => h(Child)
    },
  })
  const mounted = mountComponent(Parent, { terminal })
  disposes.push(mounted.unmount)
  expect(mounted.errors).toEqual([])
  return timeline!
}

function messageOf(handle: WorkspaceHandle) {
  const selected = handle.select(builtinPluginDefs)
  if (!selected) {
    throw new Error('the builtin plugins are not loaded')
  }
  return selected.plugins.message
}

/** 本文を `prefix-0` から順に `count` 件投稿する */
async function postMany(handle: WorkspaceHandle, count: number, prefix = 'm') {
  const message = messageOf(handle)
  for (let i = 0; i < count; i++) {
    await message.operator.post(`${prefix}-${i}`, [], null)
  }
}

function texts(timeline: Timeline) {
  return (timeline.latest.value?.items ?? []).map(
    ({ message, record }) => message?.text ?? record.type
  )
}

/** すべての件の本文を timeline の順 (作成時刻, ID) で返す (同じミリ秒の投稿の順は ID で決まり、投稿した順とは限らない) */
async function allTexts(handle: WorkspaceHandle) {
  const views = await messageOf(handle).core.getTimeline({ limit: 10000 })
  return views.map((view) => view.text)
}

/** message の `at` の値 (件の識別) */
function messageAnchor(id: string) {
  return formatAnchor('messages', id)
}

/** 結果が条件を満たすまで待つ */
async function waitFor(timeline: Timeline, condition: () => boolean) {
  await vi.waitFor(
    () => {
      if (!condition()) {
        throw new Error(
          `not yet: ${JSON.stringify({ texts: texts(timeline), page: timeline.latest.value && { ...timeline.latest.value, items: undefined }, mode: timeline.mode.value })}`
        )
      }
    },
    { timeout: 10000, interval: 10 }
  )
}

describe('timeline の読む形 (useTimeline)', () => {
  test('開くと最新の 50 件を古い順に読み、古い件があるかを返す。件数を増やすと、古い件が無くなるまで読む', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    await postMany(handle, pageSize + 10)
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)

    await waitFor(timeline, () => texts(timeline).length === pageSize)
    expect(texts(timeline)).toEqual(all.slice(10, pageSize + 10))
    expect(timeline.latest.value).toMatchObject({ hasOlder: true, newCount: 0 })
    expect(timeline.following.value).toBe(true)

    timeline.growLatest()
    await waitFor(timeline, () => texts(timeline).length === pageSize + 10)
    expect(texts(timeline)).toEqual(all.slice(0, pageSize + 10))
    expect(timeline.latest.value?.hasOlder).toBe(false)

    // 古い件が無ければ増やさない
    const mode = timeline.mode.value
    timeline.growLatest()
    expect(timeline.mode.value).toBe(mode)
  })

  test('追従している間は、加わった件を描く。止めると表示中の範囲の後を描かずに新着として数え、新着を見せると追従に戻る', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    await postMany(handle, 3)
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === 3)

    await postMany(handle, 1, 'following')
    await waitFor(timeline, () => texts(timeline).length === 4)
    expect(texts(timeline).at(-1)).toBe('following-0')

    timeline.setFollowing(false)
    expect(timeline.following.value).toBe(false)
    await postMany(handle, 2, 'new')
    await waitFor(timeline, () => timeline.latest.value?.newCount === 2)
    expect(texts(timeline)).toEqual([...all.slice(0, 3), 'following-0'])

    // 新着は 100 件で数えるのを打ち切る
    await postMany(handle, newCountCap, 'more')
    await waitFor(
      timeline,
      () => timeline.latest.value?.newCount === newCountCap
    )

    timeline.showLatest()
    expect(timeline.following.value).toBe(true)
    await waitFor(
      timeline,
      () => texts(timeline).at(-1)?.startsWith('more-') ?? false
    )
    expect(texts(timeline)).toHaveLength(pageSize)
    expect(timeline.latest.value?.newCount).toBe(0)
  })

  test('止めている間は、上端で前の 50 件を読み足す。古い件が無くなれば読み足さない', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    await postMany(handle, pageSize * 2 + 20)
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === pageSize)

    // 追従している間は読み足さない (上端は、スクロールできる要素でしか起きない)
    await timeline.loadOlder()
    expect(texts(timeline)).toHaveLength(pageSize)

    timeline.setFollowing(false)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await timeline.loadOlder()
    await waitFor(timeline, () => texts(timeline).length === pageSize * 2)
    expect(texts(timeline)).toEqual(all.slice(20, pageSize * 2 + 20))
    expect(timeline.latest.value?.hasOlder).toBe(true)

    await timeline.loadOlder()
    await waitFor(timeline, () => texts(timeline).length === pageSize * 2 + 20)
    expect(timeline.latest.value?.hasOlder).toBe(false)
    expect(timeline.latest.value?.newCount).toBe(0)
  })

  test('読み足しの間に追従へ戻れば、届いた結果を捨てる', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    await postMany(handle, pageSize + 5)
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === pageSize)
    timeline.setFollowing(false)
    await waitFor(timeline, () => timeline.latest.value?.hasOlder === true)

    const loading = timeline.loadOlder()
    expect(timeline.loadingOlder.value).toBe(true)
    timeline.showLatest()
    expect(timeline.loadingOlder.value).toBe(false)
    await loading

    expect(timeline.mode.value).toEqual({ kind: 'following', size: pageSize })
    await waitFor(timeline, () => texts(timeline).length === pageSize)
    expect(texts(timeline)).toEqual(all.slice(5, pageSize + 5))
  })

  test(`表示は ${maxItems} 件までで、読み足しで超えたら新しい側を描かずに新着として数える`, async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    const total = maxItems + pageSize + 10
    await postMany(handle, total)
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === pageSize)
    timeline.setFollowing(false)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')

    for (
      let count = pageSize * 2;
      count <= maxItems + pageSize;
      count += pageSize
    ) {
      await timeline.loadOlder()
      // 上限を超えたら、読み足した古い側を残し、新しい側を落とす
      const start = total - count
      const expected = all.slice(start, start + Math.min(count, maxItems))
      await waitFor(timeline, () => texts(timeline).join() === expected.join())
    }

    // 最新の 50 件から 550 件まで読み足したので、新しい側の 50 件を落とし、新着に数える
    expect(texts(timeline)).toEqual(all.slice(10, maxItems + 10))
    expect(timeline.latest.value).toMatchObject({
      hasOlder: true,
      newCount: Math.min(total - maxItems - 10, newCountCap),
    })
  })

  test('後から同期された投稿は、作成時刻が範囲に入れば途中に描いて新着に数えず、表示中の最古より古ければ、また読み足せるようになる', async () => {
    const workspace = createWorkspace(server)
    const other = await workspace.createClient(builtinPluginDefs)
    disposes.push(() => other.disconnect())
    // 中継サーバにワークスペースを作る (別の端末は、その後は接続しないまま投稿する)
    await other.connect()
    other.disconnect()
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 5))

    const { terminal } = await setup()
    const { handle } = await terminal.open(
      workspace.settings,
      builtinPluginDefs
    )
    await vi.waitFor(() =>
      expect(handle.getConnection().status).toBe('connected')
    )
    await other.exposed.message.operator.post('offline-oldest', [], null)
    await sleep()
    await postMany(handle, 1, 'first')
    await sleep()
    await other.exposed.message.operator.post('offline-middle', [], null)
    await sleep()
    await postMany(handle, 1, 'last')

    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === 2)
    expect(timeline.latest.value?.hasOlder).toBe(false)
    timeline.setFollowing(false)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')

    await other.connect()

    await waitFor(timeline, () => texts(timeline).length === 3)
    expect(texts(timeline)).toEqual(['first-0', 'offline-middle', 'last-0'])
    await waitFor(timeline, () => timeline.latest.value?.hasOlder === true)
    expect(timeline.latest.value?.newCount).toBe(0)

    await timeline.loadOlder()
    await waitFor(timeline, () => texts(timeline).length === 4)
    expect(texts(timeline)[0]).toBe('offline-oldest')
    expect(timeline.latest.value?.hasOlder).toBe(false)
  })
  test(`範囲の途中に件が届いて ${maxItems} 件を超えても、新しい側を描かずに新着として数え、古い側を動かさない`, async () => {
    const workspace = createWorkspace(server)
    const other = await workspace.createClient(builtinPluginDefs)
    disposes.push(() => other.disconnect())
    await other.connect()
    other.disconnect()
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 5))

    const { terminal } = await setup()
    const { handle } = await terminal.open(
      workspace.settings,
      builtinPluginDefs
    )
    await vi.waitFor(() =>
      expect(handle.getConnection().status).toBe('connected')
    )
    await postMany(handle, 100, 'a')
    await sleep()
    await other.exposed.message.operator.post('offline-middle', [], null)
    await sleep()
    await postMany(handle, maxItems - 50, 'b')
    const all = await allTexts(handle)
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === pageSize)
    timeline.setFollowing(false)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    while (texts(timeline).length < maxItems) {
      const before = texts(timeline).length
      await timeline.loadOlder()
      await waitFor(timeline, () => before < texts(timeline).length)
    }
    expect(texts(timeline)).toEqual(all.slice(all.length - maxItems))
    expect(timeline.latest.value?.newCount).toBe(0)

    await other.connect()

    await waitFor(timeline, () => texts(timeline).includes('offline-middle'))
    expect(texts(timeline)).toHaveLength(maxItems)
    expect(texts(timeline)[0]).toBe(all[all.length - maxItems])
    expect(texts(timeline).at(-1)).toBe(all.at(-2))
    expect(timeline.latest.value?.newCount).toBe(1)
  })
})

describe('timeline の各件のタグ (useTimeline)', () => {
  /** 描いている件のタグの表示名 (本文 → 表示名の並び) */
  function tagsOf(timeline: Timeline) {
    const page = timeline.latest.value
    return Object.fromEntries(
      (page?.items ?? []).map(({ record, message }) => [
        message?.text ?? record.type,
        (page?.tags[record.id] ?? []).map(({ displayName }) => displayName),
      ])
    )
  }

  test('描く件のタグを名前の順に読み、別の端末の付け外しと表示名の変更で読み直す', async () => {
    const workspace = createWorkspace(server)
    const other = await workspace.createClient(builtinPluginDefs)
    disposes.push(() => other.disconnect())
    await other.connect()

    const { terminal } = await setup()
    const { handle } = await terminal.open(
      workspace.settings,
      builtinPluginDefs
    )
    await vi.waitFor(() =>
      expect(handle.getConnection().status).toBe('connected')
    )
    await messageOf(handle).operator.post(
      'tagged',
      [
        { name: 'todo', displayName: 'todo' },
        { name: 'a', displayName: 'A' },
      ],
      null
    )
    await postMany(handle, 1, 'plain')
    const timeline = mountTimeline(terminal, handle.id)
    await waitFor(timeline, () => texts(timeline).length === 2)
    expect(tagsOf(timeline)).toEqual({ 'tagged': ['A', 'todo'], 'plain-0': [] })

    // 別の端末が、タグの無い件に todo を付ける
    await vi.waitFor(
      async () =>
        expect(
          await other.exposed.message.core.getTimeline({ limit: 10 })
        ).toHaveLength(2),
      { timeout: 10000 }
    )
    const [, plain] = await other.exposed.message.core.getTimeline({
      limit: 10,
    })
    const todoId = (await other.exposed.tag.core.getTagByName('todo'))!.id
    await other.exposed.tag.operator.attach(todoId, plain!.id)
    await waitFor(timeline, () => tagsOf(timeline)['plain-0']?.length === 1)
    expect(tagsOf(timeline)).toEqual({
      'tagged': ['A', 'todo'],
      'plain-0': ['todo'],
    })

    // 別の端末が表示名を変え、外す
    await other.exposed.tag.operator.rename(todoId, 'ToDo')
    await waitFor(timeline, () => tagsOf(timeline)['tagged']?.[1] === 'ToDo')
    await other.exposed.tag.operator.detach(todoId, plain!.id)
    await waitFor(timeline, () => tagsOf(timeline)['plain-0']?.length === 0)
    expect(tagsOf(timeline)).toEqual({ 'tagged': ['A', 'ToDo'], 'plain-0': [] })
  })
})

/** 本文が `text` の件の ID */
async function idOf(handle: WorkspaceHandle, text: string) {
  const views = await messageOf(handle).core.getTimeline({ limit: 10000 })
  const view = views.find((entry) => entry.text === text)
  if (!view) {
    throw new Error(`no message '${text}'`)
  }
  return view.id
}

describe('その件の位置で開く (at)', () => {
  async function open(count: number) {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    await postMany(handle, count)
    return { terminal, handle, all: await allTexts(handle) }
  }

  test(`at の件と前後の ${aroundSize} 件ずつを描いて印を付け、止めた形に移る。描いた最後の件より後は新着に数える`, async () => {
    const { terminal, handle, all } = await open(200)
    const id = await idOf(handle, all[100]!)
    const writes: string[] = []
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(id)),
      writes
    )
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === 51)
    expect(texts(timeline)).toEqual(all.slice(75, 126))
    expect(timeline.latest.value).toMatchObject({
      hasOlder: true,
      newCount: 74,
    })
    expect(timeline.highlighted.value).toBe(messageAnchor(id))
    expect(timeline.missing.value).toBe(false)
    expect(timeline.pendingPlace.value).toBe(messageAnchor(id))
    expect(timeline.mode.value).toMatchObject({ grow: 'older' })
    // 開いただけでは at を書かない
    expect(writes).toEqual([])
    timeline.placed()
    expect(timeline.pendingPlace.value).toBeNull()
  })

  test('削除済みの件は、その位置で開いて「無い」を知らせ、その位置の次の件に合わせる', async () => {
    const { terminal, handle, all } = await open(200)
    const id = await idOf(handle, all[100]!)
    const next = await idOf(handle, all[101]!)
    await messageOf(handle).operator.delete(id)
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(id))
    )
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === 50)
    expect(texts(timeline)).toEqual([
      ...all.slice(75, 100),
      ...all.slice(101, 126),
    ])
    expect(timeline.missing.value).toBe(true)
    expect(timeline.highlighted.value).toBeNull()
    expect(timeline.pendingPlace.value).toBe(messageAnchor(next))
  })

  test('まだ届いていない件は、ID の時刻の位置で開いて「無い」を知らせる', async () => {
    const { terminal, handle, all } = await open(60)
    // 今より後の時刻の ID (届いていない後の投稿)。その前の 25 件を描く
    const future = uuidv7(Date.now() + 60_000)
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(future))
    )
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === aroundSize)
    expect(texts(timeline)).toEqual(all.slice(60 - aroundSize))
    expect(timeline.missing.value).toBe(true)
    expect(timeline.latest.value?.newCount).toBe(0)
  })

  test.each(['tags/nope', 'nope'])(
    '位置の求められない at (%s) は、最新を描いて追従し、「無い」を知らせて at を外す',
    async (value) => {
      const { terminal, handle, all } = await open(60)
      const writes: string[] = []
      const timeline = mountTimeline(
        terminal,
        handle.id,
        shallowRef(value),
        writes
      )
      await waitFor(timeline, () => timeline.following.value)
      await waitFor(timeline, () => texts(timeline).length === pageSize)
      expect(texts(timeline)).toEqual(all.slice(10))
      expect(timeline.missing.value).toBe(true)
      expect(writes).toEqual([''])
    }
  )

  test('止めている間は読んでいる位置を at に書き、自分で書いた at では開き直さない。外から替わった at では開き直す', async () => {
    const { terminal, handle, all } = await open(200)
    const id = await idOf(handle, all[100]!)
    const at = shallowRef(messageAnchor(id))
    const writes: string[] = []
    const timeline = mountTimeline(terminal, handle.id, at, writes)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === 51)
    const mode = timeline.mode.value

    const reading = await idOf(handle, all[110]!)
    timeline.writeAnchor(messageAnchor(reading))
    expect(writes).toEqual([messageAnchor(reading)])
    expect(at.value).toBe(messageAnchor(reading))
    // 同じ値は書かない
    timeline.writeAnchor(messageAnchor(reading))
    expect(writes).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(timeline.mode.value).toBe(mode)
    expect(timeline.highlighted.value).toBe(messageAnchor(id))

    // 外から替わった at (戻る・URL を直す) では開き直す
    const other = await idOf(handle, all[150]!)
    at.value = messageAnchor(other)
    await waitFor(timeline, () => timeline.highlighted.value === at.value)
    await waitFor(timeline, () => texts(timeline)[0] === all[125])
    expect(texts(timeline)).toEqual(all.slice(125, 176))
    expect(writes).toHaveLength(1)

    // 空の at に替われば追従する
    at.value = ''
    await waitFor(timeline, () => timeline.following.value)
    expect(timeline.highlighted.value).toBeNull()
    // 追従している間は書かない
    timeline.writeAnchor(messageAnchor(reading))
    expect(writes).toHaveLength(1)
  })

  test(`止めている間に下端に来たら、後の件が ${pageSize} 件以上なら読み足し、${pageSize} 件未満なら追従に戻って at を外す`, async () => {
    const { terminal, handle, all } = await open(200)
    const id = await idOf(handle, all[100]!)
    const writes: string[] = []
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(id)),
      writes
    )
    await waitFor(timeline, () => timeline.latest.value?.newCount === 74)

    timeline.setFollowing(true)
    await waitFor(timeline, () => texts(timeline).length === 101)
    expect(texts(timeline)).toEqual(all.slice(75, 176))
    expect(timeline.mode.value).toMatchObject({
      kind: 'frozen',
      grow: 'newer',
    })
    expect(timeline.latest.value?.newCount).toBe(24)

    timeline.setFollowing(true)
    expect(timeline.following.value).toBe(true)
    await waitFor(timeline, () => texts(timeline)[0] === all[150])
    expect(texts(timeline)).toEqual(all.slice(150))
    expect(writes).toEqual([''])
  })

  test(`下端で読み足して ${maxItems} 件を超えたら、古い側を描かない (上端でまた読み足せる)`, async () => {
    const total = maxItems + 100
    const { terminal, handle, all } = await open(total)
    const id = await idOf(handle, all[0]!)
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(id))
    )
    await waitFor(timeline, () => texts(timeline).length === aroundSize + 1)
    // 26 件から 50 件ずつ下端で読み足し、526 件で上限を超える
    for (let count = aroundSize + 1; count < maxItems; count += pageSize) {
      timeline.setFollowing(true)
      await waitFor(
        timeline,
        () =>
          texts(timeline).at(-1) === all[Math.min(count + pageSize, total) - 1]
      )
    }
    const last = aroundSize + 1 + pageSize * 10
    expect(texts(timeline)).toEqual(all.slice(last - maxItems, last))
    expect(timeline.latest.value).toMatchObject({
      hasOlder: true,
      newCount: total - last,
    })
  })

  test(`下端で読み足した後に範囲の途中に件が届いて ${maxItems} 件を超えたら、古い側を落とし、読んでいる新しい側を残す`, async () => {
    const workspace = createWorkspace(server)
    const other = await workspace.createClient(builtinPluginDefs)
    disposes.push(() => other.disconnect())
    await other.connect()
    other.disconnect()
    const sleep = () => new Promise((resolve) => setTimeout(resolve, 5))

    const { terminal } = await setup()
    const { handle } = await terminal.open(
      workspace.settings,
      builtinPluginDefs
    )
    await vi.waitFor(() =>
      expect(handle.getConnection().status).toBe('connected')
    )
    await postMany(handle, 100, 'a')
    await sleep()
    await other.exposed.message.operator.post('offline-middle', [], null)
    await sleep()
    await postMany(handle, maxItems + 50, 'b')
    const all = await allTexts(handle)
    const timeline = mountTimeline(
      terminal,
      handle.id,
      shallowRef(messageAnchor(await idOf(handle, all[0]!)))
    )
    await waitFor(timeline, () => texts(timeline).length === aroundSize + 1)
    while (texts(timeline).length < maxItems) {
      const last = texts(timeline).at(-1)
      timeline.setFollowing(true)
      await waitFor(timeline, () => texts(timeline).at(-1) !== last)
    }
    const end = aroundSize + 1 + pageSize * 10
    expect(texts(timeline)).toEqual(all.slice(end - maxItems, end))

    await other.connect()

    await waitFor(timeline, () => texts(timeline).includes('offline-middle'))
    expect(texts(timeline)).toHaveLength(maxItems)
    expect(texts(timeline).at(-1)).toBe(all[end - 1])
    expect(texts(timeline)[0]).toBe(all[end - maxItems + 1])
  })
})

describe('絞り込んだ検索', () => {
  const tagA = [{ name: 'a', displayName: 'a' }]

  /** 偶数番目にタグ a の付いた message を `count` 件投稿して、`q` の timeline を開く口を返す */
  async function open(count: number) {
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    const { plugins } = handle.select(builtinPluginDefs)!
    for (let i = 0; i < count; i++) {
      await plugins.message.operator.post(
        `m-${i}`,
        i % 2 === 0 ? tagA : [],
        null
      )
    }
    const views = await plugins.message.core.getTimeline({ limit: 10000 })
    const tagged = new Set(
      (
        await plugins.tag.core.getTagsByRecordIds(views.map(({ id }) => id))
      ).map(({ recordId }) => recordId)
    )
    return {
      handle,
      plugins,
      views,
      /** タグの付いた件 (timeline の順) */
      matched: views.filter(({ id }) => tagged.has(id)),
      tagId: async () => (await plugins.tag.core.getTagByName('a'))!.id,
      timeline: (q: string, at = '') =>
        mountTimeline(terminal, handle.id, shallowRef(at), [], q),
    }
  }
  const textsIn = (views: { text: string }[]) => views.map(({ text }) => text)

  test('一致する件だけを、最新の 50 件から描き、上端で読み足す。新着も一致する件だけを数える', async () => {
    const { plugins, matched, timeline: mount } = await open(120)
    const timeline = mount('#a')
    await waitFor(timeline, () => texts(timeline).length === pageSize)
    expect(texts(timeline)).toEqual(textsIn(matched.slice(10)))
    expect(timeline.latest.value?.hasOlder).toBe(true)

    timeline.setFollowing(false)
    await timeline.loadOlder()
    await waitFor(timeline, () => texts(timeline).length === 60)
    expect(texts(timeline)).toEqual(textsIn(matched))

    await plugins.message.operator.post('plain', [], null)
    await plugins.message.operator.post('new', tagA, null)
    await waitFor(timeline, () => timeline.latest.value?.newCount === 1)
    timeline.showLatest()
    await waitFor(timeline, () => texts(timeline).at(-1) === 'new')
    expect(texts(timeline)).not.toContain('plain')
  })

  test('止めている間に、範囲の途中の件にタグを付けると間に入り、外すと消える', async () => {
    const context = await open(10)
    const { plugins, views, matched } = context
    const timeline = context.timeline('#a')
    await waitFor(timeline, () => texts(timeline).length === 5)
    timeline.setFollowing(false)
    const tagId = await context.tagId()
    const from = views.indexOf(matched[0]!)
    const to = views.indexOf(matched[4]!)
    const added = views.slice(from, to).find((view) => !matched.includes(view))!
    await plugins.tag.operator.attach(tagId, added.id)
    await plugins.tag.operator.detach(tagId, matched[1]!.id)
    const expected = views.filter(
      (view) =>
        view === added || (matched.includes(view) && view !== matched[1])
    )
    await waitFor(
      timeline,
      () => texts(timeline).join() === textsIn(expected).join()
    )
    expect(timeline.latest.value?.newCount).toBe(0)
  })

  test('止めた範囲の件がすべて一致しなくなった後に下端とみなされたら、後の件が多くても最新に戻る', async () => {
    const context = await open(4)
    const { plugins, matched } = context
    const timeline = context.timeline('#a')
    await waitFor(timeline, () => texts(timeline).length === 2)
    timeline.setFollowing(false)
    for (let i = 0; i < pageSize; i++) {
      await plugins.message.operator.post(`new-${i}`, tagA, null)
    }
    const tagId = await context.tagId()
    for (const { id } of matched) {
      await plugins.tag.operator.detach(tagId, id)
    }
    await waitFor(timeline, () => texts(timeline).length === 0)
    expect(timeline.latest.value?.newCount).toBe(pageSize)

    timeline.setFollowing(true)
    expect(timeline.following.value).toBe(true)
    await waitFor(timeline, () => texts(timeline).length === pageSize)
  })

  test('検索に一致しない件の at は、その位置で開いて「無い」を知らせる', async () => {
    const context = await open(200)
    const { views, matched } = context
    const index = views.findIndex(
      (view, i) => 100 <= i && !matched.includes(view)
    )
    const target = views[index]!
    const before = matched.filter((view) => views.indexOf(view) < index)
    const after = matched.filter((view) => index < views.indexOf(view))
    const timeline = context.timeline('#a', messageAnchor(target.id))
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === aroundSize * 2)
    expect(texts(timeline)).toEqual(
      textsIn([...before.slice(-aroundSize), ...after.slice(0, aroundSize)])
    )
    expect(timeline.missing.value).toBe(true)
    expect(timeline.pendingPlace.value).toBe(messageAnchor(after[0]!.id))
  })

  test('空の検索はすべての record の一覧で、message 以外の件は中身を持たない。その件の at でも開ける', async () => {
    const context = await open(2)
    const tagId = await context.tagId()
    const at = formatAnchor('tags', tagId)
    const timeline = context.timeline('', at)
    await waitFor(timeline, () => timeline.mode.value.kind === 'frozen')
    await waitFor(timeline, () => texts(timeline).length === 3)
    expect(texts(timeline).toSorted()).toEqual(['m-0', 'm-1', 'tags'])
    expect(timeline.highlighted.value).toBe(at)
    expect(
      timeline.latest.value?.items.find(({ key }) => key === at)
    ).toMatchObject({ message: null, record: { type: 'tags', id: tagId } })
  })
  test('一致する件が 1 つも無い検索で at を開くと、何も描かずに追従し、「無い」を知らせる', async () => {
    const context = await open(3)
    const timeline = context.timeline(
      '#nothing',
      messageAnchor(context.views[1]!.id)
    )
    await waitFor(timeline, () => timeline.following.value)
    expect(timeline.missing.value).toBe(true)
    await waitFor(timeline, () => timeline.latest.value?.anchor === undefined)
    expect(timeline.latest.value).toMatchObject({
      items: [],
      hasOlder: false,
      newCount: 0,
    })
  })
})
