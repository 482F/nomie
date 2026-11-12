import { isUuidv7 } from '@my/util/id/uuidv7.ts'
import {
  findMismatch,
  formatSchemaPath,
  jsonObject,
  schemaTypes,
  type Infer,
  type ObjectSchema,
  type SchemaMismatch,
} from '@my/util/json/schema.ts'
import type { RawResult } from '@my/util/result/index.ts'

/*
 * コアの形式: operation の付帯情報の項目 (外枠) と、端末間でやりとりする c2c のメッセージの形。
 * 型・検査・固定ファイル (core-format.json) はここのスキーマから導く。
 *
 * - メッセージを変えるときは `coreFormatVersion` を上げ、`UPDATE_FORMAT=1 pnpm run test` で固定ファイルに新しい版を加える
 * - 版はメッセージの最上位の `version` に置き、この位置だけは版をまたいで変えない (版の違う端末を、形を見る前に見分けるため)
 */

/** コアの形式の版。版が完全に一致しない ally とは同期しない */
export const coreFormatVersion = 1

const { string, integer, boolean, literal, nullable, array, object } =
  schemaTypes

/** ログに記録した operation (外枠)。body の形は (plugin, type, version) で決まるので、外枠では JSON のオブジェクトであることだけを見る */
export const stampedOperationSchema = object({
  /** UUIDv7。operation を一意に表し、先頭 48 bit が作成時刻 */
  id: string(),
  plugin: string(),
  /** operation を生成した端末の actorId */
  actor: string(),
  /** (plugin, actor) ごとに 1 から始まる連番 */
  seq: integer(),
  /** Lamport タイムスタンプ */
  lamport: integer(),
  type: string(),
  /** その type の body の版 */
  version: integer(),
  /** operation を生成したユーザの ID。ログインしていなければ null */
  user: nullable(string()),
  body: jsonObject(),
})

/** ログに記録した operation。付帯情報と、(plugin, actor) ごとに 1 から始まる連番を持つ */
export type StampedOperation = Infer<typeof stampedOperationSchema>

const version = literal(coreFormatVersion)

/**
 * c2c のメッセージのスキーマ。`operate` の応答は中身を運ばない `null` なので持たない。
 * `getPluginNames` は引数を持たない
 */
export const messageSchemas = {
  getPluginNames: {
    /** 読み込んでいるプラグインの名前の一覧 */
    response: object({ version, plugins: array(string()) }),
  },
  getOperationsAfter: {
    /**
     * 要求した側のプラグインの一覧と summary。
     * summary の各組は、その (plugin, actor) について 1 から欠けずに持っている seq の最大値
     */
    request: object({
      version,
      plugins: array(string()),
      summary: array(
        object({ plugin: string(), actor: string(), seq: integer() })
      ),
    }),
    /** `hasMore` が真なら、返した operation を反映した summary で再び求めると続きが返る */
    response: object({
      version,
      operations: array(stampedOperationSchema),
      hasMore: boolean(),
    }),
  },
  operate: {
    /** 生成された operation */
    request: object({ version, operations: array(stampedOperationSchema) }),
  },
} as const

type MessageSchemas = typeof messageSchemas

/** c2c のメッセージの型 */
export type Messages = {
  [method in keyof MessageSchemas]: {
    [kind in keyof MessageSchemas[method]]: MessageSchemas[method][kind] extends ObjectSchema<
      infer T
    >
      ? T
      : never
  }
}

/** 受信したメッセージの最上位の `version`。オブジェクトでないか、`version` が無ければ undefined */
export function messageVersion(message: unknown): unknown {
  return typeof message === 'object' &&
    message !== null &&
    !Array.isArray(message) &&
    Object.hasOwn(message, 'version')
    ? (message as { version: unknown }).version
    : undefined
}

/**
 * 受信したメッセージがスキーマに合わなければ、最初に合わなかった位置と期待した型を返す。
 * `operations` は配列であることだけを見る (要素は受け取った側が 1 件ずつ `checkStampedOperation` で検査し、不正なものだけを捨てる)
 */
export function findMessageMismatch(
  schema: ObjectSchema,
  message: unknown
): SchemaMismatch | undefined {
  if (
    !Object.hasOwn(schema.entries, 'operations') ||
    typeof message !== 'object' ||
    message === null ||
    Array.isArray(message)
  ) {
    return findMismatch(schema, message)
  }
  const { operations, ...rest } = message as { [key in string]: unknown }
  if (!Array.isArray(operations)) {
    return { path: ['operations'], expected: 'array' }
  }
  const { operations: _, ...entries } = schema.entries
  return findMismatch({ kind: 'object', entries }, rest)
}

/**
 * 受信した operation の外枠を検査する。
 * スキーマの検査に、DSL で書けない検査 (`id` が小文字の UUIDv7 の形、`seq` `lamport` `version` が 1 以上) を足したもの。
 *
 * DSL の外の検査は固定ファイルに載らず、変えても形式の検査で検出されない。
 * 条件を緩める (今は捨てる値を受け入れる) ときは、コアの形式の版を上げること
 */
export function checkStampedOperation(
  value: unknown
): RawResult<StampedOperation, string> {
  const mismatch = findMismatch(stampedOperationSchema, value)
  if (mismatch) {
    return {
      succeeded: false,
      error: `invalid operation at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`,
    }
  }
  const operation = value as StampedOperation
  if (!isUuidv7(operation.id)) {
    return {
      succeeded: false,
      error: `invalid operation id: ${operation.id} is not a lowercase UUIDv7`,
    }
  }
  for (const key of ['seq', 'lamport', 'version'] as const) {
    if (operation[key] < 1) {
      return {
        succeeded: false,
        error: `invalid operation ${key}: ${operation[key]} is less than 1`,
      }
    }
  }
  return { succeeded: true, value: operation }
}
