import { defineInjectable } from '@my/util/di/injectable.ts'
import type { SearchableRecord } from '../../table.ts'

export interface SearchableRepository {
  saveAll(records: SearchableRecord[]): Promise<SearchableRecord[]>
}

export const searchableRepositoryI = defineInjectable({
  adapt({}, internal: SearchableRepository) {
    return internal
  },
})
