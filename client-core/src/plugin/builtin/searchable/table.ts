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
    },
  })
)

export type SearchableRecord = ExtractRecordType<typeof records.columns>
