import type { Json } from '@my/util/json/index.ts'
import type { ObjectSchema } from '@my/util/json/schema.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import type { StampedOperation } from '../core-format.ts'
import type { AnyTableDef, ReadStore, TableDefs, WriteStore } from './store.ts'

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

/** `define()` が返す定義の型の情報 */
export type PluginTypes = {
  name: string
  /** 依存先のプラグインの定義 */
  dependencies: { readonly [key in string]: PluginDefinition<any> }
  table: TableDefs
  /** operation の関数の、type ごとの引数の型 */
  operationArgs: { [type in string]: any[] }
  core: { [name in string]: (...args: any[]) => unknown }
  query: { [name in string]: (...args: any[]) => Promisable<Queries> }
}

/** operation の関数が返すもの。先頭がその type の body で、他のプラグインの operation が続く */
export type RawOperationResult<Body = OperationBody> = Promisable<
  [Body, ...Operation[]]
>

/**
 * `definePlugin()...define()` が返す、プラグインの定義。素のデータで、読み込みは pluginManager が行う。
 * 各部分は、受け取るものを引数にとり、type や名前ごとの関数を返す関数
 */
export interface PluginDefinition<T extends PluginTypes> {
  readonly name: T['name']
  readonly dependencies: T['dependencies']
  readonly table: T['table']
  /** operation の type ごとの版と body のスキーマ (正規化済み) */
  readonly schema: PluginSchema
  readonly repository: {
    readonly read: (context: { store: ReadStore }) => {}
    readonly write: (context: {
      store: WriteStore<AnyTableDef>
      read: any
    }) => {}
  }
  readonly consumer: (context: { repo: any }) => {
    [type in string]: (meta: OperationMeta, body: any) => Promise<void>
  }
  readonly operation: (context: { repo: any; plugins: any }) => {
    [type in keyof T['operationArgs']]: (
      ...args: T['operationArgs'][type]
    ) => RawOperationResult
  }
  readonly core: (context: { repo: any; plugins: any }) => T['core']
  readonly query: (context: { repo: any }) => T['query']
}

/** 定義から生成する operation の関数。テーブルを変えずに operation の配列を返す */
export type Operations<Args extends PluginTypes['operationArgs']> = {
  [type in keyof Args]: (...args: Args[type]) => Promise<Operation[]>
}

/**
 * 読み込んだプラグイン (client-core の内部の型)。runtime 面 (name / schema / consume / query) と
 * 依存先面 (operation / core / table) を平らに持つ
 */
export interface LoadedPlugin<T extends PluginTypes> {
  name: T['name']
  /** operation の type ごとの版と body のスキーマ */
  schema: PluginSchema
  /**
   * `operation.version` を `operation.type` のスキーマの版と比べ、等しければ `operation.body` を body のスキーマで検査し、
   * 合えば consumer を、第 1 引数に付帯情報、第 2 引数に body を渡して呼ぶ。consumer を呼ぶ間だけ書く側の store が書ける。
   * type が無いか版が新しすぎれば `UnsupportedOperationError` になる
   */
  consume: (operation: ConsumedOperation) => Promise<void>
  query: T['query']
  operation: Operations<T['operationArgs']>
  core: T['core']
  table: T['table']
}

/** 定義から、読み込んだプラグインの型を導く */
export type LoadedPluginOf<Def> =
  Def extends PluginDefinition<infer T> ? LoadedPlugin<T> : never

/** 依存先面。依存元のプラグインの operation と core が受け取る。consume を持たない */
export type DependencyFace<Def> = Pick<
  LoadedPluginOf<Def>,
  'operation' | 'core' | 'table'
>

/** 公開面 (`pluginRuntime.expose` の結果)。operator は operation を記録して consume する。consume と operation を持たない */
export type ExposedFace<Plugin extends LoadedPlugin<any>> = {
  operator: {
    [type in keyof Plugin['operation']]: (
      ...args: Parameters<Plugin['operation'][type]>
    ) => Promise<void>
  }
  core: Plugin['core']
  table: Plugin['table']
}
