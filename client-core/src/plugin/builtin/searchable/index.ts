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
      .schema(({ string, integer }) => ({
        saveRecord: {
          version: 1,
          // recordId は他のプラグインのレコードの ID を受けるので、searchable 自身の列の ref にはしない
          body: { recordId: string(), type: string(), createdAt: integer() },
        },
      }))
      .consumer({
        async saveRecord(_meta, { recordId, type, createdAt }) {
          await repositories.searchable.saveAll([
            { id: table.records.columns.id.as(recordId), type, createdAt },
          ])
        },
      })
      .operation({
        saveRecord(recordId: string, type: string, createdAt: number) {
          return [{ recordId, type, createdAt }]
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
