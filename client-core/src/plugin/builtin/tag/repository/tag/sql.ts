import { sqlStoreI } from '@my/util/sql-store/interface.ts'
import { tagRepositoryI } from './interface.ts'
import * as tagTable from '../../table.ts'

export const initTagRepository = tagRepositoryI.register({
  dependencies: { store: sqlStoreI },
  async createInternal({ store }) {
    const tagsTable = store.table(tagTable.tags)
    const aliasTable = store.table(tagTable.aliases)
    const tagTagsTable = store.table(tagTable.tagsTags)
    const tagRecordsTable = store.table(tagTable.tagsRecords)

    await Promise.all([
      tagsTable.init(),
      aliasTable.init(),
      tagTagsTable.init(),
      tagRecordsTable.init(),
    ])

    return {
      async saveAll(tags) {
        return tagsTable.saveAll(tags)
      },
      async fetchTagByName(name) {
        return await tagsTable.select`WHERE name = ${name}`.then((r) => r[0])
      },
      async fetchTagByAlias(alias) {
        const [record] = await aliasTable.select`WHERE alias = ${alias}`
        if (!record) {
          return
        }
        return await tagsTable.select`WHERE id = ${record.tagId}`.then(
          (r) => r[0]
        )
      },
      async fetchRelationsByParentId(parentIds) {
        return tagTagsTable.select`WHERE parent_id IN ${parentIds}`
      },
    }
  },
})
