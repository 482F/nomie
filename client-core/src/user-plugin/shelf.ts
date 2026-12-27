import { isPlainObject } from '@my/util/json/index.ts'
import type { JsonValue } from '../plugin/type.ts'
import {
  filesOf,
  InvalidPluginError,
  parseManifest,
  type PluginManifest,
} from './manifest.ts'
import type { CopyResult } from './admit.ts'

/*
 * 端末に 1 つの、ユーザーのプラグインの写しの置き場所 (change user-plugins の design の Decision 4)。
 * `<名前>/<版>/` に manifest と入口のファイル、`<名前>/current.json` に今の版の記録、`<名前>/status.json` に本体の読み込みの結果を置く。
 * 版の名前はファイルごとの sha256 の組から作る。今の版の記録は、版のフォルダを書き終えてから最後に書く (記録の無い名前は一覧に出さない)。
 * 場所の決め方 (OPFS など) は `ShelfStorage` の実装が決める
 */

/** 置き場所の保存先。パスは区間の配列 (置き場所の根からの相対) */
export type ShelfStorage = {
  /** フォルダの直下の名前 (ファイルとフォルダ)。フォルダが無ければ空 */
  list(path: readonly string[]): Promise<string[]>
  /** ファイルの中身。無ければ null */
  read(path: readonly string[]): Promise<Uint8Array | null>
  /** ファイルを書く (途中のフォルダを作る。あれば中身を置き換える) */
  write(path: readonly string[], data: Uint8Array): Promise<void>
  /** フォルダかファイルを消す (中身ごと)。無ければ何もしない */
  remove(path: readonly string[]): Promise<void>
}

/** 取り込み元 */
export type CopySource =
  | { kind: 'folder'; label: string }
  | { kind: 'https'; url: string }
  /** 手元のソースのフォルダを nomie の中でビルドした */
  | { kind: 'sourceFolder'; label: string }
  /**
   * GitHub のリポジトリかその中のフォルダ (`<owner>/<repo>[/<フォルダ>][@<ref>]`) のソースを nomie の中でビルドした。
   * `commit` は取った commit の sha、`tree` はそのフォルダの木の sha (フォルダの中身だけで決まり、ほかのフォルダを変えた commit では変わらない)
   */
  | { kind: 'github'; repo: string; commit: string; tree: string }

/** 今の版の記録 */
export type CopyRecord = {
  version: string
  /** その版の manifest の `version` */
  manifestVersion: string
  source: CopySource
  /** 取り込んだ時刻 (ISO 8601) */
  installedAt: string
  /** ファイル名 → sha256 (16 進) */
  files: { [file in string]: string }
  /** 前の版 (新しい順、3 つまで)。取り込み元は、その版を取り込んだときのもの (戻すと取り込み元も戻る) */
  previous: {
    version: string
    manifestVersion: string
    source: CopySource
    files: { [file in string]: string }
  }[]
  /** 使うワークスペースとして選んだフォルダの ID (本体が用意のときに登録に足す) */
  workspaces: string[]
}

/** 写しの一覧の項目 */
export type ShelfEntry = {
  name: string
  manifest: PluginManifest
  record: CopyRecord
  /** 本体の最後の読み込みの結果 (まだ読んでいなければ null) */
  status: CopyResult | null
}

export const manifestFileName = 'nomie-plugin.json'
const recordFileName = 'current.json'
const statusFileName = 'status.json'
/** 残す前の版の数 */
export const keptPreviousVersions = 3

const encoder = new TextEncoder()
const decoder = new TextDecoder()

async function sha256(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    data as Uint8Array<ArrayBuffer>
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function parseJson(data: Uint8Array): JsonValue {
  return JSON.parse(decoder.decode(data)) as JsonValue
}

function encodeJson(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value, null, 2))
}

/** ファイル名 → sha256 の組から、版のフォルダの名前を作る */
async function versionOf(files: { [file in string]: string }): Promise<string> {
  const lines = Object.entries(files)
    .toSorted(([a], [b]) => (a < b ? -1 : b < a ? 1 : 0))
    .map(([file, hash]) => `${file}:${hash}\n`)
    .join('')
  return (await sha256(encoder.encode(lines))).slice(0, 32)
}

function isRecord(value: unknown): value is CopyRecord {
  return (
    isPlainObject(value) &&
    typeof value['version'] === 'string' &&
    typeof value['files'] === 'object' &&
    Array.isArray(value['previous']) &&
    Array.isArray(value['workspaces'])
  )
}

/** 写しの中身 (manifest と、入口のファイル名 → 中身) */
export type CopyFiles = {
  manifest: PluginManifest
  files: ReadonlyMap<string, Uint8Array>
}

/** manifest のファイルの中身を読む。JSON でないか、形や規則に合わなければ `InvalidPluginError` */
export function parseManifestData(data: Uint8Array): PluginManifest {
  let json: JsonValue
  try {
    json = parseJson(data)
  } catch {
    throw new InvalidPluginError(`${manifestFileName} is not JSON`)
  }
  return parseManifest(json)
}

/** 取り込むファイル (manifest を含む、ファイル名 → 中身) から、manifest と入口のファイルを取り出す。足りなければ `InvalidPluginError` */
export function copyFilesOf(files: ReadonlyMap<string, Uint8Array>): CopyFiles {
  const manifestData = files.get(manifestFileName)
  if (manifestData === undefined) {
    throw new InvalidPluginError(`${manifestFileName} is missing`)
  }
  const manifest = parseManifestData(manifestData)
  const entries = new Map<string, Uint8Array>()
  for (const file of filesOf(manifest)) {
    const data = files.get(file)
    if (data === undefined) {
      throw new InvalidPluginError(`${file} in the manifest is missing`)
    }
    entries.set(file, data)
  }
  return { manifest, files: entries }
}

export function createPluginShelf(storage: ShelfStorage) {
  async function readRecord(name: string): Promise<CopyRecord | null> {
    const data = await storage.read([name, recordFileName])
    if (data === null) {
      return null
    }
    const value = parseJson(data)
    return isRecord(value) ? value : null
  }

  async function writeRecord(name: string, record: CopyRecord) {
    await storage.write([name, recordFileName], encodeJson(record))
  }

  /** 版のフォルダのファイルを読み、記録の sha256 と照らし合わせる */
  async function readVersion(
    name: string,
    version: { version: string; files: { [file in string]: string } }
  ): Promise<CopyFiles> {
    const files = new Map<string, Uint8Array>()
    for (const [file, hash] of Object.entries({
      [manifestFileName]: '',
      ...version.files,
    })) {
      const data = await storage.read([name, version.version, file])
      if (data === null) {
        throw new InvalidPluginError(`${file} of ${name} is missing`)
      }
      if (file !== manifestFileName && (await sha256(data)) !== hash) {
        throw new InvalidPluginError(
          `${file} of ${name} does not match the recorded sha256`
        )
      }
      files.set(file, data)
    }
    const copy = copyFilesOf(files)
    if (copy.manifest.name !== name) {
      throw new InvalidPluginError(`the manifest of ${name} has another name`)
    }
    return copy
  }

  /** 記録に無い版のフォルダを消す (消せなくても読まないので、失敗はコンソールに出すだけ) */
  async function sweep(name: string, record: CopyRecord) {
    const keep = new Set([
      recordFileName,
      statusFileName,
      record.version,
      ...record.previous.map(({ version }) => version),
    ])
    for (const entry of await storage.list([name])) {
      if (!keep.has(entry)) {
        await storage.remove([name, entry]).catch((error: unknown) => {
          console.error(
            'failed to remove an old version of a plugin copy',
            error
          )
        })
      }
    }
  }

  return {
    /** 写しの一覧 (名前の順)。今の版の記録の無い名前と、manifest を読めない写しは出さない */
    async list(): Promise<ShelfEntry[]> {
      const entries: ShelfEntry[] = []
      for (const name of (await storage.list([])).toSorted()) {
        try {
          const record = await readRecord(name)
          if (record === null) {
            continue
          }
          const manifestData = await storage.read([
            name,
            record.version,
            manifestFileName,
          ])
          if (manifestData === null) {
            continue
          }
          const statusData = await storage.read([name, statusFileName])
          entries.push({
            name,
            manifest: parseManifest(parseJson(manifestData)),
            record,
            status:
              statusData === null
                ? null
                : (parseJson(statusData) as CopyResult),
          })
        } catch (error) {
          console.error(`failed to read the plugin copy ${name}`, error)
        }
      }
      return entries
    },
    /** 今の版の中身。中身が記録と違えば `InvalidPluginError` */
    async read(name: string): Promise<CopyFiles> {
      const record = await readRecord(name)
      if (record === null) {
        throw new InvalidPluginError(`no copy named ${name}`)
      }
      return await readVersion(name, record)
    },
    /** 前の版の中身 (無ければ null)。取り込み直すときの形式の比べに使う */
    async readCurrentIfAny(name: string): Promise<CopyFiles | null> {
      const record = await readRecord(name)
      return record === null ? null : await readVersion(name, record)
    },
    /**
     * 写しを取り込む。前の版と sha256 が違うファイルの名前を返す (初めての取り込みは、すべてのファイル)。
     * 同じ中身なら版のフォルダを書き直さない。前の版は 3 つまで残す
     */
    async install(
      copy: CopyFiles,
      source: CopySource,
      manifestData: Uint8Array
    ): Promise<{ name: string; changed: string[] }> {
      const { name } = copy.manifest
      const files: { [file in string]: string } = {}
      for (const [file, data] of copy.files) {
        files[file] = await sha256(data)
      }
      const version = await versionOf({
        ...files,
        [manifestFileName]: await sha256(manifestData),
      })
      const current = await readRecord(name)
      if (current?.version !== version) {
        await storage.write([name, version, manifestFileName], manifestData)
        for (const [file, data] of copy.files) {
          await storage.write([name, version, file], data)
        }
      }
      const changed = [
        ...new Set([
          ...Object.keys(files),
          ...Object.keys(current?.files ?? {}),
        ]),
      ]
        .filter((file) => current?.files[file] !== files[file])
        .toSorted()
      const previous =
        current === null || current.version === version
          ? (current?.previous ?? [])
          : [
              {
                version: current.version,
                manifestVersion: current.manifestVersion,
                source: current.source,
                files: current.files,
              },
              ...current.previous.filter((entry) => entry.version !== version),
            ].slice(0, keptPreviousVersions)
      const record: CopyRecord = {
        version,
        manifestVersion: copy.manifest.version,
        source,
        installedAt: new Date().toISOString(),
        files,
        previous,
        workspaces: current?.workspaces ?? [],
      }
      await writeRecord(name, record)
      await sweep(name, record)
      return { name, changed }
    },
    /** 1 つ前の版に戻す (コードと取り込み元だけ。書いた operation は戻らない)。前の版が無ければ例外 */
    async rollback(name: string): Promise<void> {
      const current = await readRecord(name)
      const [back, ...rest] = current?.previous ?? []
      if (current === null || back === undefined) {
        throw new Error(`no previous version of ${name}`)
      }
      await readVersion(name, back)
      await writeRecord(name, {
        ...current,
        version: back.version,
        manifestVersion: back.manifestVersion,
        source: back.source,
        files: back.files,
        previous: [
          {
            version: current.version,
            manifestVersion: current.manifestVersion,
            source: current.source,
            files: current.files,
          },
          ...rest,
        ].slice(0, keptPreviousVersions),
      })
    },
    /** 写しを消す (それを使う登録の名前の一覧は変えない) */
    async remove(name: string): Promise<void> {
      await storage.remove([name])
    },
    /** 使うワークスペースの一覧を置き換える */
    async setWorkspaces(name: string, folders: readonly string[]) {
      const current = await readRecord(name)
      if (current === null) {
        throw new Error(`no copy named ${name}`)
      }
      await writeRecord(name, { ...current, workspaces: [...new Set(folders)] })
    },
    /** 本体の読み込みの結果を書く */
    async writeStatus(name: string, result: CopyResult) {
      await storage.write([name, statusFileName], encodeJson(result))
    },
  }
}

export type PluginShelf = ReturnType<typeof createPluginShelf>
