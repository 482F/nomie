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
  /**
   * 最初の表示名 (このタグの initDisplayName のうち (lamport, id) が最も先のもの) の表示名・lamport・operation の id。無ければ 3 つとも null。
   * saveTag の consume はこの列に触れない
   */
  initialDisplayName: { type: string() },
  initialLamport: { type: integer() },
  initialOperationId: { type: string() },
  /** 表示名の変更 (このタグの rename のうち (lamport, id) が最も後のもの)。無ければ 3 つとも null。最初の表示名によらず勝つ */
  renamedName: { type: string() },
  renameLamport: { type: integer() },
  renameOperationId: { type: string() },
}))
/** tags の表の行 */
export type TagRow = ExtractRecordType<typeof tags.columns>
/** タグの表示に要るもの。表示名は `renamedName ?? initialDisplayName ?? name` */
export type Tag = Pick<TagRow, 'id' | 'name' | 'color'> & {
  displayName: string
}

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
// タグでの検索 (hasTag の条件) は tagId から recordId を引く
tagsRecords.setIndexes(tagsRecords.columns.tagId, tagsRecords.columns.recordId)
export type TagRecord = ExtractRecordType<typeof tagsRecords.columns>
