import { sqlTableName, type TableDef } from '@my/util/sql-store/interface.ts'
import { isPluginDefinition } from '../plugin/definer/index.ts'
import { collectDefinitions } from '../plugin-manager.ts'
import type { PluginDefinition } from '../plugin/type.ts'
import {
  authorOf,
  InvalidPluginError,
  tablePrefixOf,
  type PluginManifest,
} from './manifest.ts'

/*
 * 読み込めた写しの定義を、ビルトインとほかの写しと照らし合わせ、本体の開けるプラグインに入れてよいものを選ぶ
 * (change user-plugins の design の Decision 5)。写しの誤りで端末の層の用意全体を失敗させないため、
 * 端末の層の重なりの検査と同じ集め方 (`collectDefinitions`) で、先に照らし合わせる
 */

/** 読み込みを試した写し */
export type LoadedCopy =
  | {
      name: string
      manifest: PluginManifest
      module: { [name in string]?: unknown }
    }
  | { name: string; error: unknown }

/** 写しの結果 */
export type CopyResult =
  | { status: 'admitted' }
  | { status: 'failed'; error: { name: string; message: string } }

function summaryOf(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/** 写しの core の `plugins` を、この文脈の `definePlugin` が作った定義の配列として読む */
export function pluginsOf(module: {
  [name in string]?: unknown
}): PluginDefinition<any>[] {
  const { plugins } = module
  if (!Array.isArray(plugins) || !plugins.every(isPluginDefinition)) {
    throw new InvalidPluginError(
      "the core entry must export 'plugins', an array of definitions made by definePlugin of @nomie/plugin-api (do not bundle nomie's modules into the copy)"
    )
  }
  return plugins
}

/** 写しの定義が名前の規則 (作者と、テーブルの SQL の名前の接頭辞) に合うかを調べ、合わなければ投げる */
function assertNamingRule(
  manifest: PluginManifest,
  plugins: readonly PluginDefinition<any>[],
  builtin: ReadonlyMap<string, { def: unknown }>
) {
  const author = authorOf(manifest.name)
  if (author === null) {
    throw new InvalidPluginError(`invalid plugin name: ${manifest.name}`)
  }
  if (!plugins.some((def) => def.name === manifest.name)) {
    throw new InvalidPluginError(
      `the core entry has no definition named '${manifest.name}'`
    )
  }
  const prefix = tablePrefixOf(author)
  for (const { def } of collectDefinitions(plugins).values()) {
    if (builtin.get(def.name)?.def === def) {
      continue
    }
    if (authorOf(def.name) !== author) {
      throw new InvalidPluginError(
        `'${def.name}' in the copy of ${manifest.name} must be named ${author}.<name>`
      )
    }
    for (const table of Object.values(
      def.table as { [key in string]: TableDef<string, any> }
    )) {
      const sqlName = sqlTableName(table)
      if (!sqlName.startsWith(prefix)) {
        throw new InvalidPluginError(
          `the table '${sqlName}' of ${def.name} must start with '${prefix}'`
        )
      }
    }
  }
}

/**
 * 写しを名前の順に照らし合わせ、開けるプラグインに入れる定義と、写しごとの結果を返す。
 * 写しは、読み込めない・`plugins` が定義の配列でない・名前の規則に合わない・ビルトインか先に入れた写しと同じ名前の別の定義を持つ、のどれかなら入れない
 */
export function admitUserPlugins(
  builtins: readonly PluginDefinition<any>[],
  copies: readonly LoadedCopy[]
): {
  plugins: PluginDefinition<any>[]
  results: Map<string, CopyResult>
} {
  const builtin = collectDefinitions(builtins)
  let known = builtin
  const admitted: PluginDefinition<any>[] = []
  const results = new Map<string, CopyResult>()
  for (const copy of copies.toSorted((a, b) =>
    a.name < b.name ? -1 : b.name < a.name ? 1 : 0
  )) {
    try {
      if ('error' in copy) {
        throw copy.error
      }
      const plugins = pluginsOf(copy.module)
      assertNamingRule(copy.manifest, plugins, builtin)
      // 重なりは、ビルトインと先に入れた写しを known にして集める (同じ名前の別の定義なら投げる)
      known = new Map([...known, ...collectDefinitions(plugins, known)])
      admitted.push(...plugins)
      results.set(copy.name, { status: 'admitted' })
    } catch (error) {
      results.set(copy.name, { status: 'failed', error: summaryOf(error) })
    }
  }
  return { plugins: admitted, results }
}
