import { bytes, schemaTypes, type ObjectSchema } from '@my/util/json/schema.ts'

/*
 * 中身 (blob) の取り寄せの通信の形式: 端末間でやりとりする c2c のメッセージの形。固定ファイル (blob-format.json) はここのスキーマから導く。
 *
 * - コアの形式 (core-format.ts) とは別の版を持つ。変えても operation の同期とワークスペース DB に影響しない
 * - メッセージを変えるときは `blobFormatVersion` を上げ、`UPDATE_FORMAT=1 pnpm run test` で固定ファイルに新しい版を加える
 * - 版はメッセージの最上位の `version` に置き、この位置だけは版をまたいで変えない
 */

/** 中身の取り寄せの通信の版。版が完全に一致しない ally からは取らず、渡さない */
export const blobFormatVersion = 1

const { string, integer, boolean, literal, nullable, array, object } =
  schemaTypes

const version = literal(blobFormatVersion)

/** 中身の取り寄せの c2c のメッセージのスキーマ。要求の `allowMetered` は、渡す側が従量制の回線でも渡してほしいか */
export const blobMessageSchemas = {
  /** 渡せる中身を聞く */
  getHeldBlobs: {
    /** `blobs` は `heldBlobsLimit` 個まで */
    request: object({
      version,
      blobs: array(string()),
      allowMetered: boolean(),
    }),
    /** 聞かれた中身のうち、全部そろっていて渡せるもの */
    response: object({ version, blobs: array(string()) }),
  },
  /** manifest を先頭から `manifestPartSize` バイトずつ取る */
  getBlobManifest: {
    request: object({
      version,
      blob: string(),
      offset: integer(),
      allowMetered: boolean(),
    }),
    /** `offset` から続く部分。渡せなければ null */
    response: object({ version, bytes: nullable(bytes()) }),
  },
  /** かたまりを 1 つ取る */
  getBlobChunk: {
    request: object({
      version,
      blob: string(),
      index: integer(),
      allowMetered: boolean(),
    }),
    /** 渡せなければ null */
    response: object({ version, bytes: nullable(bytes()) }),
  },
  /** 渡せる中身が増えたかもしれないので、聞き直してほしいという知らせ */
  blobsMayBeAvailable: {
    request: object({ version }),
    response: object({ version }),
  },
} as const

/** `getHeldBlobs` の 1 回の要求で聞く番号の数の上限。超えると相手が拒むので、これも版に含む (固定ファイルに入る) */
export const heldBlobsLimit = 1000

/**
 * `getBlobManifest` の 1 回の応答の大きさ (バイト)。受け手は、これより短い応答を最後の部分と読むので、これも版に含む (固定ファイルに入る)
 */
export const manifestPartSize = 256 * 1024

type BlobMessageSchemas = typeof blobMessageSchemas

/** 中身の取り寄せのメソッドの名前 */
export type BlobMethod = keyof BlobMessageSchemas

/** 中身の取り寄せの c2c のメッセージの型 */
export type BlobMessages = {
  [method in BlobMethod]: {
    [kind in keyof BlobMessageSchemas[method]]: BlobMessageSchemas[method][kind] extends ObjectSchema<
      infer T
    >
      ? T
      : never
  }
}
