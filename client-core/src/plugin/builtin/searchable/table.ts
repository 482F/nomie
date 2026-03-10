import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

export const records = createTableDef(
  'searchableRecords',
  ({ string, integer }) => ({
    id: {
      type: string(),
      notNull: true,
    },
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
