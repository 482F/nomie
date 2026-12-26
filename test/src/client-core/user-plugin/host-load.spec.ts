import { afterEach, describe, expect, test, vi } from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { loadUserPlugins } from '@nomie/client-core/user-plugin/host-load.ts'
import {
  copyFilesOf,
  createPluginShelf,
  manifestFileName,
  type PluginShelf,
} from '@nomie/client-core/user-plugin/shelf.ts'
import {
  copyFiles,
  coreEntry,
  createMemoryShelfStorage,
  importDataUrl,
} from '../../helper/user-plugin.ts'

/*
 * 本体が用意の前に写しの core を読む (spec の user-plugin の「本体が写しを読む」)
 */

const builtins = Object.values(builtinPluginDefs)
const source = { kind: 'folder', label: 'test' } as const

async function install(
  shelf: PluginShelf,
  name: string,
  entries: Record<string, string>,
  {
    core = 'core.js',
    ui = null,
  }: { core?: string | null; ui?: string | null } = {}
) {
  const files = copyFiles(
    { name, version: '1', apiVersion: 1, core, ui },
    entries
  )
  await shelf.install(copyFilesOf(files), source, files.get(manifestFileName)!)
}

function setup() {
  const memory = createMemoryShelfStorage()
  return { ...memory, shelf: createPluginShelf(memory.storage) }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('本体が写しを読む', () => {
  test('入れた写しを開けるプラグインに加え、選んだフォルダに足す名前を返す', async () => {
    const { shelf } = setup()
    await install(shelf, 'f482.bookmark', { 'core.js': coreEntry() })
    await shelf.setWorkspaces('f482.bookmark', ['folder-a', 'folder-b'])
    const { plugins, ensurePluginsByFolder } = await loadUserPlugins({
      shelf,
      builtins,
      importModule: importDataUrl,
    })
    expect(plugins.map((plugin) => plugin.name)).toStrictEqual([
      'f482.bookmark',
    ])
    expect(Object.fromEntries(ensurePluginsByFolder)).toStrictEqual({
      'folder-a': ['f482.bookmark'],
      'folder-b': ['f482.bookmark'],
    })
    const [entry] = await shelf.list()
    expect(entry?.status).toStrictEqual({ status: 'admitted' })
  })

  test('core の無い写し (ui だけ) は本体では何もせずに通す', async () => {
    const { shelf } = setup()
    await install(
      shelf,
      'f482.theme',
      { 'ui.js': 'export const uiPlugins = []' },
      { core: null, ui: 'ui.js' }
    )
    await shelf.setWorkspaces('f482.theme', ['folder-a'])
    const { plugins, ensurePluginsByFolder } = await loadUserPlugins({
      shelf,
      builtins,
      importModule: importDataUrl,
    })
    expect(plugins).toStrictEqual([])
    expect(ensurePluginsByFolder.size).toBe(0)
    expect((await shelf.list())[0]?.status).toStrictEqual({
      status: 'admitted',
    })
  })

  test('読めない写しは失敗を書き、ほかの写しは読む', async () => {
    const { shelf } = setup()
    await install(shelf, 'f482.bookmark', { 'core.js': coreEntry() })
    await install(shelf, 'f482.broken', {
      'core.js': "import { x } from 'lodash'\nexport const plugins = []",
    })
    await shelf.setWorkspaces('f482.broken', ['folder-a'])
    const { plugins, ensurePluginsByFolder } = await loadUserPlugins({
      shelf,
      builtins,
      importModule: importDataUrl,
    })
    expect(plugins.map((plugin) => plugin.name)).toStrictEqual([
      'f482.bookmark',
    ])
    expect(ensurePluginsByFolder.size).toBe(0)
    const statuses = Object.fromEntries(
      (await shelf.list()).map((entry) => [entry.name, entry.status])
    )
    expect(statuses['f482.bookmark']).toStrictEqual({ status: 'admitted' })
    expect(statuses['f482.broken']).toMatchObject({
      status: 'failed',
      error: { name: 'InvalidPluginError' },
    })
  })

  test('上限までに読み終わらない写しは失敗にする', async () => {
    const { shelf } = setup()
    await install(shelf, 'f482.stuck', {
      'core.js': 'await new Promise(() => {})\nexport const plugins = []',
    })
    await loadUserPlugins({
      shelf,
      builtins,
      importModule: importDataUrl,
      timeoutMs: 50,
    })
    expect((await shelf.list())[0]?.status).toMatchObject({
      status: 'failed',
      error: { message: 'f482.stuck did not finish loading within 50 ms' },
    })
  })

  test('結果を書けなくても読み込みは続ける', async () => {
    const { shelf, failWriteOf } = setup()
    await install(shelf, 'f482.bookmark', { 'core.js': coreEntry() })
    failWriteOf.add('f482.bookmark/status.json')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { plugins } = await loadUserPlugins({
      shelf,
      builtins,
      importModule: importDataUrl,
    })
    expect(plugins.map((plugin) => plugin.name)).toStrictEqual([
      'f482.bookmark',
    ])
    expect(error).toHaveBeenCalledOnce()
  })
})
