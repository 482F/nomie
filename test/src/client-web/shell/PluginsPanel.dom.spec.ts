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
    apiVersion: 2,
    core: 'core.js',
    ui: null,
  })

/** フォルダから選んだファイルの替わり */
function folder(files: Record<string, string>) {
  return Object.entries(files).map(([name, text]) => ({
    webkitRelativePath: `dist/${name}`,
    size: encoder.encode(text).length,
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
  options: {
    loaded?: boolean
    terminal?: ConnectedTerminal
    buildSource?: (
      files: ReadonlyMap<string, Uint8Array>
    ) => Promise<Map<string, Uint8Array>>
  } = {}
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
          buildSource:
            options.buildSource ??
            (() => Promise.reject(new Error('no build in this test'))),
        })
    },
  })
  const wrapper = mount(Root, { attachTo: document.body })
  wrappers.push(wrapper)
  await flushPromises()
  /** フォルダを選ぶ (`index` は画面の UiFolderPicker の順。0 は「フォルダから取り込む」、1 は「ソースのフォルダから作る」) */
  const pick = async (files: Record<string, string>, index = 0) => {
    wrapper
      .findAllComponents({ name: 'UiFolderPicker' })
      [index]!.vm.$emit('pick', folder(files))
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

  test('ソースのフォルダから作って取り込む', async () => {
    const built: string[][] = []
    const { wrapper, pick } = await mountPanel({
      buildSource: async (files) => {
        built.push([...files.keys()])
        return new Map([
          ['nomie-plugin.json', encoder.encode(manifest('1'))],
          ['core.js', encoder.encode(coreEntry())],
        ])
      },
    })
    await pick(
      {
        'public/nomie-plugin.json': manifest('1'),
        'src/core.ts': 'x',
        'readme.md': 'r',
      },
      1
    )
    expect(built).toStrictEqual([['public/nomie-plugin.json', 'src/core.ts']])
    await waitUntil(() => copyNames(wrapper).length === 1)
    expect(wrapper.find('li[data-copy]').text()).toContain(
      'ソースのフォルダ dist (nomie でビルド) から'
    )
  })

  test('GitHub のフォルダから作って取り込み、フォルダの中身が変わったときだけ作り直す', async () => {
    // main の commit と、plugins/x の木の sha。ほかのフォルダだけを変えた commit は、木の sha を変えない
    let commit = '0123456789abcdef'
    let tree = 'aaaaaaa1111'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === 'https://api.github.com/repos/a/b/commits/main'
          ? Response.json({ sha: commit, commit: { tree: { sha: 'root' } } })
          : url.startsWith('https://api.github.com/repos/a/b/git/trees/')
            ? Response.json({
                sha: 'root',
                truncated: false,
                tree: [{ path: 'plugins/x', type: 'tree', sha: tree }],
              })
            : new Response(null, { status: 404 })
      )
    )
    let version = 1
    let builds = 0
    const { wrapper } = await mountPanel({
      buildSource: async () => {
        builds++
        return new Map([
          ['nomie-plugin.json', encoder.encode(manifest(String(version)))],
          ['core.js', encoder.encode(coreEntry())],
        ])
      },
    })
    await wrapper
      .find('input[name="githubRepo"]')
      .setValue('https://github.com/a/b/tree/main/plugins/x')
    await wrapper.find('form.github-form').trigger('submit')
    await waitUntil(() => copyNames(wrapper).length === 1)
    expect(wrapper.find('li[data-copy]').text()).toContain(
      'GitHub a/b/plugins/x@main (フォルダの中身 aaaaaaa、commit 0123456。nomie でビルド) から'
    )

    commit = 'fedcba9876543210'
    version = 2
    await buttonOf(wrapper, 'GitHub から作り直す').trigger('click')
    await waitUntil(
      () =>
        wrapper.find('.plugins-message').exists() &&
        wrapper.find('.plugins-message').text().includes('変わっていません')
    )
    expect(wrapper.find('.plugins-message').text()).toBe(
      'f482.bookmark は変わっていません (フォルダの中身 aaaaaaa が同じ)'
    )
    expect(builds).toBe(1)
    expect(wrapper.find('li[data-copy]').text()).toContain('commit 0123456')

    tree = 'bbbbbbb2222'
    await buttonOf(wrapper, 'GitHub から作り直す').trigger('click')
    await waitUntil(() =>
      wrapper.find('li[data-copy] h3').text().endsWith(' 2')
    )
    expect(builds).toBe(2)
    expect(wrapper.find('li[data-copy]').text()).toContain(
      'GitHub a/b/plugins/x@main (フォルダの中身 bbbbbbb、commit fedcba9。nomie でビルド) から'
    )
  })

  test('作れなければ理由を出す', async () => {
    const { wrapper } = await mountPanel()
    await wrapper.find('input[name="githubRepo"]').setValue('not a repo')
    await wrapper.find('form.github-form').trigger('submit')
    await waitUntil(() => wrapper.find('.plugins-message').exists())
    expect(wrapper.find('.plugins-message').text()).toContain(
      'not a GitHub repository'
    )
  })
})
