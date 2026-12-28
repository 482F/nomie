import * as pluginApi from '@nomie/client-core/plugin-api.ts'
import {
  createPluginLoader,
  type SharedModules,
} from '@nomie/client-core/user-plugin/load.ts'
import type { ShelfStorage } from '@nomie/client-core/user-plugin/shelf.ts'

/*
 * ユーザーのプラグインのテストの部品。Node は blob: の import を持たないので、module のテキストを data: の URL で評価する
 */

/** module のテキストを data: の URL で評価する */
export async function importDataUrl(
  text: string
): Promise<{ url: string; module: object }> {
  const url = `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`
  return { url, module: (await import(/* @vite-ignore */ url)) as object }
}

/** 本体の共有のモジュール (`@nomie/plugin-api`) を持つ読み込み手 */
export function createHostLoader(
  shared: SharedModules = new Map([['@nomie/plugin-api', pluginApi]])
) {
  return createPluginLoader({
    shared,
    versions: {},
    importModule: importDataUrl,
  })
}

/** メモリの置き場所の保存先。`failWriteOf` に入れたパス (区間を / でつないだもの) の書き込みは失敗する */
export function createMemoryShelfStorage() {
  const files = new Map<string, Uint8Array>()
  const failWriteOf = new Set<string>()
  const key = (path: readonly string[]) => path.join('/')
  const storage: ShelfStorage = {
    async list(path) {
      const prefix = path.length === 0 ? '' : `${key(path)}/`
      const names = new Set<string>()
      for (const file of files.keys()) {
        if (file.startsWith(prefix)) {
          const rest = file.slice(prefix.length)
          names.add(rest.split('/')[0] ?? rest)
        }
      }
      return [...names]
    },
    async read(path) {
      return files.get(key(path)) ?? null
    },
    async write(path, data) {
      if (failWriteOf.has(key(path))) {
        throw new Error(`failed to write ${key(path)}`)
      }
      files.set(key(path), data)
    },
    async remove(path) {
      const target = key(path)
      for (const file of [...files.keys()]) {
        if (file === target || file.startsWith(`${target}/`)) {
          files.delete(file)
        }
      }
    },
  }
  return { storage, files, failWriteOf }
}

const encoder = new TextEncoder()

/** 写しのファイルの組を作る (manifest と入口のテキスト) */
export function copyFiles(
  manifest: Record<string, unknown>,
  entries: Record<string, string>
): Map<string, Uint8Array> {
  return new Map([
    ['nomie-plugin.json', encoder.encode(JSON.stringify(manifest))],
    ...Object.entries(entries).map(
      ([file, text]) => [file, encoder.encode(text)] as const
    ),
  ])
}

/** `<作者>.<名前>` の、`add` の operation だけを持つプラグインの core の入口のテキスト。`body` は body のスキーマの作り手の式 */
export function coreEntry({
  name = 'f482.bookmark',
  table = 'f482__bookmarks',
  version = 1,
  body = '{ url: string() }',
  deviceLocal = '',
}: {
  name?: string
  table?: string
  version?: number
  body?: string
  /** `.deviceLocal(...)` の関数が返すオブジェクトの中身 (空なら書かない) */
  deviceLocal?: string
} = {}) {
  return `
import { definePlugin, createTableDef } from '@nomie/plugin-api'
const items = createTableDef(${JSON.stringify(table)}, ({ string }) => ({ url: { type: string(), notNull: true } }), { primaryKey: ['url'] })
export const plugins = [
  definePlugin()
    .name(${JSON.stringify(name)})
    .table({ items })
    .schema(({ string }) => ({ add: { version: ${version}, body: ${body} } }))
    .repository({
      read: ({ store }) => ({ urls: async () => (await store.table(items).select\`ORDER BY url\`).map((row) => row.url) }),
      write: ({ store }) => ({ save: (url) => store.table(items).saveAll([{ url }]) }),
    })
    .consumer(({ repo }) => ({ add: async (_meta, body) => { await repo.save(body.url) } }))
    .operation(() => ({ add: (url) => [{ url }] }))
    .core(({ repo }) => ({ getUrls: () => repo.urls() }))${deviceLocal === '' ? '' : `\n    .deviceLocal(({ string }) => ({ ${deviceLocal} }))`}
    .define(),
]
`
}
