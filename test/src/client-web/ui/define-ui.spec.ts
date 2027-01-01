import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import {
  messages,
  messageVersions,
} from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { createShellRouter } from '@nomie/client-web/src/shell/router.ts'
import {
  defineUi,
  WorkspaceNotReadyError,
} from '@nomie/client-web/src/ui/define-ui.ts'
import { provideWorkspaceId } from '@nomie/client-web/src/workspace/use-workspace.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  defineComponent,
  h,
  nextTick,
  shallowRef,
  type Plugin,
  type ShallowRef,
} from 'vue'
import { createMemoryHistory } from 'vue-router'
import { setupTerminal, unreachableSettings } from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup() {
  const setupped = await setupTerminal()
  disposes.push(setupped.dispose)
  return setupped
}

const testUi = defineUi()
  .name('test')
  .plugins({ tag: tagPluginDef })
  .screens({ list: { params: ['q', 'page'] }, other: { params: [] } })
  .define()

/** 識別子を provide した部品の子で `use` を呼び、その結果を返す */
function mountUsing<T>(
  terminal: ConnectedTerminal,
  id: Readonly<ShallowRef<string | null>>,
  use: () => T,
  plugins: readonly Plugin[] = []
) {
  let result: T | undefined
  const Child = defineComponent({
    setup() {
      result = use()
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideWorkspaceId(() => id.value)
      return () => h(Child)
    },
  })
  const mounted = mountComponent(Parent, { terminal, plugins })
  disposes.push(mounted.unmount)
  return { ...mounted, result: result! }
}

describe('UI プラグインの宣言 (defineUi)', () => {
  test('画面の行き先は、UI プラグインの名前・画面の名前・引数の query にする', () => {
    expect(testUi.target('list', { q: 'x', page: '2' })).toEqual({
      ui: 'test',
      screen: 'list',
      query: { q: 'x', page: '2' },
    })
  })

  test('画面の行き先は、空の引数を query に入れない', () => {
    expect(testUi.target('list', { q: 'x', page: '' })).toEqual({
      ui: 'test',
      screen: 'list',
      query: { q: 'x' },
    })
  })

  test('implement は、名前と定義の組と画面の部品を外枠に渡す形にする', () => {
    const List = defineComponent({ render: () => null })
    const Other = defineComponent({ render: () => null })
    const plugin = testUi.implement({ list: List, other: Other })
    expect(plugin).toEqual({
      name: 'test',
      plugins: { tag: tagPluginDef },
      components: { list: List, other: Other },
    })
  })
})

describe('宣言の composable', () => {
  test('usePlugins は今のワークスペースの公開面を返し、識別子の替わりに追従し、読み込み済みでなければ読んだときに例外', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const b = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    await a.plugins.tag.operator.saveTag('only-a', 'red')
    const id = shallowRef<string | null>(a.handle.id)
    const { result: plugins, errors } = mountUsing(terminal, id, () =>
      testUi.usePlugins()
    )
    expect(errors).toEqual([])

    expect(await plugins.value.tag.core.getTagByName('only-a')).not.toBeNull()
    id.value = b.handle.id
    await nextTick()
    expect(await plugins.value.tag.core.getTagByName('only-a')).toBeNull()

    id.value = null
    await nextTick()
    expect(() => plugins.value).toThrow(WorkspaceNotReadyError)
    // 読み直しても例外を投げる (前の結果を返さない)
    expect(() => plugins.value).toThrow(
      'the workspace of the UI plugin test is not ready: none'
    )
  })

  test('useWatch は変化で読み直し、引数とワークスペースの替わりで購読し直し、部品が外れたら止める', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const b = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    await b.plugins.tag.operator.saveTag('todo', 'blue')
    const id = shallowRef<string | null>(a.handle.id)
    const name = shallowRef('todo')
    const read = vi.fn(async ({ tag }, tagName: string) => {
      const found = await tag.core.getTagByName(tagName)
      return found?.color ?? null
    })
    const { result: state, unmount } = mountUsing(terminal, id, () =>
      testUi.useWatch(() => name.value, read)
    )
    await vi.waitFor(() =>
      expect(state.value).toEqual({ status: 'ready', value: null })
    )

    // 変化で読み直す
    await a.plugins.tag.operator.saveTag('todo', 'red')
    await vi.waitFor(() =>
      expect(state.value).toEqual({ status: 'ready', value: 'red' })
    )

    // 引数の替わりで購読し直す (前の結果は次の結果まで残す)
    name.value = 'done'
    await nextTick()
    expect(state.value).toEqual({ status: 'ready', value: 'red' })
    await vi.waitFor(() =>
      expect(state.value).toEqual({ status: 'ready', value: null })
    )

    // ワークスペースの替わりで購読し直す
    name.value = 'todo'
    id.value = b.handle.id
    await vi.waitFor(() =>
      expect(state.value).toEqual({ status: 'ready', value: 'blue' })
    )

    // 読み込み済みでなければ失敗にする
    id.value = null
    await nextTick()
    expect(state.value).toMatchObject({
      status: 'error',
      error: { name: 'WorkspaceNotReadyError', status: 'none' },
    })

    // 外れたら止める (変化があっても読まない)
    id.value = b.handle.id
    await vi.waitFor(() =>
      expect(state.value).toEqual({ status: 'ready', value: 'blue' })
    )
    unmount()
    const calls = read.mock.calls.length
    await b.plugins.tag.operator.saveTag('todo', 'green')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(read.mock.calls.length).toBe(calls)
  })

  test('useWatch の中の検索は、宣言していないプラグインの変化でも読み直す。useSearch は今のワークスペースで検索し、読み込み済みでなければ読んだときに例外', async () => {
    const { terminal } = await setup()
    const defs = { tag: tagPluginDef, message: messagePluginDef }
    const { handle, plugins } = await terminal.open(unreachableSettings(), defs)
    const id = shallowRef<string | null>(handle.id)
    const tree = { connection: 'and' as const, children: [] }
    const { result } = mountUsing(terminal, id, () => ({
      search: testUi.useSearch(),
      count: testUi.useWatch(
        async (_p, { search }) =>
          (await search(tree, { limit: 10 })).records.length
      ),
      withSource: testUi.useWatch(
        () => 1,
        async (_p, limit, { search }) =>
          (await search(tree, { limit })).records.length
      ),
    }))
    const ready = (value: number) => ({ status: 'ready', value })
    await vi.waitFor(() => expect(result.count.value).toEqual(ready(0)))

    await plugins.message.operator.post('one', [], null)
    await plugins.message.operator.post('two', [], null)

    await vi.waitFor(() => expect(result.count.value).toEqual(ready(2)))
    await vi.waitFor(() => expect(result.withSource.value).toEqual(ready(1)))
    const { records } = await result.search.value(tree, { limit: 10 })
    expect(records.map(({ type }) => type)).toEqual(['messages', 'messages'])

    id.value = null
    await nextTick()
    expect(() => result.search.value).toThrow(WorkspaceNotReadyError)
  })

  test('useBlobs は今のワークスペースの中身の口で、入れた中身を読み返せ、読み込み済みでなければ読んだときに例外', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const b = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const id = shallowRef<string | null>(a.handle.id)
    const { result: blobs } = mountUsing(terminal, id, () => testUi.useBlobs())
    const bytes = new TextEncoder().encode('a song')
    const { blob, size } = await blobs.value.import(new Blob([bytes]))
    expect(size).toBe(bytes.length)
    const read = await blobs.value.open(blob)
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(bytes)

    id.value = b.handle.id
    await nextTick()
    expect(await blobs.value.states([blob])).toEqual(
      await b.handle.blobs.states([blob])
    )
    expect(await blobs.value.states([blob])).not.toEqual(
      await a.handle.blobs.states([blob])
    )
    id.value = null
    await nextTick()
    expect(() => blobs.value).toThrow(WorkspaceNotReadyError)
  })

  test('useCurrentUser は今のワークスペースのログイン中のユーザに追従する', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    const b = await terminal.open(unreachableSettings(), { tag: tagPluginDef })
    await b.handle.login('bob', 'Bob')
    const id = shallowRef<string | null>(a.handle.id)
    const { result: user } = mountUsing(terminal, id, () =>
      testUi.useCurrentUser()
    )
    expect(user.value).toBeNull()

    await a.handle.login('alice', 'Alice')
    await vi.waitFor(() => expect(user.value).toBe('alice'))
    id.value = b.handle.id
    await nextTick()
    expect(user.value).toBe('bob')
    id.value = null
    await nextTick()
    expect(user.value).toBeNull()
  })

  test('useParams は今の URL の画面の引数を返し (無ければ空文字列、重なれば最初)、別の画面の URL では読んだときに例外', async () => {
    const { terminal } = await setup()
    const router = createShellRouter(createMemoryHistory())
    await router.push('/w/a:1/ws1/test/list?q=x&q=y')
    const { result: params, errors } = mountUsing(
      terminal,
      shallowRef(null),
      () => testUi.useParams('list'),
      [router]
    )
    await router.isReady()
    expect(errors).toEqual([])
    expect(params.value).toEqual({ q: 'x', page: '' })

    await router.push('/w/a:1/ws1/test/list?page=3')
    expect(params.value).toEqual({ q: '', page: '3' })

    await router.push('/w/a:1/ws1/test/other')
    expect(() => params.value).toThrow(
      'the current route is not the screen list of the UI plugin test'
    )
    // 読み直しても例外を投げる (前の結果を返さない)
    expect(() => params.value).toThrow(
      'the current route is not the screen list of the UI plugin test'
    )
  })

  test('useLink は今の route のワークスペースの中の画面と 1 件への route を作る。1 件にできない表は型で渡せない', async () => {
    const { terminal } = await setup()
    const router = createShellRouter(createMemoryHistory())
    await router.push('/w/a:1/ws1/test/list?q=x')
    const { result: link, errors } = mountUsing(
      terminal,
      shallowRef(null),
      () => testUi.useLink(),
      [router]
    )
    await router.isReady()
    expect(errors).toEqual([])
    expect(
      router.resolve(link.screen(testUi.target('other', {}))).fullPath
    ).toBe('/w/a:1/ws1/test/other')
    expect(router.resolve(link.record(messages, 'm1')).fullPath).toBe(
      '/w/a:1/ws1/r/messages/m1'
    )
    // @ts-expect-error プラグインの定義は表でない
    link.record(messagePluginDef, 'x')
    // @ts-expect-error 版の表は 1 件にできない
    link.record(messageVersions, 'x')
  })
})
