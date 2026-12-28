import type { CopyResult } from '@nomie/client-core/user-plugin/admit.ts'
import {
  copyFilesOf,
  createPluginShelf,
  manifestFileName,
} from '@nomie/client-core/user-plugin/shelf.ts'
import type { UiPlugin } from '@nomie/client-web/src/ui/define-ui.ts'
import {
  loadPageUserPlugins,
  pageSharedVersions,
} from '@nomie/client-web/src/user-plugins/page-load.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  copyFiles,
  createMemoryShelfStorage,
  importDataUrl,
} from '../../helper/user-plugin.ts'

/*
 * ページが mount の前に写しの ui と見た目を読む (spec の user-plugin の「画面が写しを読む」)
 */

const source = { kind: 'folder', label: 'dist' } as const

/** `@nomie/ui-api` と `vue` を使い、`f482.<name>` の UI プラグインを 1 つ持つ ui の入口 */
function uiEntry(name: string) {
  return `
import { defineUi, UiButton } from '@nomie/ui-api'
import { h } from 'vue'
const ui = defineUi().name(${JSON.stringify(name)}).plugins({}).screens({ list: { params: [] } }).define()
export const uiPlugins = [ui.implement({ list: { render: () => h(UiButton) } })]
`
}

async function setup(
  copies: {
    name: string
    core?: string | null
    ui?: string | null
    style?: string | null
    builtWith?: Record<string, string> | null
    files: Record<string, string>
  }[]
) {
  const shelf = createPluginShelf(createMemoryShelfStorage().storage)
  for (const {
    name,
    core = null,
    ui = null,
    style = null,
    builtWith = pageSharedVersions,
    files,
  } of copies) {
    const all = copyFiles(
      { name, version: '1', apiVersion: 1, core, ui, style, builtWith },
      files
    )
    await shelf.install(copyFilesOf(all), source, all.get(manifestFileName)!)
  }
  const registered: [string, readonly UiPlugin[]][] = []
  const styles: [string, string][] = []
  const load = (
    register?: (name: string, plugins: readonly UiPlugin[]) => void
  ) =>
    loadPageUserPlugins({
      shelf,
      importModule: importDataUrl,
      register:
        register ?? ((name, plugins) => void registered.push([name, plugins])),
      addStyle: (name, css) => void styles.push([name, css]),
    })
  return { load, registered, styles }
}

function statusOf(results: Map<string, CopyResult>) {
  return Object.fromEntries(
    [...results].map(([name, result]) => [name, result.status])
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('画面が写しを読む', () => {
  test('ui の UI プラグインを登録し、style を足す', async () => {
    const { load, registered, styles } = await setup([
      {
        name: 'f482.bookmark',
        ui: 'ui.js',
        style: 'ui.css',
        files: { 'ui.js': uiEntry('f482.bookmark'), 'ui.css': '.a{}' },
      },
    ])
    expect(statusOf(await load())).toStrictEqual({
      'f482.bookmark': 'admitted',
    })
    expect(
      registered.map(([name, plugins]) => [name, plugins.map((p) => p.name)])
    ).toStrictEqual([['f482.bookmark', ['f482.bookmark']]])
    expect(styles).toStrictEqual([['f482.bookmark', '.a{}']])
  })

  test('ビルドした版と合わない写しは、評価せずに失敗にする', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const marker = `nomie.test.evaluated.${crypto.randomUUID()}`
    const { load, registered } = await setup([
      {
        name: 'f482.newer',
        ui: 'ui.js',
        builtWith: { vue: '99.0.0' },
        files: {
          'ui.js': `globalThis[Symbol.for(${JSON.stringify(marker)})] = true\n${uiEntry('f482.newer')}`,
        },
      },
    ])
    const results = await load()
    const result = results.get('f482.newer')
    expect(result?.status).toBe('failed')
    expect(result?.status === 'failed' && result.error.message).toContain(
      'built with vue 99.0.0'
    )
    expect(registered).toStrictEqual([])
    expect(
      (globalThis as { [key: symbol]: unknown })[Symbol.for(marker)]
    ).toBeUndefined()
  })

  test('core だけの写しは読まずに成功', async () => {
    const { load, registered } = await setup([
      { name: 'f482.core', core: 'core.js', files: { 'core.js': 'nope' } },
    ])
    expect(statusOf(await load())).toStrictEqual({ 'f482.core': 'admitted' })
    expect(registered).toStrictEqual([])
  })

  test('読めない写しと加えられない写しは失敗にし、ほかの写しは読む', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { load, registered } = await setup([
      {
        name: 'f482.bad',
        ui: 'ui.js',
        files: {
          'ui.js': "import x from 'lodash'\nexport const uiPlugins = []",
        },
      },
      {
        name: 'f482.good',
        ui: 'ui.js',
        files: { 'ui.js': uiEntry('f482.good') },
      },
      {
        name: 'f482.taken',
        ui: 'ui.js',
        files: { 'ui.js': uiEntry('f482.taken') },
      },
    ])
    const results = await load((name, plugins) => {
      if (name === 'f482.taken') {
        throw new Error('duplicated')
      }
      registered.push([name, plugins])
    })
    expect(statusOf(results)).toStrictEqual({
      'f482.bad': 'failed',
      'f482.good': 'admitted',
      'f482.taken': 'failed',
    })
    expect(results.get('f482.bad')).toMatchObject({
      error: { name: 'InvalidPluginError' },
    })
    expect(registered.map(([name]) => name)).toStrictEqual(['f482.good'])
  })
})
