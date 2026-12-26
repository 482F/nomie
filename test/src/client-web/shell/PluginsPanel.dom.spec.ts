import { createPluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { appPluginDefs } from '@nomie/client-web/src/shell/plugins.ts'
import PluginsPanel from '@nomie/client-web/src/shell/PluginsPanel.vue'
import { provideTerminal } from '@nomie/client-web/src/workspace/use-workspace.ts'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { startHost, waitUntil } from '../../helper/dom.ts'
import {
  coreEntry,
  createMemoryShelfStorage,
  importDataUrl,
} from '../../helper/user-plugin.ts'

/*
 * プラグインの画面 (spec の ui-shell の「プラグインの画面」)
 */

const encoder = new TextEncoder()
const manifest = (version: string) =>
  JSON.stringify({
    name: 'f482.bookmark',
    version,
    apiVersion: 1,
    core: 'core.js',
    ui: null,
  })

/** フォルダから選んだファイルの替わり */
function folder(files: Record<string, string>) {
  return Object.entries(files).map(([name, text]) => ({
    webkitRelativePath: `dist/${name}`,
    arrayBuffer: async () => encoder.encode(text).buffer,
  })) as unknown as File[]
}

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const wrapper of wrappers) {
    wrapper.unmount()
  }
  wrappers = []
  vi.unstubAllGlobals()
})

async function mountPanel(
  options: { loaded?: boolean; terminal?: ConnectedTerminal } = {}
) {
  const terminal = options.terminal ?? (await (await startHost()).terminal)
  const memory = createMemoryShelfStorage()
  const shelf = createPluginShelf(memory.storage)
  const reload = vi.fn()
  const Root = defineComponent({
    setup() {
      provideTerminal(terminal)
      return () =>
        h(PluginsPanel, {
          shelf,
          importModule: importDataUrl,
          loaded: options.loaded ?? true,
          pageResults: null,
          reload,
        })
    },
  })
  const wrapper = mount(Root, { attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  const pick = async (files: Record<string, string>) => {
    wrapper
      .findComponent({ name: 'UiFolderPicker' })
      .vm.$emit('pick', folder(files))
    // 取り込む間はフォルダのボタンを押せない (busy)。押せるようになったら終わり
    const picker = () => wrapper.find('.ui-folder-picker button')
    await nextTick()
    await waitUntil(() => picker().attributes('disabled') === undefined)
    await flushPromises()
  }
  return { wrapper, shelf, memory, reload, terminal, pick }
}

const copyNames = (wrapper: VueWrapper) =>
  wrapper.findAll('li[data-copy]').map((li) => li.attributes('data-copy'))

function buttonOf(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find((b) => b.text() === text)
  if (!button) {
    throw new Error(`no button ${text}`)
  }
  return button
}

describe('プラグインの画面', () => {
  test('フォルダから取り込んで一覧に出し、再読み込みのボタンを出す', async () => {
    const { wrapper, reload, pick } = await mountPanel()
    await waitUntil(() => wrapper.text().includes('写しはまだありません'))
    expect(wrapper.find('.reload-notice').exists()).toBe(false)

    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    await waitUntil(() => copyNames(wrapper).length === 1)
    expect(copyNames(wrapper)).toStrictEqual(['f482.bookmark'])
    expect(wrapper.find('.plugins-message').text()).toBe(
      'f482.bookmark を取り込みました (変わったファイル: core.js)'
    )
    expect(wrapper.find('li[data-copy]').text()).toContain('フォルダ dist から')
    await buttonOf(wrapper, '再読み込み').trigger('click')
    expect(reload).toHaveBeenCalledOnce()

    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    expect(wrapper.find('.plugins-message').text()).toBe(
      'f482.bookmark は変わっていません'
    )
  })

  test('取り込めない写しは理由を出し、一覧を変えない', async () => {
    const { wrapper, pick } = await mountPanel()
    await pick({
      'nomie-plugin.json': manifest('1'),
      'core.js': coreEntry({ table: 'bookmarks' }),
    })
    expect(wrapper.find('.plugins-message').text()).not.toBe('')
    expect(copyNames(wrapper)).toStrictEqual([])
  })

  test('https の URL から取り込み、取り込み直す', async () => {
    const files: { [url in string]: string } = {
      'https://example.com/p/nomie-plugin.json': manifest('1'),
      'https://example.com/p/core.js': coreEntry(),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => new Response(files[String(url)] ?? null))
    )
    const { wrapper } = await mountPanel()
    await wrapper
      .find('input[name="manifestUrl"]')
      .setValue('https://example.com/p/nomie-plugin.json')
    await wrapper.find('form.url-form').trigger('submit')
    await waitUntil(() => copyNames(wrapper).length === 1)
    expect(wrapper.find('li[data-copy]').text()).toContain(
      'https://example.com/p/nomie-plugin.json から'
    )

    files['https://example.com/p/nomie-plugin.json'] = manifest('2')
    await buttonOf(wrapper, '取り込み直す').trigger('click')
    await waitUntil(() =>
      wrapper.find('li[data-copy] h3').text().endsWith(' 2')
    )
  })

  test('前の版に戻すと、コードだけが戻ることを確かめてから戻す', async () => {
    const { wrapper, pick } = await mountPanel()
    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    expect(
      wrapper.findAll('button').some((b) => b.text() === '前の版に戻す')
    ).toBe(false)
    await pick({ 'nomie-plugin.json': manifest('2'), 'core.js': coreEntry() })
    await buttonOf(wrapper, '前の版に戻す').trigger('click')
    expect(wrapper.find('dialog').text()).toContain(
      '戻るのはコードだけで、書いた operation は残ります'
    )
    await buttonOf(wrapper, 'やめる').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    await buttonOf(wrapper, '前の版に戻す').trigger('click')
    await wrapper.find('dialog button').trigger('click')
    await waitUntil(() =>
      wrapper.find('li[data-copy] h3').text().endsWith(' 1')
    )
  })

  test('消すと一覧から消える', async () => {
    const { wrapper, pick } = await mountPanel()
    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    await buttonOf(wrapper, '消す').trigger('click')
    expect(wrapper.find('dialog').text()).toContain(
      'f482.bookmark をこの端末から消します'
    )
    await wrapper.find('dialog button').trigger('click')
    await waitUntil(() => copyNames(wrapper).length === 0)
  })

  test('使うワークスペースを足して外す', async () => {
    const terminal = await (await startHost()).terminal
    const { handle } = await terminal.openLocal('try', appPluginDefs)
    const { wrapper, pick, shelf } = await mountPanel({ terminal })
    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    const row = () => wrapper.find('.copy-workspaces li')
    expect(row().attributes('data-state')).toBe('none')
    expect(row().text()).toContain('try (つながない)')

    await buttonOf(wrapper, '使う').trigger('click')
    await waitUntil(() => row().attributes('data-state') === 'pending')
    expect(row().text()).toContain('次の起動で足す')
    expect((await shelf.list())[0]?.record.workspaces).toStrictEqual([
      handle.id,
    ])

    await buttonOf(wrapper, '外す').trigger('click')
    await waitUntil(() => row().attributes('data-state') === 'none')
  })

  test('本体の読み込みの失敗を出す', async () => {
    const { wrapper, pick, shelf } = await mountPanel()
    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    await shelf.writeStatus('f482.bookmark', {
      status: 'failed',
      error: { name: 'InvalidPluginError', message: 'bad' },
    })
    await pick({ 'nomie-plugin.json': manifest('1'), 'core.js': coreEntry() })
    expect(wrapper.find('.copy-failed').text()).toBe(
      '本体で読めませんでした: InvalidPluginError: bad'
    )
  })

  test('写しを読んでいない起動ではそう出す', async () => {
    const { wrapper } = await mountPanel({ loaded: false })
    expect(wrapper.find('.safe-mode').exists()).toBe(true)
  })
})
