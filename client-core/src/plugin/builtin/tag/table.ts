import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'
import * as searchable from '../searchable/table.ts'

export const tags = createTableDef('tagRecords', ({ string }) => ({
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
}))
export type Tag = ExtractRecordType<typeof tags.columns>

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

export const tagsRecords = createTableDef('tagRecords', ({}) => ({
  tagId: {
    notNull: true,
    references: tags.columns.id,
  },
  recordId: {
    notNull: true,
    references: searchable.records.columns.id,
  },
}))
