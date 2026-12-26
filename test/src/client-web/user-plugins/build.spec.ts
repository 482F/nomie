import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { admitUserPlugins } from '@nomie/client-core/user-plugin/admit.ts'
import { createPluginLoader } from '@nomie/client-core/user-plugin/load.ts'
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
import { pageSharedModules } from '@nomie/client-web/src/user-plugins/page-load.ts'
import * as esbuildWasm from 'esbuild-wasm'
import { describe, expect, test } from 'vitest'
import { createHostLoader, importDataUrl } from '../../helper/user-plugin.ts'
import { memoSource, sourceFiles } from './build-fixture.ts'

/*
 * nomie の中でソースから写しをビルドする (spec の user-plugin の「ソースからビルドする」)。Node の esbuild-wasm で走らせる
 */

const esbuild = esbuildWasm as unknown as EsbuildApi
const decoder = new TextDecoder()

function build(source: Record<string, string>) {
  return buildCopy({ files: sourceFiles(source), esbuild, compileSfc })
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
      decoder.decode(copy.files.get('core.js'))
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
    const ui = await createPluginLoader({
      shared: pageSharedModules,
      importModule: importDataUrl,
    }).load(uiText)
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
