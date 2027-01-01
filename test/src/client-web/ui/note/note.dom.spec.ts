import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../../helper/dom.ts'

/* 1 件の画面 (note/view)。happy-dom に window.confirm は無いので、確かめは差し替えて答えを決める */

let confirmAnswer = true
const confirm = vi.fn(() => confirmAnswer)
Object.defineProperty(window, 'confirm', {
  value: confirm,
  configurable: true,
  writable: true,
})

afterEach(() => {
  confirm.mockClear()
  confirmAnswer = true
})

async function openWorkspace() {
  const host = await startHost()
  const terminal = await host.terminal
  const settings = {
    server: { url: 'ws://localhost:1', pass: 'pass' },
    workspace: { name: 'ws1', pass: 'pass' },
  }
  const opened = await terminal.open(settings, appPluginDefs)
  return { host, ...opened, base: '/w/localhost:1/ws1' }
}

type Opened = Awaited<ReturnType<typeof openWorkspace>>

async function post(plugins: Opened['plugins'], text: string) {
  await plugins.message.operator.post(text, [])
  const [view] = await plugins.message.core.getTimeline({ limit: 1 })
  return view!
}

/** 閲覧の本文 (描いていなければ null) */
function shownText(wrapper: VueWrapper) {
  const text = wrapper.find('.note-message > .text')
  return text.exists() ? text.text() : null
}

function textarea(wrapper: VueWrapper) {
  return wrapper.find('.note-editor textarea')
}

async function openNote(opened: Opened, id: string) {
  const mounted = await mountShell(
    opened.host.terminal,
    `${opened.base}/note/view?id=${id}`
  )
  return mounted
}

describe('1 件の画面', () => {
  test('投稿者・作成時刻・本文 (Markdown として描く)・印・タグと、「会話の中で見る」のリンクを出す', async () => {
    const opened = await openWorkspace()
    await opened.plugins.message.operator.post('**bold**\nline 2', [
      { name: 'todo', displayName: 'ToDo' },
    ])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    const { wrapper } = await openNote(opened, view!.id)
    await waitUntil(() => wrapper.find('.note-message').exists())

    expect(wrapper.find('.author').text()).toBe('名前なし')
    expect(wrapper.find('.note-message > .text').html()).toContain(
      '<p><strong>bold</strong><br>line 2</p>'
    )
    expect(wrapper.find('.edited').exists()).toBe(false)
    expect(wrapper.findAll('.tag').map((tag) => tag.text())).toEqual(['#ToDo'])
    expect(wrapper.find('.in-conversation').attributes('href')).toBe(
      `#${opened.base}/chat/timeline?q=@type:messages&at=messages/${view!.id}`
    )
    // 本文のリンクは新しいタブで開き、参照元を渡さない
    await opened.plugins.message.operator.edit(
      view!.id,
      view!.heads,
      '**bold**\nline 2 [先](https://example.com/)'
    )
    await waitUntil(() => wrapper.find('.note-message > .text a').exists())
    const link = wrapper.find('.note-message > .text a')
    expect(link.attributes('href')).toBe('https://example.com/')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  test('本文のリンクを押すと、web 版は既定の動き (新しいタブ) に任せ、Tauri 版は何もしない', async () => {
    const opened = await openWorkspace()
    await opened.plugins.message.operator.post('[先](https://example.com/)', [])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    /** リンクを押し、部品が既定の動きを止めたかを返す (確かめた後は、happy-dom が外の URL を開かないように止める) */
    const click = async (link: DOMWrapper<Element>) => {
      let prevented = false
      const onClick = (event: Event) => {
        prevented = event.defaultPrevented
        event.preventDefault()
      }
      window.addEventListener('click', onClick)
      await link.trigger('click')
      window.removeEventListener('click', onClick)
      return prevented
    }

    const web = await openNote(opened, view!.id)
    await waitUntil(() => web.wrapper.find('.note-message > .text a').exists())
    expect(await click(web.wrapper.find('.note-message > .text a'))).toBe(false)
    web.wrapper.unmount()

    const tauri = globalThis as { isTauri?: boolean }
    tauri.isTauri = true
    try {
      const app = await openNote(opened, view!.id)
      await waitUntil(() =>
        app.wrapper.find('.note-message > .text a').exists()
      )
      expect(await click(app.wrapper.find('.note-message > .text a'))).toBe(
        true
      )
    } finally {
      delete tauri.isTauri
    }
  })

  test('編集の欄には、Markdown の記号を含む本文を文字のまま入れる', async () => {
    const opened = await openWorkspace()
    await opened.plugins.message.operator.post('**bold**\nline 2', [])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    const { wrapper } = await openNote(opened, view!.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    await wrapper.find('.edit').trigger('click')
    expect((textarea(wrapper).element as HTMLTextAreaElement).value).toBe(
      '**bold**\nline 2'
    )
  })

  test('無い件は「この件はまだ届いていないか、ありません」を出す', async () => {
    const opened = await openWorkspace()
    const { wrapper } = await openNote(opened, crypto.randomUUID())
    await waitUntil(() => wrapper.find('.note-missing').exists())
    expect(wrapper.find('.note-missing').text()).toBe(
      'この件はまだ届いていないか、ありません'
    )
  })

  test('編集して保存すると新しい本文と編集済みの印を出す。変えるまでは保存できない', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.edit').exists())

    await wrapper.find('.edit').trigger('click')
    expect((textarea(wrapper).element as HTMLTextAreaElement).value).toBe('one')
    expect(wrapper.find('.save').attributes('disabled')).toBeDefined()
    await textarea(wrapper).setValue('two')
    expect(wrapper.find('.save').attributes('disabled')).toBeUndefined()
    await wrapper.find('.save').trigger('click')

    await waitUntil(() => shownText(wrapper) === 'two')
    expect(wrapper.find('.edited').exists()).toBe(true)
  })

  test('変えたままやめるときと別の画面に移るときは確かめ、やめれば編集欄を残す', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const other = await post(opened.plugins, 'other')
    const { wrapper, router } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    await wrapper.find('.edit').trigger('click')
    await textarea(wrapper).setValue('changed')
    const path = currentPath()

    confirmAnswer = false
    await wrapper.find('.cancel').trigger('click')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(textarea(wrapper).exists()).toBe(true)

    // 一覧 (同じワークスペースの別の画面) と、id だけが替わる移動
    await router.push(`${opened.base}/chat/timeline?q=@type:messages`)
    await router.push(`${opened.base}/note/view?id=${other.id}`)
    // ワークスペースの一覧 (外枠の別の route)
    await router.push('/')
    expect(confirm).toHaveBeenCalledTimes(4)
    expect(currentPath()).toBe(path)
    expect((textarea(wrapper).element as HTMLTextAreaElement).value).toBe(
      'changed'
    )

    // 確かめで移ると、前の件の編集の状態を捨てる
    confirmAnswer = true
    await router.push(`${opened.base}/note/view?id=${other.id}`)
    await waitUntil(() => shownText(wrapper) === 'other')
    expect(textarea(wrapper).exists()).toBe(false)
    await router.back()
    await waitUntil(() => shownText(wrapper) === 'one')
    expect(textarea(wrapper).exists()).toBe(false)
  })

  test('変えていなければ確かめずに移る', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const { wrapper, router } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    await wrapper.find('.edit').trigger('click')
    await router.push(`${opened.base}/chat/timeline?q=@type:messages`)
    await waitUntil(() => wrapper.find('.timeline').exists())
    expect(confirm).not.toHaveBeenCalled()
  })

  test('変えたままページを閉じようとすると、beforeunload で止める', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(unload()).toBe(false)
    await wrapper.find('.edit').trigger('click')
    await textarea(wrapper).setValue('changed')
    expect(unload()).toBe(true)
  })

  test('削除は画面の中で確かめ、削除すると「削除済み」を出して操作を出さない', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.delete').exists())

    await wrapper.find('.delete').trigger('click')
    expect(wrapper.find('.confirm-delete').text()).toContain(
      '削除しますか。取り消せません'
    )
    await wrapper.find('.delete-cancel').trigger('click')
    expect(wrapper.find('.confirm-delete').exists()).toBe(false)

    await wrapper.find('.delete').trigger('click')
    await wrapper.find('.delete-confirm').trigger('click')
    await waitUntil(() => wrapper.find('.deleted').exists())
    expect(wrapper.find('.note-message > .text').text()).toBe('one')
    expect(wrapper.find('.edit').exists()).toBe(false)
    expect(wrapper.find('.delete').exists()).toBe(false)
  })

  test('競合をまとめると、案と各版・共通の祖先を出し、印が残る間は保存できない', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'a')
    await opened.plugins.message.operator.edit(view.id, view.heads, 'b')
    await opened.plugins.message.operator.edit(view.id, view.heads, 'c')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.merge').exists())
    expect(wrapper.find('.conflicted').exists()).toBe(true)
    expect(wrapper.find('.edit').exists()).toBe(false)

    await wrapper.find('.merge').trigger('click')
    expect(wrapper.findAll('.merge-head')).toHaveLength(2)
    expect(wrapper.find('.merge-ancestor .text').text()).toBe('a')
    expect(wrapper.find('.markers-left').text()).toBe(
      '食い違いの印が残っています'
    )
    expect(wrapper.find('.save').attributes('disabled')).toBeDefined()

    await textarea(wrapper).setValue('b')
    expect(wrapper.find('.markers-left').exists()).toBe(false)
    await wrapper.find('.save').trigger('click')
    await waitUntil(() => !wrapper.find('.conflicted').exists())
    expect(wrapper.find('.note-message > .text').text()).toBe('b')
  })

  test('削除済みの件は本文と「削除済み」を出し、操作を出さない', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'gone')
    await opened.plugins.message.operator.delete(view.id)
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.deleted').exists())
    expect(shownText(wrapper)).toBe('gone')
    expect(wrapper.find('.actions').exists()).toBe(false)
  })

  test('他のユーザの件は編集・削除を出さず、投稿者でログインし直すと出す', async () => {
    const opened = await openWorkspace()
    await opened.handle.login('alice', 'Alice')
    const view = await post(opened.plugins, 'by alice')
    await opened.handle.login('bob', 'Bob')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => shownText(wrapper) === 'by alice')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(wrapper.find('.edit').exists()).toBe(false)
    expect(wrapper.find('.delete').exists()).toBe(false)

    await opened.handle.login('alice', 'Alice')
    await waitUntil(() => wrapper.find('.edit').exists())
    expect(wrapper.find('.delete').exists()).toBe(true)
  })

  test('変えたまま「会話の中で見る」を押し、確かめでやめると note の画面に残る。確かめで移ると timeline のその件の位置で開く', async () => {
    const opened = await openWorkspace()
    const view = await post(opened.plugins, 'one')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    await wrapper.find('.edit').trigger('click')
    await textarea(wrapper).setValue('changed')
    const path = currentPath()

    confirmAnswer = false
    await wrapper.find('.in-conversation').trigger('click')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(currentPath()).toBe(path)
    expect((textarea(wrapper).element as HTMLTextAreaElement).value).toBe(
      'changed'
    )

    confirmAnswer = true
    await wrapper.find('.in-conversation').trigger('click')
    await waitUntil(() => wrapper.find('[data-highlighted]').exists())
    expect(wrapper.find('[data-highlighted] .text').text()).toBe('one')
  })
  test('タグを押すと、そのタグの検索の timeline を開く。変えたままなら確かめ、やめれば残る', async () => {
    const opened = await openWorkspace()
    await opened.plugins.message.operator.post('tagged', [
      { name: 'a', displayName: 'A' },
    ])
    await opened.plugins.message.operator.post('plain', [])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 2 })
    const { wrapper } = await openNote(opened, view!.id)
    await waitUntil(() => wrapper.find('.edit').exists())
    await wrapper.find('.edit').trigger('click')
    await textarea(wrapper).setValue('changed')
    const path = currentPath()

    confirmAnswer = false
    await wrapper.find('.tag-link').trigger('click')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(currentPath()).toBe(path)

    confirmAnswer = true
    await wrapper.find('.tag-link').trigger('click')
    await waitUntil(() => wrapper.findAll('.timeline-item').length === 1)
    expect(wrapper.find('.timeline-item .text').text()).toBe('tagged')
  })

  test('ログインしていれば、入力欄の Enter でタグを付け、外すボタンでタグを外す。変換中の Enter では付けない', async () => {
    const opened = await openWorkspace()
    await opened.handle.login('alice', 'Alice')
    await opened.plugins.message.operator.post('tagged', [
      { name: 'a', displayName: 'a' },
    ])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    const { wrapper } = await openNote(opened, view!.id)
    await waitUntil(() => wrapper.find('.tag-adder input').exists())
    const input = wrapper.find('.tag-adder input')
    const tagNames = () =>
      wrapper.findAll('.tag').map((tag) => tag.attributes('data-tag-name'))

    await input.setValue('B')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(tagNames()).toEqual(['a'])

    await input.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => tagNames().join() === 'a,b')
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(wrapper.find('[data-tag-name="b"]').text()).toContain('#B')

    // 既に付いている名前は付け直さない (欄を空にするだけ)
    await input.setValue('A')
    await input.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => (input.element as HTMLInputElement).value === '')

    await wrapper
      .find('[data-tag-name="a"] button[aria-label="#a を外す"]')
      .trigger('click')
    await waitUntil(() => tagNames().join() === 'b')
    expect(
      (await opened.plugins.tag.core.getTagsByRecordId(view!.id)).map(
        ({ name }) => name
      )
    ).toEqual(['b'])
  })

  test('付けられない名前は理由を出し、何も付けない', async () => {
    const opened = await openWorkspace()
    await opened.handle.login('alice', 'Alice')
    const view = await post(opened.plugins, 'plain')
    const { wrapper } = await openNote(opened, view.id)
    await waitUntil(() => wrapper.find('.tag-adder input').exists())
    const input = wrapper.find('.tag-adder input')

    await input.setValue('#')
    await input.trigger('keydown', { key: 'Enter' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(wrapper.findAll('.tag')).toHaveLength(0)
  })

  test('ログインしていない端末と削除済みの件では、タグの外すボタンと入力欄を出さない', async () => {
    const opened = await openWorkspace()
    await opened.plugins.message.operator.post('tagged', [
      { name: 'a', displayName: 'a' },
    ])
    const [view] = await opened.plugins.message.core.getTimeline({ limit: 1 })
    const { wrapper } = await openNote(opened, view!.id)
    await waitUntil(() => wrapper.find('.tag').exists())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(wrapper.find('.tag-adder').exists()).toBe(false)
    expect(wrapper.find('.tag button').exists()).toBe(false)

    // 投稿者 (名前なし) のまま削除してから、ログインしても出さない
    await opened.plugins.message.operator.delete(view!.id)
    await waitUntil(() => wrapper.find('.deleted').exists())
    await opened.handle.login('alice', 'Alice')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(wrapper.find('.tag-adder').exists()).toBe(false)
    expect(wrapper.find('.tag button').exists()).toBe(false)
  })
})
