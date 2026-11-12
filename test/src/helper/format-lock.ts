import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { Json } from '@my/util/json/index.ts'
import { serializeSchema, type SchemaNode } from '@my/util/json/schema.ts'
import {
  serializeTableDef,
  sqlTableName,
  type TableDef,
} from '@my/util/sql-store/interface.ts'
import type { TableDefs } from '@nomie/client-core/plugin/store.ts'
import type { PluginSchema } from '@nomie/client-core/plugin/type.ts'
import * as prettier from 'prettier'

/*
 * 形式の固定 (m2)。通信と保存に載る形式 (body のスキーマとテーブル定義、コアの形式のメッセージ) を固定ファイルに残し、
 * 許されない変化を検出する。検査と更新は同じ関数を使い、`UPDATE_FORMAT=1` のときだけ固定ファイルを書く。
 */

/** プラグインの固定ファイル (`format.json`) の中身 */
export type PluginFormatLock = {
  /** type ごと、版ごとの body のスキーマの直列化 */
  bodies: { [type in string]: { [version in string]: Json } }
  /** SQL のテーブル名ごとのテーブル定義の直列化 (今の定義) */
  tables: { [table in string]: Json }
}

/** プラグインの今の形式 */
export type PluginFormat = {
  /** type ごとの、今の版と body のスキーマの直列化 */
  bodies: { [type in string]: { version: number; body: Json } }
  tables: { [table in string]: Json }
}

/** 形式の検査で見つかった違反 */
export type FormatViolation =
  | { kind: 'changedBody'; plugin: string; type: string; version: number }
  | { kind: 'removedType'; plugin: string; type: string }
  | {
      kind: 'loweredVersion'
      plugin: string
      type: string
      version: number
      lockedVersion: number
    }
  | { kind: 'unlockedBody'; plugin: string; type: string; version: number }
  | { kind: 'changedTables'; plugin: string }
  | { kind: 'missingLockFile'; plugin: string }
  | { kind: 'unknownPlugin'; plugin: string }
  | { kind: 'changedCoreFormat'; version: number }
  | { kind: 'unlockedCoreFormat'; version: number }
  | { kind: 'loweredCoreFormatVersion'; version: number; lockedVersion: number }

/** コアの形式の、メッセージごとのスキーマの直列化 (メソッド → 要求か応答か → スキーマ) */
export type CoreFormat = {
  [method in string]: { [kind in string]: Json }
}

/** コアの形式の固定ファイル (`core-format.json`) の中身。コアの形式の版ごとの、メッセージのスキーマの直列化 */
export type CoreFormatLock = { [version in string]: CoreFormat }

/** コアの形式の固定ファイル */
export const coreFormatLockPath = fileURLToPath(
  new URL('../../../client-core/src/core-format.json', import.meta.url)
)

/** ビルトインのプラグインの定義があるディレクトリ。固定ファイルは `<プラグイン名>/format.json` に置く */
export const builtinPluginDir = fileURLToPath(
  new URL('../../../client-core/src/plugin/builtin/', import.meta.url)
)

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
 * プラグインの今の形式と固定ファイルを比べ、違反を列挙する。
 * - 固定済みの (type, 版) の body のスキーマが変わった
 * - 固定済みの type が定義から消えた
 * - 定義の type の版が、その type の固定済みの最大の版より低い
 * - 定義にある (type, 版) が固定されていない
 * - テーブル定義が固定ファイルのものと違う
 * - 固定ファイルが無い
 */
export function checkPluginFormat(
  plugin: string,
  current: PluginFormat,
  lock: PluginFormatLock | undefined
): FormatViolation[] {
  if (!lock) {
    return [{ kind: 'missingLockFile', plugin }]
  }
  const violations: FormatViolation[] = []
  for (const type of Object.keys(lock.bodies)) {
    if (!Object.hasOwn(current.bodies, type)) {
      violations.push({ kind: 'removedType', plugin, type })
    }
  }
  for (const [type, { version, body }] of Object.entries(current.bodies)) {
    const lockedVersions = Object.hasOwn(lock.bodies, type)
      ? lock.bodies[type]!
      : {}
    const lockedBody = Object.hasOwn(lockedVersions, String(version))
      ? lockedVersions[String(version)]
      : undefined
    const maxLockedVersion = Math.max(
      0,
      ...Object.keys(lockedVersions).map(Number)
    )
    if (version < maxLockedVersion) {
      violations.push({
        kind: 'loweredVersion',
        plugin,
        type,
        version,
        lockedVersion: maxLockedVersion,
      })
    }
    if (lockedBody === undefined) {
      violations.push({ kind: 'unlockedBody', plugin, type, version })
    } else if (!isDeepStrictEqual(lockedBody, body)) {
      violations.push({ kind: 'changedBody', plugin, type, version })
    }
  }
  if (!isDeepStrictEqual(lock.tables, current.tables)) {
    violations.push({ kind: 'changedTables', plugin })
  }
  return violations
}

/** コアの形式のメッセージのスキーマを直列化する */
export function describeCoreFormat(messageSchemas: {
  readonly [method in string]: { readonly [kind in string]: SchemaNode }
}): CoreFormat {
  return Object.fromEntries(
    Object.entries(messageSchemas).map(([method, kinds]) => [
      method,
      Object.fromEntries(
        Object.entries(kinds).map(([kind, schema]) => [
          kind,
          serializeSchema(schema),
        ])
      ),
    ])
  )
}

/**
 * コアの形式の今の版と固定ファイルを比べ、違反を列挙する。
 * - 今の版のメッセージのスキーマが、固定ファイルのその版のものと違う
 * - 今の版が固定されていない (固定ファイルが無い場合を含む)
 * - 今の版より大きい版が固定されている
 */
export function checkCoreFormat(
  version: number,
  current: CoreFormat,
  lock: CoreFormatLock | undefined
): FormatViolation[] {
  const violations: FormatViolation[] = []
  const lockedVersion = Math.max(0, ...Object.keys(lock ?? {}).map(Number))
  if (version < lockedVersion) {
    violations.push({
      kind: 'loweredCoreFormatVersion',
      version,
      lockedVersion,
    })
  }
  const locked =
    lock && Object.hasOwn(lock, String(version))
      ? lock[String(version)]
      : undefined
  if (locked === undefined) {
    violations.push({ kind: 'unlockedCoreFormat', version })
  } else if (!isDeepStrictEqual(locked, current)) {
    violations.push({ kind: 'changedCoreFormat', version })
  }
  return violations
}

/**
 * 更新用の実行で書く、コアの形式の固定ファイルの中身を返す。
 * 今の版が固定されていなければ加えるだけで、固定済みの版の変更と版の低下は書き換えない
 */
export function updateCoreFormatLock(
  version: number,
  current: CoreFormat,
  lock: CoreFormatLock | undefined
): CoreFormatLock {
  const updated = structuredClone(lock ?? {})
  if (!Object.hasOwn(updated, String(version))) {
    updated[String(version)] = current
  }
  return updated
}

/**
 * 固定ファイルがあって、ビルトインの一覧に無いプラグインか索引の提供者を列挙する。
 * `builtinPlugins` には、プラグインの一覧と索引の提供者の一覧の名前の和を渡す
 */
export function checkLockedPlugins(
  builtinPlugins: readonly string[],
  lockedPlugins: readonly string[]
): FormatViolation[] {
  return lockedPlugins
    .filter((plugin) => !builtinPlugins.includes(plugin))
    .map((plugin) => ({ kind: 'unknownPlugin', plugin }))
}

/**
 * 更新用の実行で書く固定ファイルの中身を返す。
 * 固定されていない (type, 版) の追加、固定ファイルの無いプラグインの作成、テーブル定義の上書きだけを行い、
 * 固定済みの (type, 版) の変更、type の消失、版の低下は書き換えない (検査で失敗したままにし、固定ファイルを手で直させる)
 */
export function updatePluginLock(
  current: PluginFormat,
  lock: PluginFormatLock | undefined
): PluginFormatLock {
  const bodies = structuredClone(lock?.bodies ?? {})
  for (const [type, { version, body }] of Object.entries(current.bodies)) {
    const versions = Object.hasOwn(bodies, type) ? bodies[type]! : {}
    bodies[type] = versions
    if (!Object.hasOwn(versions, String(version))) {
      versions[String(version)] = body
    }
  }
  return { bodies, tables: current.tables }
}

/** 違反を、プラグイン・type・版と直し方を含むメッセージにする */
export function describeViolation(violation: FormatViolation): string {
  const howToUpdate = '更新用の実行 (`UPDATE_FORMAT=1 pnpm run test`) をする'
  const byHand = '固定ファイルを手で直す (配布した形式を消してよいかを確かめる)'
  switch (violation.kind) {
    case 'changedBody':
      return `${violation.plugin}.${violation.type} の版 ${violation.version} の body のスキーマが固定と違う。版を上げてから、${howToUpdate}`
    case 'removedType':
      return `${violation.plugin}.${violation.type} が定義から消えた。type を戻すか、${byHand}`
    case 'loweredVersion':
      return `${violation.plugin}.${violation.type} の版 ${violation.version} が、固定済みの最大の版 ${violation.lockedVersion} より低い。版を戻すか、${byHand}`
    case 'unlockedBody':
      return `${violation.plugin}.${violation.type} の版 ${violation.version} が固定されていない。${howToUpdate}`
    case 'changedTables':
      return `${violation.plugin} のテーブル定義が固定と違う。${howToUpdate}`
    case 'missingLockFile':
      return `${violation.plugin} の固定ファイルが無い。${howToUpdate}`
    case 'unknownPlugin':
      return `${violation.plugin} の固定ファイルがあるが、ビルトインのプラグインと索引の提供者のどちらの一覧にも無い。一覧に戻すか、${byHand}`
    case 'changedCoreFormat':
      return `コアの形式の版 ${violation.version} のメッセージのスキーマが固定と違う。コアの形式の版 (client-core/src/core-format.ts の coreFormatVersion) を上げてから、${howToUpdate}`
    case 'unlockedCoreFormat':
      return `コアの形式の版 ${violation.version} が固定されていない。${howToUpdate}`
    case 'loweredCoreFormatVersion':
      return `コアの形式の版 ${violation.version} が、固定済みの最大の版 ${violation.lockedVersion} より低い。版を戻すか、${byHand}`
  }
}

/** ディレクトリの下の `<プラグイン名>/format.json` をすべて読む */
export async function readPluginFormatLocks(
  dir: string
): Promise<Map<string, PluginFormatLock>> {
  const locks = new Map<string, PluginFormatLock>()
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const text = await readFile(join(dir, entry.name, 'format.json'), 'utf8')
      .then((text): string | undefined => text)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return undefined
        }
        throw error
      })
    if (text !== undefined) {
      locks.set(entry.name, JSON.parse(text) as PluginFormatLock)
    }
  }
  return locks
}

/** コアの形式の固定ファイルを読む。無ければ undefined */
export async function readCoreFormatLock(
  path: string
): Promise<CoreFormatLock | undefined> {
  const text = await readFile(path, 'utf8')
    .then((text): string | undefined => text)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return undefined
      }
      throw error
    })
  return text === undefined ? undefined : (JSON.parse(text) as CoreFormatLock)
}

/** コアの形式の固定ファイルを、prettier で整形して書く */
export async function writeCoreFormatLock(path: string, lock: CoreFormatLock) {
  await writeJson(path, lock)
}

/** JSON を、手で直したものと形が揃うように prettier で整形して書く (収束の固定ファイルも使う) */
export async function writeJson(path: string, value: Json) {
  const options = await prettier.resolveConfig(path)
  await writeFile(
    path,
    await prettier.format(JSON.stringify(value), { ...options, parser: 'json' })
  )
}

/** 固定ファイルを、手で直したものと形が揃うように prettier で整形して書く */
export async function writePluginFormatLock(
  dir: string,
  plugin: string,
  lock: PluginFormatLock
) {
  await writeJson(join(dir, plugin, 'format.json'), lock)
}
