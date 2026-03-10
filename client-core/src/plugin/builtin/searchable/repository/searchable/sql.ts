import { sqlStoreI } from '@my/util/sql-store/interface.ts'
import { searchableRepositoryI } from './interface.ts'
import * as searchableTable from '../../table.ts'

export const initSearchableRepository = searchableRepositoryI.register({
  dependencies: { store: sqlStoreI },
  async createInternal({ store }) {
    const recordsTable = store.table(searchableTable.records)

    await Promise.all([recordsTable.init()])

    return {
      async saveAll(records) {
        return recordsTable.saveAll(records)
      },
    }
  },
})
