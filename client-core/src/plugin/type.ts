import type { Json } from '@my/util/json/index.ts'
import type { ObjectSchema } from '@my/util/json/schema.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import type { StampedOperation } from '../core-format.ts'

export type { StampedOperation }

/** operation の body。キーに名前を持つ JSON のオブジェクトで、形は type ごとの body のスキーマが決める */
export type OperationBody = { [key in string]: Json }

export type Operation = {
  plugin: string
  type: string
  body: OperationBody
}

/** プラグインが宣言した、operation の type ごとの版と body のスキーマ */
export type PluginSchema = {
  readonly [type in string]: {
    /** body の版。1 以上の整数 */
    readonly version: number
    readonly body: ObjectSchema
  }
}

/** consumer の第 1 引数。operation の付帯情報のうち consumer に渡すものと、id から導いた作成時刻 */
export type OperationMeta = Pick<
  StampedOperation,
  'id' | 'lamport' | 'actor' | 'user'
> & {
  /** 作成時刻 (unix 時刻のミリ秒)。id (UUIDv7) の先頭 48 bit から導く */
  time: number
}

/** consume に渡す operation。ログに記録した operation から、consume に使わない seq を除いたもの */
export type ConsumedOperation = Omit<StampedOperation, 'seq'>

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
  /** operation の type ごとの版と body のスキーマ */
  schema: PluginSchema
  /**
   * `operation.version` を `operation.type` のスキーマの版と比べ、等しければ `operation.body` を body のスキーマで検査し、
   * 合えば consumer を、第 1 引数に付帯情報、第 2 引数に body を渡して呼ぶ。
   * type が無いか版が新しすぎれば `UnsupportedOperationError` になる
   */
  consume: (operation: ConsumedOperation) => Promise<void>
  operator: OperatorDef
  core: CoreDef
  query: QueryDef
  table: TableDef
}
