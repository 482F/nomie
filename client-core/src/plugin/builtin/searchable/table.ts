import type { ExtractRecordType } from '@my/util/sql-store/interface.ts'
import { createIndexTableDef } from '../../definer/index.ts'

// source 列 (元のプラグインの名前) と主キー (source, id) は createIndexTableDef が足す
export const records = createIndexTableDef(
  'searchableRecords',
  ({ string, integer }) => ({
    id: {
      type: string(),
      notNull: true,
    },
    /** 元のプラグインのテーブル定義の名前 */
    type: {
      type: string(),
      notNull: true,
    },
    createdAt: {
      type: integer(),
      notNull: true,
    },
  })
)
// 検索 (client-core/src/search.ts) は (作成時刻, ID, source) の新しい順に読む。type の条件はその前に type を置いた索引で読む
records
  .setIndexes(
    records.columns.createdAt,
    records.columns.id,
    records.columns.source
  )
  .setIndexes(
    records.columns.type,
    records.columns.createdAt,
    records.columns.id,
    records.columns.source
  )

export type SearchableRecord = ExtractRecordType<typeof records.columns>
