import type { Json } from '@my/util/json/index.ts'
import type { Promisable } from '@my/util/type/utility.ts'

export type Operation = {
  plugin: string
  type: string
  body: Json[]
}

export type Column = {
  name: string
  table: Table<{}>
  references?: Column
}

export type Table<Columns extends { [name in string]: Column }> = {
  name: string
  columns: Columns
}

export type Condition =
  | {
      column: Column // reactions.name
      operator: QueryOperator
      value: unknown // 'react'
    }
  | {
      connection: 'and' | 'or'
      conditions: Condition[]
    }
export type QueryOperator =
  | 'equal'
  | 'not_equal'
  | 'less_than'
  | 'greater_than'
  | 'in'
  | 'not in'
export type Queries = {
  idColumn: Column // records_reactions.record_id
  joins?: Column[] // records_reactions.reaction_id (.references -> reactions.id)
  condition: Condition
}[]

// WITH
//   c1 AS ( -- ここが、必要なら trigram index とかになる
//     SELECT m.id
//     FROM messages AS m
//     WHERE messages.text LIKE '%foo%'
//   ),
//   c2 AS (
//     SELECT r.record_id
//     FROM records_reactions as r
//     INNER JOIN reactions ON records_reactions.reaction_id = reactions.id
//     WHERE reactions.name = 'react'
//   ),
//   c3 AS (
//     SELECT m.id
//     FROM messages AS m
//     WHERE messages.text LIKE '%react%'
//   ),
//   c2_3 AS (
//     SELECT c2.id
//     FROM c2
//     INNER JOIN c3 ON c2.id = c3.id
//   ),
//   c AS (
//     SELECT id
//     FROM c1
//     UNION c2_3
//   )
// SELECT sr.id, sr.type FROM searchable_records AS sr
//   INNER JOIN c ON sr.id = c.id;
// ORDER BY sr.created_at LIMIT 100;

export interface Plugin<
  Name extends string,
  OperatorDef extends {
    [name in string]: (...args: any[]) => Promisable<Operation[]>
  },
  CoreDef extends {
    [name in string]: (...args: any[]) => unknown
  },
  TableDef extends {
    [name in string]: Table<{}>
  },
  QueryDef extends {
    [name in string]: (...args: any[]) => Promisable<Queries>
  },
> {
  name: Name
  consume: (operation: Operation) => Promise<void>
  operator: OperatorDef
  core: CoreDef
  query: QueryDef
  table: TableDef
}
