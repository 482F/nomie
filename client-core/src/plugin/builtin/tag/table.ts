import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

export const tags = createTableDef('tags', ({ string, integer }) => ({
  id: {
    type: string(),
    notNull: true,
  },
  name: {
    type: string(),
    notNull: true,
  },
  color: {
    type: string(),
    notNull: true,
  },
  /** タグを作った saveTag の operation の id と lamport (同じタグ ID の saveTag が重なったとき、ログの順で前のものを残すのに使う) */
  operationId: {
    type: string(),
    notNull: true,
  },
  lamport: {
    type: integer(),
    notNull: true,
  },
}))
/** タグ (作った operation の列を除く) */
export type Tag = Omit<
  ExtractRecordType<typeof tags.columns>,
  'operationId' | 'lamport'
>
/** tags の表の行 */
export type TagRow = ExtractRecordType<typeof tags.columns>

export const aliases = createTableDef('tagAliases', ({ string }) => ({
  alias: {
    notNull: true,
    type: string(),
  },
  tagId: {
    notNull: true,
    references: tags.columns.id,
  },
}))
aliases.setUniques(aliases.columns.alias)

export const tagsTags = createTableDef('tagRelations', ({}) => ({
  parentId: {
    notNull: true,
    references: tags.columns.id,
  },
  childId: {
    notNull: true,
    references: tags.columns.id,
  },
}))

/**
 * (タグ, record) の組ごとの、付いているかどうか。組が主キーで、`id` 列を持たない。
 * 外した組も行を残す (無いと、外したあとに遅れて届いた前の `attach` で付いてしまう)
 */
export const tagsRecords = createTableDef(
  'tagRecords',
  ({ string, integer, boolean }) => ({
    tagId: {
      notNull: true,
      references: tags.columns.id,
    },
    // 他の持ち主 (元のプラグイン) のレコードの ID。持ち主をまたぐ外部キーにしない
    recordId: { type: string(), notNull: true },
    /** 付いているか。外した組は false で残す */
    attached: { type: boolean(), notNull: true },
    /** この組に最後に適用した operation の lamport と id (後勝ちの比較に使う) */
    lamport: { type: integer(), notNull: true },
    operationId: { type: string(), notNull: true },
  }),
  // record ごとの表示 (getTagsByRecordId) に主キーの索引が効くよう、recordId を先にする
  { primaryKey: ['recordId', 'tagId'] }
)
export type TagRecord = ExtractRecordType<typeof tagsRecords.columns>
