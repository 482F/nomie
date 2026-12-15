import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import type {
  ConnectedTerminal,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import {
  maxItems,
  newCountCap,
  pageSize,
  useTimeline,
  type Timeline,
} from '@nomie/client-web/src/ui/message/use-timeline.ts'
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
import { defineComponent, h } from 'vue'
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

/** 端末の層の項目を開き、その識別子を provide した部品の子で `useTimeline()` を呼ぶ */
function mountTimeline(terminal: ConnectedTerminal, id: string) {
  let timeline: Timeline | undefined
  const Child = defineComponent({
    setup() {
      timeline = useTimeline()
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
    await message.operator.post(`${prefix}-${i}`, [])
  }
}

function texts(timeline: Timeline) {
  return (timeline.latest.value?.items ?? []).map((m: MessageView) => m.text)
}

/** すべての件の本文を timeline の順 (作成時刻, ID) で返す (同じミリ秒の投稿の順は ID で決まり、投稿した順とは限らない) */
async function allTexts(handle: WorkspaceHandle) {
  const views = await messageOf(handle).core.getTimeline({ limit: 10000 })
  return views.map((view) => view.text)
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
    await other.exposed.message.operator.post('offline-oldest', [])
    await sleep()
    await postMany(handle, 1, 'first')
    await sleep()
    await other.exposed.message.operator.post('offline-middle', [])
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
    await other.exposed.message.operator.post('offline-middle', [])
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
      (page?.items ?? []).map(({ id, text }) => [
        text,
        (page?.tags[id] ?? []).map(({ displayName }) => displayName),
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
    await messageOf(handle).operator.post('tagged', [
      { name: 'todo', displayName: 'todo' },
      { name: 'a', displayName: 'A' },
    ])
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
