import { definePlugin } from '../../definer/index.ts'
import { searchableRepositoryDef } from './repository/searchable/index.ts'
import * as table from './table.ts'

export const searchablePluginDef = definePlugin({
  dependencies: {
    repositories: {
      searchable: searchableRepositoryDef,
    },
  },
  definer: (createDefiner, { repositories }) =>
    createDefiner()
      .name('searchable')
      .table(table)
      .consumer({
        async saveRecord(recordId: string, type: string, createdAt: number) {
          await repositories.searchable.saveAll([
            { id: table.records.columns.id.as(recordId), type, createdAt },
          ])
        },
      })
      .operation({
        saveRecord(recordId: string, type: string, createdAt: number) {
          return [[recordId, type, createdAt]]
        },
      })
      .query({
        createdAt: (datetime: string) => [
          {
            idColumn: table.records.columns.id,
            condition: {
              column: table.records.columns.createdAt,
              operator: 'less_than',
              value: new Date(datetime).getTime(),
            },
          },
        ],
      })
      .define(),
})
