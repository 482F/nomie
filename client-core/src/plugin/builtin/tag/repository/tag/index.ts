import type { RepositoryDef } from '../../../../definer/index.ts'
import { tagRepositoryI } from './interface.ts'
import { initTagRepository as initTagSqlRepository } from './sql.ts'

export const tagRepositoryDef = {
  interface: tagRepositoryI,
  initters: {
    sql: initTagSqlRepository,
  },
} satisfies RepositoryDef
