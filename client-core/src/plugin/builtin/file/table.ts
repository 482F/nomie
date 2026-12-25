import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

/**
 * ファイル。中身のバイト列から取れない情報 (名前・日時) と中身の番号を持つ。
 * 中身の列は `remove` で null にする (`add` では `created` のほかは null にならない)
 */
export const files = createTableDef(
  'files',
  ({ string, integer, boolean }) => ({
    id: { type: string(), notNull: true },
    name: { type: string() },
    /** 中身の大きさ (バイト) */
    size: { type: integer() },
    /** 元のファイルの更新日時 (ミリ秒) */
    lastModified: { type: integer() },
    /** 元のファイルの作成日時 (ミリ秒)。取れなかったら null */
    created: { type: integer() },
    /** 中身の番号 */
    blob: { type: string() },
    /** 足した人 (`add` の user)。`remove` の allow が読む */
    addedBy: { type: string() },
    /** 登録日時 (`add` の作成時刻) */
    addedAt: { type: integer(), notNull: true },
    removed: { type: boolean(), notNull: true },
    /** この行を作った `add` の id と lamport (同じ ID の `add` が重なったとき、ログの順で前のものを残すのに使う) */
    operationId: { type: string(), notNull: true },
    lamport: { type: integer(), notNull: true },
  })
)
export type FileRow = ExtractRecordType<typeof files.columns>

/**
 * (ファイル, record) の組ごとの、付いているかどうか。組が主キー。
 * 外した組も行を残す (無いと、外したあとに遅れて届いた前の `attach` で付いてしまう)
 */
export const fileRecords = createTableDef(
  'fileRecords',
  ({ string, integer, boolean }) => ({
    fileId: { notNull: true, references: files.columns.id },
    // 他の持ち主のレコードの ID。持ち主をまたぐ外部キーにしない
    recordId: { type: string(), notNull: true },
    attached: { type: boolean(), notNull: true },
    /** この組に最後に適用した operation の lamport と id (後勝ちの比較に使う) */
    lamport: { type: integer(), notNull: true },
    operationId: { type: string(), notNull: true },
  }),
  // record ごとの一覧 (getAttached) に主キーの索引が効くよう、recordId を先にする
  { primaryKey: ['recordId', 'fileId'] }
)
export type FileRecord = ExtractRecordType<typeof fileRecords.columns>
