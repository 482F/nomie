import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import {
  findAnchor,
  restoreAnchor,
} from '@nomie/client-web/src/ui/chat/use-timeline-scroll.ts'
import TagChip from '@nomie/client-web/src/ui/chat/TagChip.vue'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tags } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { createShellRouter } from '@nomie/client-web/src/shell/router.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../../helper/dom.ts'

/*
 * timeline の画面。happy-dom は配置をしない (寸法がどれも 0) ので、スクロールの振る舞いは、
 * 一覧の要素の寸法と各件の位置を差し替えて (各件の高さ 20px、見える高さ 100px) 確かめる
 */

const itemHeight = 20

/** 一覧の要素と各件の寸法を差し替える (各件の高さは `itemHeight`、一覧の見える高さは `viewHeight`) */
function stubLayout(viewHeight = 100) {
  const scrollTops = new WeakMap<Element, number>()
  const isList = (element: Element) =>
    element.classList.contains('timeline-list')
  const itemsOf = (list: Element) =>
    Array.from(list.querySelectorAll('[data-record-key]'))
  const scrollHeightOf = (list: Element) => itemsOf(list).length * itemHeight
  const proto = HTMLElement.prototype
  vi.spyOn(proto, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return isList(this) ? scrollHeightOf(this) : 0
  })
  vi.spyOn(proto, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return isList(this) ? viewHeight : 0
  })
  vi.spyOn(proto, 'scrollTop', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return scrollTops.get(this) ?? 0
  })
  vi.spyOn(proto, 'scrollTop', 'set').mockImplementation(function (
    this: HTMLElement,
    value: number
  ) {
    const max = isList(this)
      ? Math.max(scrollHeightOf(this) - viewHeight, 0)
      : 0
    scrollTops.set(this, Math.min(Math.max(value, 0), max))
  })
  vi.spyOn(proto, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const list = this.closest('.timeline-list')
    let top = 0
    if (list && list !== this) {
      const index = itemsOf(list).indexOf(this)
      top = index * itemHeight - (scrollTops.get(list) ?? 0)
    }
    const height = list === this ? viewHeight : itemHeight
    return DOMRect.fromRect({ x: 0, y: top, width: 100, height })
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

async function openWorkspace(relayPort?: number) {
  const host = await startHost(relayPort ? { relayPort } : {})
  const terminal = await host.terminal
  const settings = {
    server: { url: 'ws://localhost:1', pass: 'pass' },
    workspace: { name: 'ws1', pass: 'pass' },
  }
  const opened = await terminal.open(settings, appPluginDefs)
  return { host, ...opened, base: '/w/localhost:1/ws1' }
}

async function postMany(
  message: Awaited<ReturnType<typeof openWorkspace>>['plugins']['message'],
  count: number,
  prefix = 'm'
) {
  for (let i = 0; i < count; i++) {
    await message.operator.post(`${prefix}-${i}`, [])
  }
}

function itemTexts(wrapper: VueWrapper) {
  return wrapper.findAll('.timeline-item .text').map((p) => p.text())
}

function list(wrapper: VueWrapper) {
  return wrapper.find('.timeline-list').element as HTMLElement
}

async function scrollTo(wrapper: VueWrapper, top: number) {
  list(wrapper).scrollTop = top
  await wrapper.find('.timeline-list').trigger('scroll')
}

describe('timeline の画面', () => {
  test('各件に投稿者 (無ければ「名前なし」)・作成時刻・改行を保った本文・編集済みの印を出す', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await plugins.message.operator.post('anonymous\nline 2', [])
    await handle.login('alice', 'Alice')
    await plugins.message.operator.post('by alice', [])
    const [, edited] = await plugins.message.core.getTimeline({ limit: 2 })
    await plugins.message.operator.edit(edited!.id, edited!.heads, 'edited')
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.findAll('.timeline-item').length === 2)

    const [first, second] = wrapper.findAll('.timeline-item')
    expect(first!.find('.author').text()).toBe('名前なし')
    expect(first!.find('.text').element.textContent).toBe('anonymous\nline 2')
    expect(first!.find('time').attributes('datetime')).toMatch(/^\d{4}-/)
    expect(first!.find('.edited').exists()).toBe(false)
    expect(second!.find('.author').text()).toBe('alice')
    expect(second!.find('.text').text()).toBe('edited')
    expect(second!.find('.edited').exists()).toBe(true)
  })

  test('ログインしていなければ「ログインして投稿」を出し、ログインすると投稿欄を出す。Ctrl/Cmd+Enter で送り、Enter だけや変換中は送らない', async () => {
    const { host, handle, base } = await openWorkspace()
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.login-to-post').exists())
    expect(wrapper.find('.login-to-post').text()).toBe('ログインして投稿')
    expect(wrapper.find('.post-form').exists()).toBe(false)

    await handle.login('alice', 'Alice')
    await waitUntil(() => wrapper.find('.post-form').exists())
    const textarea = wrapper.find('.post-form textarea')
    const button = wrapper.find('.post-form button[type="submit"]')
    expect(button.attributes('disabled')).toBeDefined()

    await textarea.setValue('first\nsecond')
    expect(button.attributes('disabled')).toBeUndefined()
    await textarea.trigger('keydown', { key: 'Enter' })
    await textarea.trigger('keydown', {
      key: 'Enter',
      ctrlKey: true,
      isComposing: true,
    })
    await textarea.trigger('keydown', {
      key: 'Enter',
      ctrlKey: true,
      keyCode: 229,
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(itemTexts(wrapper)).toEqual([])

    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => itemTexts(wrapper).length === 1)
    expect(itemTexts(wrapper)).toEqual(['first\nsecond'])
    expect((textarea.element as HTMLTextAreaElement).value).toBe('')

    await textarea.setValue('third')
    await textarea.trigger('keydown', { key: 'Enter', metaKey: true })
    await waitUntil(() => itemTexts(wrapper).length === 2)
    expect(itemTexts(wrapper)[1]).toBe('third')
  })

  test('タグの入力欄の Enter で 1 つずつ確定し (同じ名前・空になるもの・変換中は足さない)、送ると打ちかけも付けて、件に #表示名 を名前の順に出す', async () => {
    const { host, handle, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.post-form').exists())
    const textarea = wrapper.find('.post-form textarea')
    const tagInput = wrapper.find('.post-form input[name="tag"]')
    const chips = () =>
      wrapper.findAll('.post-tag-name').map((span) => span.text())
    const commit = async (value: string) => {
      await tagInput.setValue(value)
      await tagInput.trigger('keydown', { key: 'Enter' })
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    await textarea.setValue('with tags')
    await commit('#ToDo')
    expect(chips()).toEqual(['#ToDo'])
    await commit('買い物 リスト')
    await commit('todo')
    await commit('#\u200b')
    expect(chips()).toEqual(['#ToDo', '#買い物 リスト'])
    expect((tagInput.element as HTMLInputElement).value).toBe('')

    // 変換中の Enter (isComposing と keyCode 229) は確定も送りもしない
    await tagInput.setValue('仕事')
    await tagInput.trigger('keydown', { key: 'Enter', isComposing: true })
    await tagInput.trigger('keydown', { key: 'Enter', keyCode: 229 })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(chips()).toEqual(['#ToDo', '#買い物 リスト'])
    expect((tagInput.element as HTMLInputElement).value).toBe('仕事')
    expect(itemTexts(wrapper)).toEqual([])

    // タグの入力欄の Ctrl+Enter で送る。打ちかけの「仕事」も付く
    await tagInput.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => wrapper.findAll('.timeline-item .tag').length === 3)
    expect(
      wrapper.findAll('.timeline-item .tag').map((tag) => tag.text())
    ).toEqual(['#ToDo', '#仕事', '#買い物 リスト'])
    expect(chips()).toEqual([])
    expect((tagInput.element as HTMLInputElement).value).toBe('')
    expect((textarea.element as HTMLTextAreaElement).value).toBe('')
  })

  test('手元にあるタグは、その表示名で並べる。外すボタンで外したタグは付かない。空の入力欄の Enter では送らない', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    await plugins.message.operator.post('seed', [
      { name: 'todo', displayName: 'Todo' },
    ])
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => wrapper.find('.post-form').exists())
    const textarea = wrapper.find('.post-form textarea')
    const tagInput = wrapper.find('.post-form input[name="tag"]')
    const chips = () =>
      wrapper.findAll('.post-tag-name').map((span) => span.text())

    await textarea.setValue('second')
    await tagInput.trigger('keydown', { key: 'Enter' })
    await tagInput.setValue('ToDo')
    await tagInput.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => chips().length === 1)
    expect(chips()).toEqual(['#Todo'])
    await tagInput.setValue('work')
    await tagInput.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => chips().length === 2)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(itemTexts(wrapper)).toEqual(['seed'])

    const remove = wrapper.find('.post-tag button[aria-label="#Todo を外す"]')
    await remove.trigger('click')
    expect(chips()).toEqual(['#work'])
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => itemTexts(wrapper).length === 2)
    await waitUntil(
      () => wrapper.findAll('.timeline-item')[1]!.findAll('.tag').length === 1
    )
    expect(
      wrapper
        .findAll('.timeline-item')[1]!
        .findAll('.tag')
        .map((tag) => tag.text())
    ).toEqual(['#work'])
  })

  test('描いた後のタグの付け外しと表示名の変更を、件のタグに反映する', async () => {
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 1)
    await plugins.message.operator.post('tagged', [
      { name: 'todo', displayName: 'todo' },
    ])
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 2)
    const tagsOfItem = (index: number) =>
      wrapper
        .findAll('.timeline-item')
        [index]!.findAll('.tag')
        .map((tag) => tag.text())
    expect(tagsOfItem(0)).toEqual([])
    expect(tagsOfItem(1)).toEqual(['#todo'])

    const [first] = await plugins.message.core.getTimeline({ limit: 2 })
    const todo = (await plugins.tag.core.getTagByName('todo'))!
    await plugins.tag.operator.attach(todo.id, first!.id)
    await waitUntil(() => tagsOfItem(0).length === 1)
    await plugins.tag.operator.rename(todo.id, 'ToDo')
    await waitUntil(() => tagsOfItem(1)[0] === '#ToDo')
    expect(tagsOfItem(0)).toEqual(['#ToDo'])
    await plugins.tag.operator.detach(todo.id, first!.id)
    await waitUntil(() => tagsOfItem(0).length === 0)
  })

  test('開くと最新の 50 件を描いて下端に合わせ、描いた件でスクロールできない間は、埋まるまで件数を 50 ずつ増やす', async () => {
    // 見える高さ 1500px: 50 件 (1000px) では埋まらず、100 件 (2000px) で埋まる
    stubLayout(1500)
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 200)
    const all = (await plugins.message.core.getTimeline({ limit: 1000 })).map(
      (view) => view.text
    )
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 100)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(itemTexts(wrapper)).toEqual(all.slice(100))
    expect(list(wrapper).scrollTop).toBe(2000 - 1500)
  })

  test('描いた件でスクロールできず古い件も無ければ、全部を描いて増やさない', async () => {
    stubLayout()
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 3)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 3)
    expect(list(wrapper).scrollTop).toBe(0)
  })

  test('下端を離れると新着を描かずに「新着 N 件」を出し、押すと新着を描いて下端に戻る。上端で読み足しても、読んでいた件は同じ位置に残る', async () => {
    stubLayout()
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 120)
    const all = (await plugins.message.core.getTimeline({ limit: 1000 })).map(
      (view) => view.text
    )
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 50)
    expect(itemTexts(wrapper)).toEqual(all.slice(70))
    // 下端 (50 件 × 20px − 100px)
    await waitUntil(() => list(wrapper).scrollTop === 900)

    // 少し上に読み進める (下端から 24px より離れる)
    await scrollTo(wrapper, 500)
    await postMany(plugins.message, 2, 'new')
    await waitUntil(() => wrapper.find('.new-messages').exists())
    expect(wrapper.find('.new-messages').text()).toBe('新着 2 件')
    expect(itemTexts(wrapper)).toEqual(all.slice(70))
    expect(list(wrapper).scrollTop).toBe(500)
    await postMany(plugins.message, 98, 'more')
    await waitUntil(
      () => wrapper.find('.new-messages').text() === '新着 100 件以上'
    )
    expect(list(wrapper).scrollTop).toBe(500)

    // 上端で読み足す: 見えていた最上の件 (m の 70 件目) を、同じ位置 (上端から 0px) に残す
    await scrollTo(wrapper, 0)
    await waitUntil(() => itemTexts(wrapper).length === 100)
    expect(itemTexts(wrapper)).toEqual(all.slice(20))
    expect(list(wrapper).scrollTop).toBe(50 * itemHeight)

    // 「新着 N 件」を押すと、追従に戻って新着を描き、下端に合わせる
    await wrapper.find('.new-messages').trigger('click')
    await waitUntil(
      () => itemTexts(wrapper).at(-1)?.startsWith('more-') ?? false
    )
    expect(itemTexts(wrapper)).toHaveLength(50)
    expect(wrapper.find('.new-messages').exists()).toBe(false)
    await waitUntil(() => list(wrapper).scrollTop === 900)
  }, 30000)

  test('止めている間に前の件が削除されても、読んでいた件は同じ位置に残り、読んでいた件が消えればその次の件を置く', async () => {
    stubLayout()
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 60)
    const views = await plugins.message.core.getTimeline({ limit: 1000 })
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 50)
    await waitUntil(() => list(wrapper).scrollTop === 900)

    // 30 件目 (表示の中で 20 番目) を最上に置く
    await scrollTo(wrapper, 20 * itemHeight)
    const top = views[10 + 20]!
    // その前の件を消すと、最上の件は 1 件分上がるので、同じ位置に戻す
    await plugins.message.operator.delete(views[10 + 5]!.id)
    await waitUntil(() => itemTexts(wrapper).length === 49)
    const visibleTop = () =>
      itemTexts(wrapper)[list(wrapper).scrollTop / itemHeight]
    expect(visibleTop()).toBe(top.text)

    // 最上の件を消すと、その次に新しい件を同じ位置に置く
    await plugins.message.operator.delete(top.id)
    await waitUntil(() => itemTexts(wrapper).length === 48)
    expect(visibleTop()).toBe(views[10 + 21]!.text)
  })
})

describe('見えていた最上の件の位置 (findAnchor・restoreAnchor)', () => {
  function item(id: string) {
    const element = document.createElement('article')
    element.dataset.recordKey = id
    return element
  }

  test('同じ描き直しで最上の件が消え、上に件が足されても、その次に新しい件を同じ位置に置く', () => {
    stubLayout()
    const container = document.createElement('div')
    container.className = 'timeline-list'
    for (const id of 'abcdefghij') {
      container.append(item(id))
    }
    document.body.append(container)
    // d を上端から 10px 上 (一部だけ見える) に置く
    container.scrollTop = 3 * itemHeight + 10
    const anchor = findAnchor(container)
    expect(anchor).toEqual({ keys: [...'defghij'], offset: -10 })

    container.querySelector('[data-record-key="d"]')!.remove()
    container.prepend(item('x'), item('y'), item('z'))
    restoreAnchor(container, anchor!)

    // e は x・y・z・a・b・c の後の 7 番目。上端から 10px 上に置く
    expect(container.scrollTop).toBe(6 * itemHeight + 10)
    container.remove()
  })
})

describe('timeline の at (読んでいる位置)', () => {
  async function openAround(count: number) {
    stubLayout()
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, count)
    const views = await plugins.message.core.getTimeline({ limit: 1000 })
    return { host, plugins, base, views, all: views.map((view) => view.text) }
  }

  function atOf(path: string) {
    const query = path.split('?')[1] ?? ''
    return new URLSearchParams(query).get('at')
  }

  test('at の件と前後の 25 件ずつを描き、その件を一覧の上端に置いて印を付ける (開いただけでは at を書き換えない)', async () => {
    const { host, base, views, all } = await openAround(200)
    const id = views[100]!.id
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages&at=messages/${id}`
    )
    await waitUntil(() => itemTexts(wrapper).length === 51)
    expect(itemTexts(wrapper)).toEqual(all.slice(75, 126))
    await waitUntil(() => list(wrapper).scrollTop === 25 * itemHeight)
    const highlighted = wrapper.findAll('[data-highlighted]')
    expect(highlighted.map((item) => item.find('.text').text())).toEqual([
      all[100],
    ])
    expect(wrapper.find('.anchor-missing').exists()).toBe(false)
    expect(wrapper.find('.new-messages').text()).toBe('新着 74 件')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(atOf(currentPath())).toBe(`messages/${id}`)
  })

  test('止めてスクロールが止まると、上端の件を at に書き (履歴を増やさない)、下端まで戻って追従すると at を外す', async () => {
    const { host, base, views, all } = await openAround(200)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages&at=messages/${views[100]!.id}`
    )
    await waitUntil(() => list(wrapper).scrollTop === 25 * itemHeight)
    const historyLength = window.history.length

    // 10 件と少し下へ: 上端に一部でも見えている最上の件は 110 件目
    await scrollTo(wrapper, 35 * itemHeight + 5)
    await waitUntil(() => atOf(currentPath()) === `messages/${views[110]!.id}`)
    expect(window.history.length).toBe(historyLength)
    expect(itemTexts(wrapper)).toEqual(all.slice(75, 126))

    // 下端: 後の件が 74 件 (50 件以上) なので読み足す
    await scrollTo(wrapper, 51 * itemHeight)
    await waitUntil(() => itemTexts(wrapper).length === 101)
    // 下端: 後の件が 24 件なので追従に戻り、at を外す
    await scrollTo(wrapper, 101 * itemHeight)
    await waitUntil(() => atOf(currentPath()) === null)
    await waitUntil(() => itemTexts(wrapper).at(-1) === all.at(-1))
    expect(itemTexts(wrapper)).toHaveLength(50)
  }, 30000)

  test('削除済みの件の at では、その位置で開いて「この件は timeline にありません」を出す', async () => {
    const { host, plugins, base, views, all } = await openAround(200)
    await plugins.message.operator.delete(views[100]!.id)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages&at=messages/${views[100]!.id}`
    )
    await waitUntil(() => itemTexts(wrapper).length === 50)
    expect(itemTexts(wrapper)).toEqual([
      ...all.slice(75, 100),
      ...all.slice(101, 126),
    ])
    expect(wrapper.find('.anchor-missing').text()).toBe(
      'この件は timeline にありません'
    )
    expect(wrapper.findAll('[data-highlighted]')).toHaveLength(0)
    await waitUntil(() => list(wrapper).scrollTop === 25 * itemHeight)
  })

  test('件の作成時刻は 1 件へのリンクで、押すと note の画面で開く', async () => {
    const { host, base, views } = await openAround(3)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => itemTexts(wrapper).length === 3)
    const link = wrapper.findAll('.record-link')[0]!
    expect(link.attributes('href')).toBe(`#${base}/r/messages/${views[0]!.id}`)
    await link.trigger('click')
    await waitUntil(() => wrapper.find('.note-message').exists())
    expect(currentPath()).toBe(`${base}/note/view?id=${views[0]!.id}`)
  })

  test('件の少ないワークスペースで位置を開くと、一覧が埋まらないので追従に戻り (印は残す)、同期された投稿を最後に描く', async () => {
    stubLayout(1500)
    const { host, plugins, base } = await openWorkspace()
    await postMany(plugins.message, 10)
    const views = await plugins.message.core.getTimeline({ limit: 100 })
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages&at=messages/${views[4]!.id}`
    )
    await waitUntil(() => atOf(currentPath()) === null)
    await waitUntil(() => itemTexts(wrapper).length === 10)
    expect(wrapper.find('[data-highlighted] .text').text()).toBe(views[4]!.text)

    await plugins.message.operator.post('synced', [])
    await waitUntil(() => itemTexts(wrapper).at(-1) === 'synced')
    expect(wrapper.find('.new-messages').exists()).toBe(false)
    expect(wrapper.find('[data-highlighted] .text').text()).toBe(views[4]!.text)
  })
})

describe('検索の画面', () => {
  const tagA = [{ name: 'a', displayName: 'A' }]
  /** 今の URL の `q` (無ければ null) */
  const queryOf = () =>
    new URLSearchParams(currentPath().split('?')[1] ?? '').get('q')
  const box = (wrapper: VueWrapper) => wrapper.find('.search-box input')
  const boxValue = (wrapper: VueWrapper) =>
    (box(wrapper).element as HTMLInputElement).value

  /** タグ a の付いた件・`foo(bar)` の付いた件・タグの無い件のあるワークスペースで、`q` の timeline を開く */
  async function open(q: string, extra = '') {
    const opened = await openWorkspace()
    const { post } = opened.plugins.message.operator
    await post('with a', tagA)
    await post('with foo', [{ name: 'foo(bar)', displayName: 'Foo(bar)' }])
    await post('plain', [])
    const mounted = await mountShell(
      opened.host.terminal,
      `${opened.base}/chat/timeline?q=${encodeURIComponent(q)}${extra}`
    )
    return { ...opened, ...mounted }
  }

  test('検索欄で Enter を押すと q を替えて (at は外す) 一致する件を描き、変換中の Enter では替えない。戻ると前の検索と検索欄に戻る', async () => {
    const { wrapper, router, plugins } = await open('@type:messages')
    await waitUntil(() => itemTexts(wrapper).length === 3)
    expect(boxValue(wrapper)).toBe('@type:messages')
    const views = await plugins.message.core.getTimeline({ limit: 10 })
    await router.replace({
      query: { q: '@type:messages', at: `messages/${views[0]!.id}` },
    })

    await box(wrapper).setValue('＃a')
    await box(wrapper).trigger('keydown', { key: 'Enter', isComposing: true })
    await box(wrapper).trigger('keydown', { key: 'Enter', keyCode: 229 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(queryOf()).toBe('@type:messages')

    await box(wrapper).trigger('keydown', { key: 'Enter' })
    await waitUntil(() => itemTexts(wrapper).join() === 'with a')
    expect(queryOf()).toBe('＃a')
    expect(currentPath()).not.toContain('at=')
    expect(boxValue(wrapper)).toBe('＃a')

    router.back()
    await waitUntil(() => itemTexts(wrapper).length === 3)
    expect(boxValue(wrapper)).toBe('@type:messages')
  })

  test('「検索」のボタンでも検索する', async () => {
    const { wrapper } = await open('@type:messages')
    await waitUntil(() => itemTexts(wrapper).length === 3)
    await box(wrapper).setValue('#a')
    await wrapper.find('.search-box').trigger('submit')
    await waitUntil(() => itemTexts(wrapper).join() === 'with a')
  })

  test('読めない文字列では理由と読めない所を出して件を描かず、検索欄で直せる', async () => {
    const { wrapper } = await open('#a -')
    await waitUntil(() => wrapper.find('.query-error').exists())
    expect(wrapper.find('.query-error').text()).toBe('条件がありません (「-」)')
    expect(wrapper.find('.timeline').exists()).toBe(false)
    expect(boxValue(wrapper)).toBe('#a -')

    await box(wrapper).setValue('#a')
    await box(wrapper).trigger('keydown', { key: 'Enter' })
    await waitUntil(() => itemTexts(wrapper).join() === 'with a')
    expect(wrapper.find('.query-error').exists()).toBe(false)
  })

  test('語で本文を引く。まだ使えない条件は知らせて残りの条件の結果を描き、使えない条件だけの検索で「一致するものはありません」とは言わない', async () => {
    const { wrapper, router } = await open('#a or foo')
    await waitUntil(() => itemTexts(wrapper).join() === 'with a,with foo')
    expect(wrapper.find('.query-unusable').exists()).toBe(false)

    await router.push({ query: { q: '#a or @foo:1' } })
    await waitUntil(() => itemTexts(wrapper).join() === 'with a')
    expect(wrapper.find('.query-unusable').text()).toBe(
      '「@foo:1」での検索はまだ使えません'
    )

    await router.push({ query: { q: '@foo:1' } })
    await waitUntil(() => itemTexts(wrapper).length === 0)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(wrapper.find('.query-unusable').exists()).toBe(true)
    expect(wrapper.find('.no-results').exists()).toBe(false)
  })

  test('件の本文で、除外の中に無い語の一致した箇所を強調する', async () => {
    const marks = () =>
      wrapper.findAll('.timeline-item .text mark').map((mark) => mark.text())
    const { wrapper, router } = await open('WITH')
    await waitUntil(() => itemTexts(wrapper).join() === 'with a,with foo')
    expect(marks()).toStrictEqual(['with', 'with'])
    expect(itemTexts(wrapper)).toStrictEqual(['with a', 'with foo'])

    await router.push({ query: { q: 'ith -foo or pla' } })
    await waitUntil(() => itemTexts(wrapper).join() === 'with a,plain')
    expect(marks()).toStrictEqual(['ith', 'pla'])
  })

  test('3 文字に満たない語が 3 つ以上なら時間がかかりうることを知らせ、検索の結果は描く', async () => {
    const { wrapper, router } = await open('w i t')
    await waitUntil(() => itemTexts(wrapper).join() === 'with a,with foo')
    expect(wrapper.find('.query-slow').text()).toBe(
      '短い言葉が多いので、検索に時間がかかることがあります'
    )

    await router.push({ query: { q: 'with foo w i' } })
    await waitUntil(() => itemTexts(wrapper).join() === 'with foo')
    expect(wrapper.find('.query-slow').exists()).toBe(false)
  })

  test('一致する件が無ければ「一致するものはありません」を出し、一致する件が増えれば描く', async () => {
    const { wrapper, plugins } = await open('#nothing')
    await waitUntil(() => wrapper.find('.no-results').exists())
    expect(wrapper.find('.no-results').text()).toBe('一致するものはありません')
    expect(wrapper.find('.query-unusable').exists()).toBe(false)
    expect(wrapper.find('.query-unresolved').exists()).toBe(false)

    await plugins.message.operator.post('found', [
      { name: 'nothing', displayName: 'nothing' },
    ])
    await waitUntil(() => itemTexts(wrapper).join() === 'found')
    expect(wrapper.find('.no-results').exists()).toBe(false)
  })

  test('件のタグを押すと、今の検索に足さず、そのタグだけの検索を開く (書けない文字のある名前は囲む)', async () => {
    const at = '&at=messages/x'
    const { wrapper } = await open('@type:messages', at)
    await waitUntil(() => wrapper.findAll('.tag-link').length === 2)
    expect(wrapper.findAll('.tag-link').map((link) => link.text())).toEqual([
      '#A',
      '#Foo(bar)',
    ])

    await wrapper.findAll('.tag-link')[1]!.trigger('click')
    await waitUntil(() => itemTexts(wrapper).join() === 'with foo')
    expect(queryOf()).toBe('#"foo(bar)"')
    expect(currentPath()).not.toContain('at=')
  })

  test('空の検索はすべての record の一覧で、message 以外は「表示できない record」と type を出す', async () => {
    const { wrapper } = await open('')
    await waitUntil(() => wrapper.findAll('.timeline-item').length === 5)
    expect(
      wrapper.findAll('.unknown-record').map((record) => record.text())
    ).toEqual(['表示できない record (tags)', '表示できない record (tags)'])
    expect(itemTexts(wrapper)).toEqual(['with a', 'with foo', 'plain'])
  })

  test('絞り込んでいる間は投稿欄を出さず、message の一覧へのリンクを押すと一覧と投稿欄を出す。書き方の違う同じ検索は message の一覧として扱う', async () => {
    const { wrapper, handle, router } = await open('#a')
    await handle.login('alice', 'Alice')
    await waitUntil(() => itemTexts(wrapper).join() === 'with a')
    expect(wrapper.find('.post-form').exists()).toBe(false)
    expect(wrapper.find('.login-to-post').exists()).toBe(false)

    await wrapper.find('.to-message-list').trigger('click')
    await waitUntil(() => wrapper.find('.post-form').exists())
    expect(queryOf()).toBe('@type:messages')
    await waitUntil(() => itemTexts(wrapper).length === 3)

    await router.push({ query: { q: ' (@type:"messages") ' } })
    await waitUntil(() => wrapper.find('.post-form').exists())
    expect(wrapper.find('.to-message-list').exists()).toBe(false)
  })

  test('検索を替えると、前の検索で読んでいた位置を持ち越さない', async () => {
    stubLayout()
    const { host, plugins, base } = await openWorkspace()
    for (let i = 0; i < 40; i++) {
      await plugins.message.operator.post(`m-${i}`, tagA)
    }
    const { wrapper, router } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=@type:messages`
    )
    await waitUntil(() => list(wrapper).scrollTop === 40 * itemHeight - 100)
    await scrollTo(wrapper, 200)
    await waitUntil(() => currentPath().includes('at=messages/'))

    await router.push({ query: { q: '#a' } })
    await waitUntil(
      () =>
        queryOf() === '#a' &&
        itemTexts(wrapper).length === 40 &&
        list(wrapper).scrollTop === 40 * itemHeight - 100
    )
    // 止めた位置を書くときも、今の検索をそのまま残す
    await scrollTo(wrapper, 200)
    await waitUntil(() => currentPath().includes('at=messages/'))
    expect(queryOf()).toBe('#a')
  })

  test('読み込んでいないプラグインの条件があれば知らせる', async () => {
    const host = await startHost()
    const terminal = await host.terminal
    // 画面の宣言は tag を使うので、ふつうは起きない。検索の結果の unresolved を差し替えて確かめる
    const { handle } = await terminal.open(
      {
        server: { url: 'ws://localhost:1', pass: 'pass' },
        workspace: { name: 'ws1', pass: 'pass' },
      },
      { ...appPluginDefs, message: messagePluginDef }
    )
    const select = handle.select.bind(handle)
    vi.spyOn(handle, 'select').mockImplementation((defs) => {
      const selected = select(defs)
      return (
        selected && {
          ...selected,
          watch: (fn, receivers) =>
            selected.watch(
              (p, { search }) =>
                fn(p, {
                  search: async (tree, page) => ({
                    ...(await search(tree, page)),
                    unresolved: [
                      { kind: 'plugin', name: 'gone', query: 'x' } as const,
                    ],
                  }),
                }),
              receivers
            ),
        }
      )
    })
    const { wrapper } = await mountShell(
      host.terminal,
      '/w/localhost:1/ws1/chat/timeline?q=%23a'
    )
    await waitUntil(() => wrapper.find('.query-unresolved').exists())
    expect(wrapper.find('.query-unresolved').text()).toContain('gone')
    expect(wrapper.find('.no-results').exists()).toBe(false)
  })
})

describe('件のタグ (TagChip)', () => {
  async function mountChip(name: string) {
    const router = createShellRouter(createMemoryHistory())
    await router.push('/w/localhost:1/ws1/chat/timeline?q=@type:messages')
    return mount(TagChip, {
      props: {
        tag: {
          id: tags.columns.id.as(`tag:${name}`),
          name,
          displayName: 'Shown',
          color: '',
        } as InstanceType<typeof TagChip>['$props']['tag'],
      },
      global: { plugins: [router] },
    })
  }

  test('規則に合う名前のタグは、その検索へのリンクになる', async () => {
    const chip = await mountChip('仕事-1')
    expect(
      decodeURIComponent(chip.find('a.tag-link').attributes('href')!)
    ).toBe('/w/localhost:1/ws1/chat/timeline?q=#仕事-1')
    expect(chip.text()).toBe('#Shown')
  })

  test.each(['ToDo', 'ＡＢＣ', '①', 'a\u200bb'])(
    '規則に合わない名前 (%s) のタグは、リンクにせずに描く',
    async (name) => {
      const chip = await mountChip(name)
      expect(chip.find('a').exists()).toBe(false)
      expect(chip.text()).toBe('#Shown')
    }
  )
})
