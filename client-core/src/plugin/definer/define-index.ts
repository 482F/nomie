import { createTableDef, type ColumnDef } from '@my/util/sql-store/interface.ts'
import type { AnyTableDef, ReadStore, TableDefs } from '../store.ts'
import type {
  IndexDefinition,
  IndexTypes,
  IndexWriterContext,
} from '../type.ts'

type CreateTableDef = typeof createTableDef
/** `createTableDef` の列の定義を作る関数が受け取る、型の作り手 */
type ColumnTypes = Parameters<Parameters<CreateTableDef>[1]>[0]
/** `createTableDef` の列の定義を作る関数が返すもの (の制約) */
type RawColumnDefs = ReturnType<Parameters<CreateTableDef>[1]>
/** 提供者のテーブルに足す `source` 列 (元のプラグインの名前) */
type SourceColumn = { type: ReturnType<ColumnTypes['string']>; notNull: true }

/** `createIndexTableDef` で作ったテーブル定義 */
const indexTableDefs = new WeakSet<AnyTableDef>()
/** `defineIndex()...define()` が返した定義 */
const indexDefinitions = new WeakSet<object>()

/**
 * 索引の提供者のテーブル定義を作る。`createTableDef` に、元のプラグインの名前を入れる列 `source` (文字列、`notNull`) と、
 * 主キー (`source`, `id`) を足す。`source` 列は書き口の store が埋める
 */
export function createIndexTableDef<
  const TableName extends string,
  const Columns extends RawColumnDefs,
>(
  tableName: TableName,
  columnDefsCreator: (types: ColumnTypes) => {
    [name in keyof Columns & string]: Columns[name]
  }
): ReturnType<
  typeof createTableDef<TableName, Columns & { source: SourceColumn }>
> {
  const tableDef = createTableDef(tableName, (types) => {
    const columns = columnDefsCreator(types)
    if (Object.hasOwn(columns, 'source')) {
      throw new Error(
        `${tableName} cannot declare the source column (createIndexTableDef adds it)`
      )
    }
    return { ...columns, source: { type: types.string(), notNull: true } }
  }) as unknown as AnyTableDef
  const columns = tableDef.columns as { [name in string]: ColumnDef<string> }
  tableDef.setPrimaryKey(
    columns.source as ColumnDef<string> & { notNull: true },
    columns.id as ColumnDef<string> & { notNull: true }
  )
  indexTableDefs.add(tableDef)
  return tableDef as any
}

/** `defineIndex()...define()` が返した、索引の提供者の定義であるか */
export function isIndexDefinition(
  value: unknown
): value is IndexDefinition<any> {
  return (
    typeof value === 'object' && value !== null && indexDefinitions.has(value)
  )
}

/**
 * `table` の各列の `references` が、同じ `table` のテーブルの列だけを指すことを確かめる (持ち主をまたぐ参照の禁止)。
 * `owner` はエラーの文に使う (`tag plugin`、`searchable index` など)
 */
export function assertOwnReferences(owner: string, table: TableDefs) {
  const own = new Set<unknown>(Object.values(table))
  for (const tableDef of Object.values(table)) {
    for (const [key, column] of Object.entries<ColumnDef<string>>(
      tableDef.columns
    )) {
      const references = column.references
      if (references && !own.has(references.table)) {
        // 列の名前は SQL の名前 (snake case) なので、定義のキーで書く
        const referencedKey =
          Object.entries<unknown>(references.table.columns).find(
            ([, c]) => c === references
          )?.[0] ?? references.name
        throw new Error(
          `${tableDef.name}.${key} of ${owner} references ${references.table.name}.${referencedKey}, which is not a table of ${owner}`
        )
      }
    }
  }
}

/** 索引の提供者の定義の途中の状態 */
interface IndexDefType {
  name?: string
  table?: TableDefs
  writer?: IndexTypes['writer']
  query?: IndexTypes['query']
}

type IndexTablesOf<Def extends IndexDefType> = Def extends {
  table: infer T extends TableDefs
}
  ? T
  : {}

interface IndexDefiner<Def extends IndexDefType> {
  name: <const Name extends string>(
    name: Name
  ) => IndexDefiner<Def & { name: Name }>
  /**
   * 提供者が持つテーブルの定義。どれも `createIndexTableDef` で作る。
   * 読み込むときに pluginManager が作り、書き口の store はこれだけを受け付ける
   */
  table: <const Table extends TableDefs>(
    table: Table
  ) => IndexDefiner<Def & { table: Table }>
  /**
   * 書き口の関数を作る。`table` の後に書く。元のプラグインの consume ごとに、書き口の store、
   * 元のプラグイン (`source`)、consume している operation の付帯情報 (`meta`) を受け取る。
   * 返したオブジェクトが、元のプラグインの consumer の `derived.<key>` になる
   */
  writer: <Writer extends IndexTypes['writer']>(
    writer: (
      context: IndexWriterContext<
        Extract<IndexTablesOf<Def>[keyof IndexTablesOf<Def>], AnyTableDef>
      >
    ) => Writer
  ) => IndexDefiner<Def & { writer: Writer }>
  /** 提供者のテーブルを検索する条件 (Queries) を返す関数 */
  query: <Query extends IndexTypes['query']>(
    query: (context: { store: ReadStore }) => Query
  ) => IndexDefiner<Def & { query: Query }>
  define: () => [Def['name'], Def['writer']] extends [
    infer N extends string,
    infer W extends IndexTypes['writer'],
  ]
    ? IndexDefinition<{
        name: N
        table: IndexTablesOf<Def>
        writer: W
        query: Def['query'] extends {} ? Def['query'] : {}
      }>
    : never
}

/** 実行時に持つ、提供者の定義の途中の状態 */
type RuntimeIndexDef = {
  name?: string
  table?: TableDefs
  writer?: IndexDefinition<any>['writer']
  query?: IndexDefinition<any>['query']
}

/**
 * 索引の提供者の定義の builder。`define()` で検査を済ませた素のデータ (`IndexDefinition`) を返す。
 * 提供者は operation、schema、consume を持たない
 */
export function defineIndex(): IndexDefiner<{}> {
  function _defineIndex(def: RuntimeIndexDef): unknown {
    return {
      name: (name: string) => _defineIndex({ ...def, name }),
      table: (table: RuntimeIndexDef['table']) =>
        _defineIndex({ ...def, table }),
      writer: (writer: RuntimeIndexDef['writer']) =>
        _defineIndex({ ...def, writer }),
      query: (query: RuntimeIndexDef['query']) =>
        _defineIndex({ ...def, query }),
      define(): IndexDefinition<any> {
        const { name, writer } = def
        if (typeof name !== 'string') {
          throw new Error('name of the index is not defined')
        }
        if (typeof writer !== 'function') {
          throw new Error(`writer of ${name} index is not defined`)
        }
        const table = def.table ?? {}
        for (const tableDef of Object.values(table)) {
          if (!indexTableDefs.has(tableDef)) {
            throw new Error(
              `${tableDef.name} of ${name} index is not created by createIndexTableDef`
            )
          }
          // upsert の ON CONFLICT が他のプラグインの行を上書きしないように、どの unique の組も source を含む
          const source = (tableDef.columns as { source?: unknown }).source
          for (const unique of tableDef.uniques) {
            if (!unique.has(source)) {
              const columnNames = [...unique].map(
                (column: ColumnDef<string>) => column.name
              )
              throw new Error(
                `unique columns of ${tableDef.name} in ${name} index must include source: [${columnNames.join(', ')}]`
              )
            }
          }
        }
        assertOwnReferences(`${name} index`, table)
        const definition: IndexDefinition<any> = {
          name,
          table,
          writer,
          query: def.query ?? (() => ({})),
        }
        indexDefinitions.add(definition)
        return definition
      },
    }
  }
  return _defineIndex({}) as IndexDefiner<{}>
}
