import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import {
  findAnchor,
  restoreAnchor,
} from '@nomie/client-web/src/ui/message/use-timeline-scroll.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountShell, startHost, waitUntil } from '../../../helper/dom.ts'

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
      `${base}/message/timeline?q=hello`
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
      `${base}/message/timeline?q=@type:messages`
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
      `${base}/message/timeline?q=@type:messages`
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
      `${base}/message/timeline?q=@type:messages`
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
      `${base}/message/timeline?q=@type:messages`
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
      `${base}/message/timeline?q=@type:messages`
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
      `${base}/message/timeline?q=@type:messages`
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
