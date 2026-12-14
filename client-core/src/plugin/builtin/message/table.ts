import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

export const messages = createTableDef(
  'messages',
  ({ string, integer, boolean }) => ({
    id: {
      type: string(),
      notNull: true,
    },
    /** 投稿者 (post の operation の user) */
    author: {
      type: string(),
    },
    /** 作成時刻 (post の operation の作成時刻) */
    createdAt: {
      type: integer(),
      notNull: true,
    },
    /** 削除済みか。削除の取り消しは無い */
    deleted: {
      type: boolean(),
      notNull: true,
    },
    /** message を作った post の operation の id (同じ messageId の post が重なったとき、ログの順で前のものを残すのに使う) */
    postId: {
      type: string(),
      notNull: true,
    },
    /** message を作った post の operation の lamport */
    postLamport: {
      type: integer(),
      notNull: true,
    },
  })
)
export type Message = ExtractRecordType<typeof messages.columns>

/** 版。id は版を作った operation (post か edit) の id */
export const messageVersions = createTableDef(
  'messageVersions',
  ({ string, integer }) => ({
    id: {
      type: string(),
      notNull: true,
    },
    messageId: {
      notNull: true,
      references: messages.columns.id,
    },
    text: {
      type: string(),
      notNull: true,
    },
    /** 版を作った operation の user */
    user: {
      type: string(),
    },
    /** 版を作った operation の lamport (表示する版の LWW に使う) */
    lamport: {
      type: integer(),
      notNull: true,
    },
  })
)
export type MessageVersion = ExtractRecordType<typeof messageVersions.columns>

/**
 * 版の bases。1 行が (版, 元にした版) の 1 組。
 * heads の判定 (その message の bases に版の ID があるか) に主キーの索引が効くよう、(messageId, baseId) を先にする
 */
export const messageVersionBases = createTableDef(
  'messageVersionBases',
  ({ string }) => ({
    messageId: {
      notNull: true,
      references: messages.columns.id,
    },
    versionId: {
      notNull: true,
      references: messageVersions.columns.id,
    },
    // 元にした版はまだ届いていないことがあるので、外部キーにしない
    baseId: {
      type: string(),
      notNull: true,
    },
  }),
  { primaryKey: ['messageId', 'baseId', 'versionId'] }
)
export type MessageVersionBase = ExtractRecordType<
  typeof messageVersionBases.columns
>
