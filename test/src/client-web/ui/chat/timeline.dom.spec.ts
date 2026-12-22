import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import {
  findAnchor,
  restoreAnchor,
} from '@nomie/client-web/src/ui/chat/use-timeline-scroll.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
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
    Array.from(list.querySelectorAll('[data-message-id]'))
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
  test('q が @type:messages でなければ「この検索はまだ使えません」と q を出す', async () => {
    const { host, base } = await openWorkspace()
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=hello`
    )
    await waitUntil(() => wrapper.find('.unsupported-query').exists())
    expect(wrapper.find('.unsupported-query').text()).toContain(
      'この検索はまだ使えません'
    )
    expect(wrapper.find('.query').text()).toBe('hello')
    expect(wrapper.find('.timeline').exists()).toBe(false)
  })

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
    element.dataset.messageId = id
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
    expect(anchor).toEqual({ ids: [...'defghij'], offset: -10 })

    container.querySelector('[data-message-id="d"]')!.remove()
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
