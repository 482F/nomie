import { isPlainObject } from '@my/util/json/index.ts'
import type { JsonValue } from '../plugin/type.ts'

/*
 * ユーザーのプラグインの manifest (`nomie-plugin.json`) と名前の規則 (change user-plugins の design の Decision 1 と、ユーザーが判断する点の 3)。
 * 形と規則はここの 1 か所に書く。manifest の形と名前の規則は、作ったプラグインのリポジトリに残る (戻すとプラグインの作り直しが要る)
 */

/** 読み込める `apiVersion`。共有のモジュールの入口から名前を消すか型を変えたら上げる */
export const pluginApiVersion = 1

/**
 * 写しをビルドした共有のモジュールの版 (共有のモジュールの名前 → 版の文字列。change plugin-shared-libs の design の Decision 2)。
 * 読むときは名前と値が文字列であることだけを確かめ、版の書き方は読み込み手が照らすときに確かめる
 * (manifest を読めない写しは置き場所の一覧から消えるので、名前の一覧を後で減らしても写しを消さないため)
 */
export type BuiltWith = { readonly [specifier in string]?: string }

/** manifest */
export type PluginManifest = {
  /** `<作者>.<名前>` */
  name: string
  version: string
  apiVersion: typeof pluginApiVersion
  /** 本体で動く入口のファイル名 */
  core: string | null
  /** ページで動く入口のファイル名 */
  ui: string | null
  /** ページに足す CSS のファイル名 */
  style: string | null
  /** 写しをビルドした共有のモジュールの版 (無ければ空) */
  builtWith: BuiltWith
}

/** manifest か写しの名前が、形や規則に合わない */
export class InvalidPluginError extends Error {
  override name = 'InvalidPluginError'
}

const segment = '[a-z][a-z0-9-]*'
const namePattern = new RegExp(`^(${segment})\\.${segment}$`)

/** ユーザーのプラグイン (と、その写しの中の定義・索引の提供者・UI プラグイン) の名前の作者。規則に合わなければ null */
export function authorOf(name: string): string | null {
  return namePattern.exec(name)?.[1] ?? null
}

/** 作者のテーブルの SQL の名前の接頭辞 (`<作者>__`。作者の `-` は `_`) */
export function tablePrefixOf(author: string): string {
  return `${author.replaceAll('-', '_')}__`
}

/** 入口のファイル名として使えるか (同じフォルダの中のファイル) */
function isFileName(value: string): boolean {
  return (
    value !== '' &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes('..')
  )
}

function fileOrNull(
  object: { readonly [key in string]: unknown },
  key: 'core' | 'ui' | 'style'
): string | null {
  const value = object[key]
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== 'string' || !isFileName(value)) {
    throw new InvalidPluginError(`'${key}' of the manifest is not a file name`)
  }
  return value
}

function builtWithOf(value: JsonValue | undefined): BuiltWith {
  if (value === undefined || value === null) {
    return {}
  }
  if (
    !isPlainObject(value) ||
    !Object.values(value).every((version) => typeof version === 'string')
  ) {
    throw new InvalidPluginError(
      `'builtWith' of the manifest must map module names to version strings`
    )
  }
  return value as BuiltWith
}

/** JSON の値を manifest として読む。形や規則に合わなければ `InvalidPluginError` を投げる */
export function parseManifest(value: JsonValue): PluginManifest {
  if (!isPlainObject(value)) {
    throw new InvalidPluginError('the manifest is not an object')
  }
  const { name, version, apiVersion } = value
  if (typeof name !== 'string' || authorOf(name) === null) {
    throw new InvalidPluginError(
      `'name' of the manifest must be <author>.<name> ([a-z][a-z0-9-]*): ${JSON.stringify(name)}`
    )
  }
  if (typeof version !== 'string' || version === '') {
    throw new InvalidPluginError(`'version' of the manifest is not a string`)
  }
  if (apiVersion !== pluginApiVersion) {
    throw new InvalidPluginError(
      `'apiVersion' of the manifest must be ${pluginApiVersion}: ${JSON.stringify(apiVersion)}`
    )
  }
  const core = fileOrNull(value, 'core')
  const ui = fileOrNull(value, 'ui')
  const style = fileOrNull(value, 'style')
  if (core === null && ui === null) {
    throw new InvalidPluginError('the manifest has neither core nor ui')
  }
  return {
    name,
    version,
    apiVersion,
    core,
    ui,
    style,
    builtWith: builtWithOf(value['builtWith']),
  }
}

/** 入口のファイル名の一覧 (重なりを除く) */
export function filesOf(manifest: PluginManifest): string[] {
  return [
    ...new Set(
      [manifest.core, manifest.ui, manifest.style].filter(
        (file): file is string => file !== null
      )
    ),
  ]
}
