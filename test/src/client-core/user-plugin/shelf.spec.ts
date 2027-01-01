import { describe, expect, test } from 'vitest'
import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'
import {
  copyFilesOf,
  createPluginShelf,
  manifestFileName,
  type CopySource,
} from '@nomie/client-core/user-plugin/shelf.ts'
import {
  copyFiles,
  createMemoryShelfStorage,
} from '../../helper/user-plugin.ts'

const manifest = {
  name: 'f482.bookmark',
  version: '1',
  apiVersion: 3,
  core: 'core.js',
  ui: 'ui.js',
}
const source = { kind: 'folder', label: 'bookmark' } as const
const decoder = new TextDecoder()

async function install(
  shelf: ReturnType<typeof createPluginShelf>,
  entries: Record<string, string>,
  version = '1',
  from: CopySource = source
) {
  const files = copyFiles({ ...manifest, version }, entries)
  return await shelf.install(
    copyFilesOf(files),
    from,
    files.get(manifestFileName)!
  )
}

function text(
  copy: Awaited<ReturnType<ReturnType<typeof createPluginShelf>['read']>>,
  file: string
) {
  return decoder.decode(copy.files.get(file))
}

describe('写しの置き場所', () => {
  test('取り込んで一覧に出す', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    expect(
      await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    ).toStrictEqual({
      name: 'f482.bookmark',
      changed: ['core.js', 'ui.js'],
    })
    const [entry, ...rest] = await shelf.list()
    expect(rest).toStrictEqual([])
    expect(entry).toMatchObject({
      name: 'f482.bookmark',
      manifest: { version: '1' },
      record: { source, workspaces: [], previous: [] },
      status: null,
    })
  })

  test('取り込み直して違いを返す', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    expect(
      await install(shelf, { 'core.js': 'a', 'ui.js': 'c' })
    ).toMatchObject({
      changed: ['ui.js'],
    })
    expect(text(await shelf.read('f482.bookmark'), 'ui.js')).toBe('c')
  })

  test('取り込み直しの途中で止まる', async () => {
    const { storage, failWriteOf } = createMemoryShelfStorage()
    const shelf = createPluginShelf(storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    failWriteOf.add('f482.bookmark/current.json')
    await expect(
      install(shelf, { 'core.js': 'x', 'ui.js': 'y' })
    ).rejects.toThrow()
    expect(text(await shelf.read('f482.bookmark'), 'core.js')).toBe('a')
  })

  test('書く途中の写し (記録の無い名前) は一覧に出ない', async () => {
    const { storage } = createMemoryShelfStorage()
    await storage.write(['f482.half', 'v', manifestFileName], new Uint8Array())
    expect(await createPluginShelf(storage).list()).toStrictEqual([])
  })

  test('前の版に戻す', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    await install(shelf, { 'core.js': 'v1', 'ui.js': 'b' }, '1')
    await install(shelf, { 'core.js': 'v2', 'ui.js': 'b' }, '2')
    await shelf.rollback('f482.bookmark')
    const copy = await shelf.read('f482.bookmark')
    expect(copy.manifest.version).toBe('1')
    expect(text(copy, 'core.js')).toBe('v1')
    // 戻した版の前の版として、戻す前の版が残る
    await shelf.rollback('f482.bookmark')
    expect(text(await shelf.read('f482.bookmark'), 'core.js')).toBe('v2')
  })

  test('前の版に戻すと、取り込み元もその版を取り込んだときのものに戻る', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    const first = {
      kind: 'github',
      repo: 'a/b/plugins/x',
      commit: 'c1',
      tree: 't1',
    } as const
    const second = { ...first, commit: 'c2', tree: 't2' }
    await install(shelf, { 'core.js': 'v1', 'ui.js': 'b' }, '1', first)
    await install(shelf, { 'core.js': 'v2', 'ui.js': 'b' }, '2', second)
    await shelf.rollback('f482.bookmark')
    const [entry] = await shelf.list()
    expect(entry?.record.source).toStrictEqual(first)
    expect(entry?.record.previous.map((back) => back.source)).toStrictEqual([
      second,
    ])
  })

  test('前の版は 3 つまで残し、それより古い版のフォルダを消す', async () => {
    const { storage } = createMemoryShelfStorage()
    const shelf = createPluginShelf(storage)
    for (const version of ['1', '2', '3', '4', '5']) {
      await install(shelf, { 'core.js': version, 'ui.js': 'b' }, version)
    }
    const [entry] = await shelf.list()
    expect(
      entry?.record.previous.map(({ manifestVersion }) => manifestVersion)
    ).toStrictEqual(['4', '3', '2'])
    expect((await storage.list(['f482.bookmark'])).toSorted()).toHaveLength(
      // 今の版と前の版 3 つと current.json
      5
    )
  })

  test('同じ中身を取り込み直す', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    expect(
      await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    ).toMatchObject({
      changed: [],
    })
    expect(text(await shelf.read('f482.bookmark'), 'core.js')).toBe('a')
    const [entry] = await shelf.list()
    expect(entry?.record.previous).toStrictEqual([])
  })

  test('中身が記録と違う', async () => {
    const { storage, files } = createMemoryShelfStorage()
    const shelf = createPluginShelf(storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    const corePath = [...files.keys()].find((path) =>
      path.endsWith('/core.js')
    )!
    files.set(corePath, new TextEncoder().encode('tampered'))
    await expect(shelf.read('f482.bookmark')).rejects.toThrow(
      InvalidPluginError
    )
  })

  test('使うワークスペースと読み込みの結果を書く。取り込み直しても使うワークスペースは残る', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    await shelf.setWorkspaces('f482.bookmark', [
      'folder-1',
      'folder-1',
      'folder-2',
    ])
    await shelf.writeStatus('f482.bookmark', { status: 'admitted' })
    await install(shelf, { 'core.js': 'c', 'ui.js': 'b' })
    const [entry] = await shelf.list()
    expect(entry?.record.workspaces).toStrictEqual(['folder-1', 'folder-2'])
    expect(entry?.status).toStrictEqual({ status: 'admitted' })
  })

  test('消す', async () => {
    const shelf = createPluginShelf(createMemoryShelfStorage().storage)
    await install(shelf, { 'core.js': 'a', 'ui.js': 'b' })
    await shelf.remove('f482.bookmark')
    expect(await shelf.list()).toStrictEqual([])
  })

  test('manifest の入口のファイルが無い', () => {
    expect(() => copyFilesOf(copyFiles(manifest, { 'core.js': 'a' }))).toThrow(
      InvalidPluginError
    )
  })
})
