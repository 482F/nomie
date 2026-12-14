import type { Json } from '@my/util/json/index.ts'
import { serializeSchema } from '@my/util/json/schema.ts'
import {
  serializeTableDef,
  sqlTableName,
  type TableDef,
} from '@my/util/sql-store/interface.ts'
import type { TableDefs } from './plugin/store.ts'
import type { PluginSchema } from './plugin/type.ts'

/**
 * プラグインか索引の提供者の今の形式。JSON の値で、画面と本体の境を越えて定義を照合するのに使い (`select`・`open`)、
 * 形式の固定 (m2) が固定ファイルと比べる
 */
export type PluginFormat = {
  /** type ごとの、今の版と body のスキーマの直列化 */
  bodies: { [type in string]: { version: number; body: Json } }
  /** SQL のテーブル名ごとのテーブル定義の直列化 */
  tables: { [table in string]: Json }
}

/**
 * プラグインか索引の提供者の今の形式を直列化する。
 * 索引の提供者は operation を持たない (`schema` が無い) ので、`bodies` は空になる
 */
export function describePluginFormat(plugin: {
  readonly schema?: PluginSchema
  readonly table: TableDefs
}): PluginFormat {
  const tableDefs = Object.values(plugin.table) as TableDef<string, any>[]
  return {
    bodies: Object.fromEntries(
      Object.entries(plugin.schema ?? {}).map(([type, { version, body }]) => [
        type,
        { version, body: serializeSchema(body) },
      ])
    ),
    tables: Object.fromEntries(
      tableDefs.map((def) => [sqlTableName(def), serializeTableDef(def)])
    ),
  }
}

/**
 * 2 つの形式が等しいか。オブジェクトはキーの順によらず、配列は順も含めて比べる
 * (形式は JSON の値なので、境を越えてもキーの順のほかは変わらない)
 */
export function isSamePluginFormat(a: PluginFormat, b: PluginFormat): boolean {
  return isSameJson(a, b)
}

/**
 * 2 つの JSON の値が等しいか。オブジェクトはキーの順によらず、配列は順も含めて比べる
 * (プラグインの形式の照合と、DB の形式の記録の照合が共有する)
 */
export function isSameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => isSameJson(item, b[i]))
    )
  }
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null
  ) {
    return false
  }
  const aEntries = Object.entries(a)
  return (
    aEntries.length === Object.keys(b).length &&
    aEntries.every(
      ([key, value]) =>
        Object.hasOwn(b, key) &&
        isSameJson(value, (b as { [key in string]: unknown })[key])
    )
  )
}
