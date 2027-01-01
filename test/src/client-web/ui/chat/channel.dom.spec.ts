import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import { newChannelId } from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  currentPath,
  mountShell,
  startHost,
  waitUntil,
} from '../../../helper/dom.ts'

/* チャンネルの画面 (change channels の spec の channel-screen と、message-timeline の「検索からチャンネルを作る」) */

/* happy-dom に window.confirm は無いので、確かめは差し替えて答えを決める */
const confirm = vi.fn<() => boolean>()
Object.defineProperty(window, 'confirm', { value: confirm, configurable: true })

afterEach(() => {
  vi.restoreAllMocks()
  confirm.mockReset()
})

async function openWorkspace() {
  const host = await startHost({})
  const terminal = await host.terminal
  const opened = await terminal.open(
    {
      server: { url: 'ws://localhost:1', pass: 'pass' },
      workspace: { name: 'ws1', pass: 'pass' },
    },
    appPluginDefs
  )
  return { host, ...opened, base: '/w/localhost:1/ws1' }
}

const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))

function itemTexts(wrapper: VueWrapper) {
  return wrapper.findAll('.timeline-item .text').map((p) => p.text())
}
function chips(wrapper: VueWrapper) {
  return wrapper.findAll('.post-tag-name').map((span) => span.text())
}
function channelNames(wrapper: VueWrapper) {
  return wrapper.findAll('.channel-item').map((item) => {
    const name = item.find('a').text()
    return item.find('.channel-private').exists() ? `${name} (自分だけ)` : name
  })
}

describe('チャンネルの一覧', () => {
  test('ログイン中のユーザに見えるチャンネルを名前の順に描き、プライベートには「自分だけ」を添える。後から作ったものも描く', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const diary = newChannelId()
    await plugins.channel.operator.create('日記', '#diary', [], true, diary)
    await plugins.channel.operator.create('仕事', '#work', [], false, null)
    const { wrapper } = await mountShell(host.terminal, `${base}/chat/channels`)
    await waitUntil(() => wrapper.findAll('.channel-item').length === 2)

    expect(channelNames(wrapper)).toEqual(['仕事', '日記 (自分だけ)'])
    expect(wrapper.find('.new-channel').exists()).toBe(true)

    await handle.login('bob', 'Bob')
    await waitUntil(() => wrapper.findAll('.channel-item').length === 1)
    expect(channelNames(wrapper)).toEqual(['仕事'])

    await plugins.channel.operator.create('あとから', '', [], false, null)
    await waitUntil(() => wrapper.findAll('.channel-item').length === 2)
    expect(channelNames(wrapper)).toEqual(['あとから', '仕事'])

    await wrapper.find('.channel-item a').trigger('click')
    await waitUntil(() => wrapper.find('.channel-name').exists())
    expect(wrapper.find('.channel-name').text()).toBe('あとから')
  })
})

describe('チャンネルの画面', () => {
  test('チャンネルの名前と query に一致する件だけを描き、ほかの人のプライベートなチャンネルは「このチャンネルはありません」', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    await plugins.message.operator.post(
      'tagged',
      [{ name: 'a', displayName: 'a' }],
      null
    )
    await plugins.message.operator.post('plain', [], null)
    const id = newChannelId()
    await plugins.channel.operator.create('A', '#a', [], true, id)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channel?id=${id}`
    )
    await waitUntil(() => itemTexts(wrapper).length === 1)

    expect(wrapper.find('.channel-name').text()).toBe('A')
    expect(itemTexts(wrapper)).toEqual(['tagged'])
    expect(wrapper.find('.to-channel-settings').exists()).toBe(true)

    await handle.login('bob', 'Bob')
    await waitUntil(() => wrapper.find('.no-channel').exists())
    expect(wrapper.find('.no-channel').text()).toBe(
      'このチャンネルはありません'
    )
  })

  test('投稿欄のタグの初期値はチャンネルのタグで、送るとタグを付けて一覧に描き、並びは初期値に戻る。タグを外して送ると、一覧に出ないことと、その件へのリンクを出す', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const id = newChannelId()
    await plugins.channel.operator.create(
      'A',
      '#a',
      [{ name: 'a', displayName: 'A' }],
      false,
      id
    )
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channel?id=${id}`
    )
    await waitUntil(() => chips(wrapper).length === 1)
    expect(chips(wrapper)).toEqual(['#A'])
    const textarea = wrapper.find('.post-form textarea')

    await textarea.setValue('in channel')
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => itemTexts(wrapper).length === 1)
    await tick()
    expect(itemTexts(wrapper)).toEqual(['in channel'])
    expect(wrapper.find('.timeline-item .tag').text()).toContain('A')
    expect(chips(wrapper)).toEqual(['#A'])
    expect(wrapper.find('.post-mismatch').exists()).toBe(false)

    await wrapper.find('.post-tag button').trigger('click')
    expect(chips(wrapper)).toEqual([])
    await textarea.setValue('outside')
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => wrapper.find('.post-mismatch').exists())

    expect(itemTexts(wrapper)).toEqual(['in channel'])
    expect(chips(wrapper)).toEqual(['#A'])
    await wrapper.find('.post-mismatch a').trigger('click')
    await waitUntil(() => currentPath().includes('/note/view'))
    const [posted] = await plugins.message.core.getTimeline({ limit: 1 })
    expect(posted!.text).toBe('outside')
    expect(currentPath()).toContain(posted!.id)
  })

  test('開いている間に設定が変わって一覧を作り直しても、打ちかけの本文は残り、新しいタグは送った後から使う', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const id = newChannelId()
    await plugins.channel.operator.create(
      'A',
      '#a',
      [{ name: 'a', displayName: 'a' }],
      false,
      id
    )
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channel?id=${id}`
    )
    await waitUntil(() => chips(wrapper).length === 1)
    const textarea = wrapper.find('.post-form textarea')
    await textarea.setValue('draft')

    await plugins.channel.operator.update(id, 'B', '#b', [
      { name: 'b', displayName: 'b' },
    ])
    await waitUntil(() => wrapper.find('.channel-name').text() === 'B')
    expect(
      (wrapper.find('.post-form textarea').element as HTMLTextAreaElement).value
    ).toBe('draft')
    expect(chips(wrapper)).toEqual(['#a'])

    await wrapper
      .find('.post-form textarea')
      .trigger('keydown', { key: 'Enter', ctrlKey: true })
    await waitUntil(() => chips(wrapper)[0] === '#b')
    await waitUntil(() => wrapper.find('.post-mismatch').exists())
    expect(itemTexts(wrapper)).toEqual([])
  })

  test('ログインしていなければ「ログインして投稿」を出す', async () => {
    const { host, plugins, base } = await openWorkspace()
    const id = newChannelId()
    await plugins.channel.operator.create('A', '#a', [], false, id)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channel?id=${id}`
    )
    await waitUntil(() => wrapper.find('.login-to-post').exists())
    expect(wrapper.find('.post-form').exists()).toBe(false)
  })
})

describe('チャンネルの設定', () => {
  test('timeline の「この検索でチャンネルを作る」から、query とその最初のタグを初期値にして作り、作るとそのチャンネルの画面に移る', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/timeline?q=${encodeURIComponent('#b or #a')}`
    )
    await waitUntil(() => wrapper.find('.to-new-channel').exists())
    await wrapper.find('.to-new-channel').trigger('click')
    await waitUntil(() => wrapper.find('.channel-form').exists())
    await waitUntil(() => chips(wrapper).length === 1)

    expect(
      (wrapper.find('input[name="query"]').element as HTMLInputElement).value
    ).toBe('#b or #a')
    expect(chips(wrapper)).toEqual(['#b'])
    await wrapper.find('input[name="name"]').setValue('B')
    await wrapper.find('.channel-form').trigger('submit')
    await waitUntil(() => wrapper.find('.channel-name').exists())

    expect(wrapper.find('.channel-name').text()).toBe('B')
    const [channel] = await plugins.channel.core.getChannels('alice')
    expect(channel).toMatchObject({
      name: 'B',
      query: '#b or #a',
      tags: [{ name: 'b', displayName: 'b' }],
      private: false,
    })
    expect(currentPath()).toContain(`/chat/channel?id=${channel!.id}`)
  })

  test('作るフォームでは、タグに触れるまで query の最初のタグを追い、触れた後は追わない。読めない query では保存できない', async () => {
    const { host, handle, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channelSettings?id=&q=${encodeURIComponent('#a')}`
    )
    await waitUntil(() => chips(wrapper).length === 1)
    const query = wrapper.find('input[name="query"]')
    const submit = wrapper.find('.channel-form button[type="submit"]')

    await query.setValue('#c')
    await waitUntil(() => chips(wrapper)[0] === '#c')
    const tag = wrapper.find('.channel-form input[name="tag"]')
    await tag.setValue('d')
    await tag.trigger('keydown', { key: 'Enter' })
    await waitUntil(() => chips(wrapper).length === 2)
    await query.setValue('#e')
    await tick()
    expect(chips(wrapper)).toEqual(['#c', '#d'])

    await wrapper.find('input[name="name"]').setValue('x')
    expect(submit.attributes('disabled')).toBeUndefined()
    await query.setValue('#a (')
    expect(wrapper.find('.query-error').exists()).toBe(true)
    expect(submit.attributes('disabled')).toBeDefined()
  })

  test('作った人は変えるフォームで設定を変えられ、query を書き換えてもタグは追わない。ほかの人は変えられない', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const id = newChannelId()
    await plugins.channel.operator.create(
      'A',
      '#a',
      [
        { name: 'a', displayName: 'a' },
        { name: 'b', displayName: 'b' },
      ],
      false,
      id
    )
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channelSettings?id=${id}`
    )
    await waitUntil(() => chips(wrapper).length === 2)
    expect(wrapper.find('input[name="private"]').exists()).toBe(false)

    await wrapper.find('input[name="query"]').setValue('#a or #c')
    await wrapper.find('input[name="name"]').setValue('AC')
    await tick()
    expect(chips(wrapper)).toEqual(['#a', '#b'])
    await wrapper.find('.channel-form').trigger('submit')
    await waitUntil(() => wrapper.find('.channel-name').exists())

    expect(wrapper.find('.channel-name').text()).toBe('AC')
    expect(await plugins.channel.core.getChannel(id, 'alice')).toMatchObject({
      name: 'AC',
      query: '#a or #c',
      tags: [
        { name: 'a', displayName: 'a' },
        { name: 'b', displayName: 'b' },
      ],
    })

    await handle.login('bob', 'Bob')
    await waitUntil(() => !wrapper.find('.to-channel-settings').exists())
    const other = await mountShell(
      host.terminal,
      `${base}/chat/channelSettings?id=${id}`
    )
    await waitUntil(() => other.wrapper.find('.cannot-edit').exists())
    expect(other.wrapper.find('.channel-form').exists()).toBe(false)
  })

  test('作った人は、確かめてから消し、チャンネルの一覧に移る', async () => {
    const { host, handle, plugins, base } = await openWorkspace()
    await handle.login('alice', 'Alice')
    const id = newChannelId()
    await plugins.channel.operator.create('A', '', [], false, id)
    confirm.mockReturnValueOnce(false)
    const { wrapper } = await mountShell(
      host.terminal,
      `${base}/chat/channelSettings?id=${id}`
    )
    await waitUntil(() => wrapper.find('.delete-channel').exists())

    await wrapper.find('.delete-channel').trigger('click')
    await tick()
    expect(await plugins.channel.core.getChannel(id, 'alice')).not.toBeNull()

    confirm.mockReturnValueOnce(true)
    await wrapper.find('.delete-channel').trigger('click')
    await waitUntil(() => wrapper.find('.channels-screen').exists())
    expect(await plugins.channel.core.getChannel(id, 'alice')).toBeNull()
    expect(confirm).toHaveBeenCalledTimes(2)
  })
})
