import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'
import { createPluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import {
  fetchCopyFiles,
  importCopy,
  readFolderFiles,
} from '@nomie/client-web/src/user-plugins/import.ts'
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
  apiVersion: 1,
  core: 'core.js',
  ui: null,
}
const source = { kind: 'folder', label: 'dist' } as const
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

  test('ui だけの写しは core を読まずに入れる', async () => {
    const { shelf, run } = setup()
    await run(
      copyFiles(
        { ...manifest, core: null, ui: 'ui.js' },
        { 'ui.js': 'not javascript' }
      )
    )
    expect(await shelf.list()).toHaveLength(1)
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
