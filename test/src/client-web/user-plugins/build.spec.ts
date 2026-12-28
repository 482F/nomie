import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { admitUserPlugins } from '@nomie/client-core/user-plugin/admit.ts'
import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'
import {
  copyFilesOf,
  manifestFileName,
} from '@nomie/client-core/user-plugin/shelf.ts'
import { uiPluginsOf } from '@nomie/client-web/src/shell/ui-plugins.ts'
import {
  buildCopy,
  type EsbuildApi,
} from '@nomie/client-web/src/user-plugins/build/build.ts'
import {
  compileSfc,
  sfcIdOf,
} from '@nomie/client-web/src/user-plugins/build/sfc.ts'
import {
  createPageLoader,
  pageSharedVersions,
} from '@nomie/client-web/src/user-plugins/page-load.ts'
import * as esbuildWasm from 'esbuild-wasm'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { describe, expect, test } from 'vitest'
import { createHostLoader, importDataUrl } from '../../helper/user-plugin.ts'
import { memoSource, sourceFiles } from './build-fixture.ts'

/*
 * nomie の中でソースから写しをビルドする (spec の user-plugin の「ソースからビルドする」)。Node の esbuild-wasm で走らせる
 */

const esbuild = esbuildWasm as unknown as EsbuildApi
const decoder = new TextDecoder()
const iconsPath = createRequire(import.meta.url).resolve('@mdi/js/mdi.js')

/** nomie の持つ @mdi/js の中身を読んだ回数 */
let iconLoads = 0

function build(source: Record<string, string>) {
  return buildCopy({
    files: sourceFiles(source),
    esbuild,
    compileSfc,
    loadIcons: async () => {
      iconLoads++
      return await readFile(iconsPath, 'utf8')
    },
    builtWith: pageSharedVersions,
  })
}

/** memoSource の ui の入口を差し替えたソース */
function withUi(ui: string): Record<string, string> {
  return { ...memoSource, 'src/ui.ts': ui }
}

describe('ソースからビルドする', () => {
  test('core・ui・style を作り、nomie が読める', async () => {
    const output = await build(memoSource)
    expect([...output.keys()].toSorted()).toStrictEqual([
      'core.js',
      manifestFileName,
      'ui.css',
      'ui.js',
    ])
    const copy = copyFilesOf(output)
    const core = await createHostLoader().load(
      decoder.decode(copy.files.get('core.js')),
      copy.manifest.builtWith
    )
    expect(
      admitUserPlugins(Object.values(builtinPluginDefs), [
        { name: 'f482.memo', manifest: copy.manifest, module: core },
      ]).results.get('f482.memo')
    ).toStrictEqual({ status: 'admitted' })

    const uiText = decoder.decode(copy.files.get('ui.js'))
    // 共有のモジュールは写しに入れない
    expect(uiText).toMatch(/from "vue"/)
    expect(uiText).toMatch(/from "@nomie\/ui-api"/)
    const ui = await createPageLoader(importDataUrl).load(
      uiText,
      copy.manifest.builtWith
    )
    expect(uiPluginsOf(ui).map((plugin) => plugin.name)).toStrictEqual([
      'f482.memo',
    ])

    const css = decoder.decode(copy.files.get('ui.css'))
    const id = sfcIdOf('src/MemoScreen.vue')
    expect(css).toContain(`.memo[data-v-${id}]`)
    expect(css).toContain('.extra')
    expect(uiText).toContain(`data-v-${id}`)
  })

  test.each([
    [
      'npm のパッケージを import する',
      {
        'src/core.ts':
          "import lodash from 'lodash'\nexport const plugins = [lodash]\n",
      },
      "imports 'lodash': the build in nomie only resolves relative paths",
    ],
    [
      'ソースに無いファイルを import する',
      {
        'src/core.ts':
          "import { x } from './missing'\nexport const plugins = [x]\n",
      },
      "imports './missing', which is not in the source",
    ],
    [
      '根の外を import する',
      {
        'src/core.ts':
          "import { x } from '../../outside'\nexport const plugins = [x]\n",
      },
      "imports '../../outside'",
    ],
    [
      'ui の入口が無い',
      { 'src/ui.ts': undefined },
      'the source has no src/ui.ts',
    ],
    [
      'manifest が無い',
      { 'public/nomie-plugin.json': undefined },
      'the source has neither public/nomie-plugin.json nor nomie-plugin.json',
    ],
    [
      '文法の誤り',
      { 'src/core.ts': 'export const plugins = [' },
      'failed to build core',
    ],
  ])('%s と断る', async (_, change, message) => {
    const source: Record<string, string> = { ...memoSource }
    for (const [path, text] of Object.entries(change)) {
      if (text === undefined) {
        delete source[path]
      } else {
        source[path] = text
      }
    }
    const result = build(source)
    await expect(result).rejects.toThrow(InvalidPluginError)
    await expect(result).rejects.toThrow(message)
  })

  test('写しの builtWith はソースの値でなく nomie の版にする', async () => {
    const manifest = JSON.parse(
      memoSource['public/nomie-plugin.json']!
    ) as object
    const output = await build({
      ...memoSource,
      'public/nomie-plugin.json': JSON.stringify({
        ...manifest,
        builtWith: { vue: '9.0.0' },
      }),
    })
    expect(copyFilesOf(output).manifest.builtWith).toStrictEqual(
      pageSharedVersions
    )
  })

  test('根の manifest と、style の無い写し', async () => {
    const source: Record<string, string> = { ...memoSource }
    delete source['public/nomie-plugin.json']
    source['nomie-plugin.json'] = JSON.stringify({
      name: 'f482.memo',
      version: '1',
      apiVersion: 1,
      core: 'core.js',
      ui: null,
    })
    const output = await build(source)
    expect([...output.keys()].toSorted()).toStrictEqual([
      'core.js',
      manifestFileName,
    ])
  })
})

describe('SFC のコンパイル', () => {
  test('template だけの SFC は render を持つ', () => {
    const { code, lang, css } = compileSfc(
      '<template><p>x</p></template>',
      'src/A.vue'
    )
    expect(lang).toBe('js')
    expect(css).toStrictEqual([])
    expect(code).toContain('const __sfc__ = { render }')
    expect(code).not.toContain('__scopeId')
  })

  test('誤りは例外にする', () => {
    expect(() => compileSfc('<template><p></template>', 'src/B.vue')).toThrow(
      'src/B.vue'
    )
  })

  test('同じパスなら同じ id', () => {
    expect(sfcIdOf('src/A.vue')).toBe(sfcIdOf('src/A.vue'))
    expect(sfcIdOf('src/A.vue')).not.toBe(sfcIdOf('src/B.vue'))
    expect(sfcIdOf('src/A.vue')).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('ビルドでアイコンを解決する', () => {
  test('名前付きの import は、そのアイコンだけを入れる', async () => {
    const output = await build(
      withUi(
        `import { mdiBookmark, mdiDelete } from '@mdi/js'\nexport const icons = [mdiBookmark, mdiDelete]\nexport const uiPlugins = []\n`
      )
    )
    const uiText = decoder.decode(output.get('ui.js'))
    expect(uiText).not.toMatch(/from ['"]@mdi\/js/)
    const { mdiBookmark, mdiDelete, mdiAbacus } = await import('@mdi/js')
    expect(uiText).toContain(mdiBookmark)
    expect(uiText).toContain(mdiDelete)
    expect(uiText).not.toContain(mdiAbacus)
    expect(uiText.length).toBeLessThan(2000)
    const ui = await createPageLoader(importDataUrl).load(
      uiText,
      copyFilesOf(output).manifest.builtWith
    )
    expect(ui['icons']).toStrictEqual([mdiBookmark, mdiDelete])
  })

  test('すべてを import して名前で引くと断る', async () => {
    const result = build(
      withUi(
        `import * as icons from '@mdi/js'\nconst name = 'mdiBookmark'\nexport const icon = (icons as Record<string, string>)[name]\nexport const uiPlugins = []\n`
      )
    )
    await expect(result).rejects.toThrow(InvalidPluginError)
    await expect(result).rejects.toThrow('import each icon by name')
  })

  test('@mdi/js の subpath は断る', async () => {
    await expect(
      build(
        withUi(
          `import { mdiBookmark } from '@mdi/js/mdi.js'\nexport const icon = mdiBookmark\nexport const uiPlugins = []\n`
        )
      )
    ).rejects.toThrow("imports '@mdi/js/mdi.js'")
  })

  test('アイコンを使わなければ @mdi/js を読まない', async () => {
    const before = iconLoads
    await build(memoSource)
    expect(iconLoads).toBe(before)
  })
})
