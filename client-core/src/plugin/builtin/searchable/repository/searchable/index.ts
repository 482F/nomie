import type { RepositoryDef } from '../../../../definer/index.ts'
import { searchableRepositoryI } from './interface.ts'
import { initSearchableRepository as initSearchableSqlRepository } from './sql.ts'

export const searchableRepositoryDef = {
  interface: searchableRepositoryI,
  initters: {
    sql: initSearchableSqlRepository,
  },
} satisfies RepositoryDef
