import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'
import { createPluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import {
  fetchCopyFiles,
  importCopy,
  readFolderFiles,
} from '@nomie/client-web/src/user-plugins/import.ts'
import { pageSharedVersions } from '@nomie/client-web/src/user-plugins/page-load.ts'
import { describe, expect, test } from 'vitest'
import {
  copyFiles,
  coreEntry,
  createMemoryShelfStorage,
  importDataUrl,
} from '../../helper/user-plugin.ts'

/*
 * プラグインの画面が写しを取り込む (spec の user-plugin の「取り込む」)
 */

const manifest = {
  name: 'f482.bookmark',
  version: '1',
  apiVersion: 3,
  core: 'core.js',
  ui: null,
}
const source = { kind: 'folder', label: 'dist' } as const

/** 版 `x.y.z` の `index` 番目 (0 から) の桁を 1 つ上げる (後ろの桁は 0) */
function bump(version: string, index: number): string {
  const parts = version.split('.').map(Number)
  return parts
    .map((part, i) => (i < index ? part : i === index ? part + 1 : 0))
    .join('.')
}
const encoder = new TextEncoder()

function setup() {
  const memory = createMemoryShelfStorage()
  const shelf = createPluginShelf(memory.storage)
  const run = (files: Map<string, Uint8Array>) =>
    importCopy({ shelf, files, source, importModule: importDataUrl })
  return { ...memory, shelf, run }
}

describe('取り込む', () => {
  test('確かめて置き場所に入れ、変わったファイルを返す', async () => {
    const { shelf, run } = setup()
    expect(
      await run(copyFiles(manifest, { 'core.js': coreEntry() }))
    ).toStrictEqual({ name: 'f482.bookmark', changed: ['core.js'] })
    expect((await shelf.list()).map((entry) => entry.name)).toStrictEqual([
      'f482.bookmark',
    ])
  })

  test('この端末だけに持つものを宣言した写しは、その一覧を見せて、断ったら入れない。取り込み直しでは増えた鍵だけを見せる', async () => {
    const { shelf } = setup()
    const asked: unknown[] = []
    let answer = false
    const run = (files: Map<string, Uint8Array>) =>
      importCopy({
        shelf,
        files,
        source,
        importModule: importDataUrl,
        confirmDeviceLocal: async (declarations) => {
          asked.push(declarations)
          return answer
        },
      })
    const draft = "draft: { schema: string(), reason: '書きかけ' }"
    expect(
      await run(
        copyFiles(manifest, { 'core.js': coreEntry({ deviceLocal: draft }) })
      )
    ).toStrictEqual({ cancelled: 'f482.bookmark' })
    expect(asked).toStrictEqual([
      [{ plugin: 'f482.bookmark', key: 'draft', reason: '書きかけ' }],
    ])
    expect(await shelf.list()).toStrictEqual([])
    answer = true
    await run(
      copyFiles(manifest, { 'core.js': coreEntry({ deviceLocal: draft }) })
    )
    expect(await shelf.list()).toHaveLength(1)
    asked.length = 0
    await run(
      copyFiles(
        { ...manifest, version: '2' },
        {
          'core.js': coreEntry({
            deviceLocal: `${draft}, mode: { schema: string(), reason: '表示' }`,
          }),
        }
      )
    )
    expect(asked).toStrictEqual([
      [{ plugin: 'f482.bookmark', key: 'mode', reason: '表示' }],
    ])
  })

  test('ui だけの写しは core を読まず、ui を評価せずに入れる', async () => {
    const { shelf, run } = setup()
    await run(
      copyFiles(
        { ...manifest, core: null, ui: 'ui.js' },
        { 'ui.js': "throw new Error('evaluated')\nexport const uiPlugins = []" }
      )
    )
    expect(await shelf.list()).toHaveLength(1)
  })

  describe('共有のモジュールの版の照らし合わせ', () => {
    const vueUi = "import { h } from 'vue'\nexport const uiPlugins = [h]"
    const uiCopy = (
      builtWith: Record<string, string> | undefined,
      ui = vueUi
    ) =>
      copyFiles(
        { ...manifest, core: null, ui: 'ui.js', builtWith },
        { 'ui.js': ui }
      )

    test.each([
      [
        'patch だけ新しい',
        { ...pageSharedVersions, vue: bump(pageSharedVersions.vue, 2) },
      ],
      ['minor が古い', { ...pageSharedVersions, vue: '3.0.0' }],
    ])('%s Vue でビルドした写しは入れる', async (_, builtWith) => {
      const { shelf, run } = setup()
      await run(uiCopy(builtWith))
      expect(await shelf.list()).toHaveLength(1)
    })

    test.each([
      [
        '新しい minor の Vue でビルドした',
        { vue: bump(pageSharedVersions.vue, 1) },
        `built with vue ${bump(pageSharedVersions.vue, 1)}, which this nomie (vue ${pageSharedVersions.vue})`,
      ],
      ['大きい版が違う', { vue: '2.7.16' }, 'built with vue 2.7.16'],
      [
        'builtWith が無い',
        undefined,
        "'builtWith' of the manifest has no version of it",
      ],
      ['版の書き方が違う', { vue: '^3.5.0' }, '"^3.5.0", which is not x.y.z'],
    ])('%s写しは断る', async (_, builtWith, message) => {
      const { shelf, run } = setup()
      const result = run(uiCopy(builtWith))
      await expect(result).rejects.toThrow(InvalidPluginError)
      await expect(result).rejects.toThrow(message)
      expect(await shelf.list()).toHaveLength(0)
    })

    test('import しない共有のモジュールは照らさない', async () => {
      const { shelf, run } = setup()
      await run(
        uiCopy({ 'vue-router': '1.0.0' }, 'export const uiPlugins = []')
      )
      expect(await shelf.list()).toHaveLength(1)
    })

    test('Vue ごとビルドした ui は断る', async () => {
      const { shelf, run } = setup()
      const result = run(
        uiCopy(
          pageSharedVersions,
          'class RefImpl { constructor() { this["__v_isRef"] = true } }\nexport const uiPlugins = []'
        )
      )
      await expect(result).rejects.toThrow("mark 'vue' external")
      expect(await shelf.list()).toHaveLength(0)
    })
  })

  test('名前の規則に合わない写しは入れない', async () => {
    const { files, run } = setup()
    await expect(
      run(
        copyFiles(manifest, {
          'core.js': coreEntry({ table: 'bookmarks' }),
        })
      )
    ).rejects.toThrow(InvalidPluginError)
    expect(files.size).toBe(0)
  })

  test('core を読めない写しは入れない', async () => {
    const { files, run } = setup()
    await expect(
      run(copyFiles(manifest, { 'core.js': 'throw new Error("boom")' }))
    ).rejects.toThrow('boom')
    expect(files.size).toBe(0)
  })

  test('前の版と同じ版で body のスキーマを変えた写しは断り、版を上げれば入れる', async () => {
    const { shelf, run } = setup()
    await run(copyFiles(manifest, { 'core.js': coreEntry() }))
    const changed = '{ url: string(), title: string() }'
    await expect(
      run(
        copyFiles(
          { ...manifest, version: '2' },
          { 'core.js': coreEntry({ body: changed }) }
        )
      )
    ).rejects.toThrow(
      'the body schema changed without raising the version: f482.bookmark.add'
    )
    expect((await shelf.list())[0]?.manifest.version).toBe('1')
    await run(
      copyFiles(
        { ...manifest, version: '2' },
        { 'core.js': coreEntry({ body: changed, version: 2 }) }
      )
    )
    expect((await shelf.list())[0]?.manifest.version).toBe('2')
  })
})

describe('フォルダのファイル', () => {
  test('前の apiVersion の写しが入っていても、作り直した写しで置き換えられる (前の版とは比べない)', async () => {
    const { shelf, run } = setup()
    const old = { ...manifest, apiVersion: 2 }
    // 前の規則で入れた写し (manifest は今の規則では読めない)
    await shelf.install(
      {
        manifest: manifest as never,
        files: new Map([['core.js', encoder.encode(coreEntry())]]),
      },
      source,
      encoder.encode(JSON.stringify(old))
    )
    expect(await shelf.list()).toStrictEqual([])
    await expect(shelf.readCurrentIfAny('f482.bookmark')).rejects.toThrow(
      InvalidPluginError
    )

    await run(copyFiles(manifest, { 'core.js': coreEntry({ version: 2 }) }))

    expect((await shelf.list()).map((entry) => entry.manifest)).toMatchObject([
      { name: 'f482.bookmark', apiVersion: 3 },
    ])
  })

  test('選んだフォルダの直下のファイルだけを読む', async () => {
    const file = (path: string, text: string) => ({
      webkitRelativePath: path,
      arrayBuffer: async () => encoder.encode(text).buffer,
    })
    const { label, files } = await readFolderFiles([
      file('dist/nomie-plugin.json', '{}'),
      file('dist/core.js', 'c'),
      file('dist/assets/x.js', 'x'),
      file('loose.js', 'l'),
    ])
    expect(label).toBe('dist')
    expect([...files.keys()]).toStrictEqual(['nomie-plugin.json', 'core.js'])
  })
})

describe('https の取り込み', () => {
  const base = 'https://example.com/plugin/'
  function fakeFetch(files: { [url in string]: string }) {
    const requested: string[] = []
    const fetcher = (async (input: URL | RequestInfo) => {
      const url = String(input)
      requested.push(url)
      const text = files[url]
      return text === undefined
        ? new Response('', { status: 404 })
        : new Response(text)
    }) as typeof fetch
    return { fetcher, requested }
  }

  test('manifest と、そこからの相対の入口を取得する', async () => {
    const { fetcher, requested } = fakeFetch({
      [`${base}nomie-plugin.json`]: JSON.stringify({
        ...manifest,
        style: 'ui.css',
      }),
      [`${base}core.js`]: 'c',
      [`${base}ui.css`]: 's',
    })
    const files = await fetchCopyFiles(`${base}nomie-plugin.json`, fetcher)
    expect([...files.keys()]).toStrictEqual([
      'nomie-plugin.json',
      'core.js',
      'ui.css',
    ])
    expect(requested).toStrictEqual([
      `${base}nomie-plugin.json`,
      `${base}core.js`,
      `${base}ui.css`,
    ])
  })

  test.each([
    ['http://example.com/nomie-plugin.json', 'the URL must be https'],
    ['example.com/nomie-plugin.json', 'not a URL'],
  ])('%s は断る', async (url, message) => {
    await expect(fetchCopyFiles(url, fakeFetch({}).fetcher)).rejects.toThrow(
      message
    )
  })

  test('取得できないファイルがあれば断る', async () => {
    const { fetcher } = fakeFetch({
      [`${base}nomie-plugin.json`]: JSON.stringify(manifest),
    })
    await expect(
      fetchCopyFiles(`${base}nomie-plugin.json`, fetcher)
    ).rejects.toThrow(`failed to fetch ${base}core.js: 404`)
  })

  test('manifest が JSON でなければ断る', async () => {
    const { fetcher } = fakeFetch({ [`${base}nomie-plugin.json`]: '<html>' })
    await expect(
      fetchCopyFiles(`${base}nomie-plugin.json`, fetcher)
    ).rejects.toThrow('nomie-plugin.json is not JSON')
  })
})
