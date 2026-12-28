import * as pluginApi from '../plugin-api.ts'
import type { PluginDefinition } from '../plugin/type.ts'
import { admitUserPlugins, type CopyResult, type LoadedCopy } from './admit.ts'
import {
  createPluginLoader,
  type ImportModule,
  type SharedVersions,
} from './load.ts'
import { InvalidPluginError } from './manifest.ts'
import type { PluginShelf } from './shelf.ts'

/*
 * 本体が用意の前に、写しの core を読み込んで照らし合わせる (change user-plugins の design の Decision 5)。
 * 写しごとの結果を置き場所に書き (画面のプラグインの画面が読む)、開けるプラグインに加える定義と、フォルダごとに足す名前を返す
 */

/** 1 つの写しの読み込み (`import()` の決着) を待つ上限 (終わらない top-level await を失敗にする) */
export const loadTimeoutMs = 10_000

/** 本体の共有のモジュール */
export const hostSharedModules: ReadonlyMap<string, object> = new Map([
  ['@nomie/plugin-api', pluginApi],
])

/** 本体の共有のモジュールの版 (版を持つものは無い) */
export const hostSharedVersions: SharedVersions = {}

const decoder = new TextDecoder()

/** 上限までに決着しなければ失敗にする */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new InvalidPluginError(
              `${label} did not finish loading within ${timeoutMs} ms`
            )
          ),
        timeoutMs
      )
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * 写しの一覧の core を読み込み、ビルトインと照らし合わせる。core の無い写し (ui だけ) は、本体では何もせずに通す。
 * 結果を書けなくても、読み込みは続ける (コンソールに出す)
 */
export async function loadUserPlugins({
  shelf,
  builtins,
  importModule,
  timeoutMs = loadTimeoutMs,
}: {
  shelf: PluginShelf
  builtins: readonly PluginDefinition<any>[]
  importModule: ImportModule
  timeoutMs?: number
}): Promise<{
  plugins: PluginDefinition<any>[]
  ensurePluginsByFolder: Map<string, string[]>
}> {
  const loader = createPluginLoader({
    shared: hostSharedModules,
    versions: hostSharedVersions,
    importModule,
  })
  const entries = await shelf.list()
  const copies: LoadedCopy[] = []
  const results = new Map<string, CopyResult>()
  for (const entry of entries) {
    const { name, manifest } = entry
    if (manifest.core === null) {
      results.set(name, { status: 'admitted' })
      continue
    }
    try {
      const copy = await shelf.read(name)
      const text = decoder.decode(copy.files.get(manifest.core))
      const module = await withTimeout(
        loader.load(text, manifest.builtWith),
        timeoutMs,
        name
      )
      copies.push({ name, manifest: copy.manifest, module })
    } catch (error) {
      copies.push({ name, error })
    }
  }
  const admitted = admitUserPlugins(builtins, copies)
  for (const [name, result] of admitted.results) {
    results.set(name, result)
  }
  const ensurePluginsByFolder = new Map<string, string[]>()
  for (const entry of entries) {
    const result = results.get(entry.name)
    await shelf
      .writeStatus(entry.name, result ?? { status: 'admitted' })
      .catch((error: unknown) => {
        console.error(`failed to write the load result of ${entry.name}`, error)
      })
    if (result?.status !== 'admitted' || entry.manifest.core === null) {
      continue
    }
    for (const folder of entry.record.workspaces) {
      ensurePluginsByFolder.set(folder, [
        ...(ensurePluginsByFolder.get(folder) ?? []),
        entry.name,
      ])
    }
  }
  return { plugins: admitted.plugins, ensurePluginsByFolder }
}
