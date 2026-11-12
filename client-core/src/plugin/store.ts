import type {
  ColumnDef,
  ExtractRecordType,
  SqlStore,
  TableDef,
} from '@my/util/sql-store/interface.ts'

/** プラグインの `table` に宣言するテーブル定義 */
export type AnyTableDef = TableDef<string, any>

/** プラグインの `table` (名前 → テーブル定義) */
export type TableDefs = { readonly [name in string]: AnyTableDef }

type ColumnDefs = { [name in string]: ColumnDef<name> }

/** テーブル定義の行の型 */
type RecordOf<Def extends AnyTableDef> =
  Def extends TableDef<string, infer Columns extends ColumnDefs>
    ? ExtractRecordType<Columns>
    : never

/**
 * リポジトリの `read` が受け取る、読むための store。書くメソッドを持たない。
 * `table(def).select` は、他のプラグインのテーブル定義も受け付ける (依存先のテーブルを読むため)
 */
export interface ReadStore {
  table: <Def extends AnyTableDef>(
    tableDef: Def
  ) => {
    select: (
      strings: readonly string[],
      ...values: unknown[]
    ) => Promise<RecordOf<Def>[]>
  }
  /** 生 SQL。読み取りの文 (`SELECT`、または `WITH` で書き込みの語を含まないもの) だけを実行する */
  sql: (
    strings: readonly string[],
    ...values: unknown[]
  ) => {
    fetch: <T extends { [key in string]: unknown }>() => Promise<T[]>
  }
}

/**
 * リポジトリの `write` が受け取る、書くための store。
 * `table(def)` は、そのプラグインの `table` に宣言したテーブル定義 (`Tables`) だけを受け付ける。生 SQL は持たない
 */
export interface WriteStore<Tables extends AnyTableDef> {
  table: <Def extends Tables>(
    tableDef: Def
  ) => {
    saveAll: (records: RecordOf<Def>[]) => Promise<RecordOf<Def>[]>
    delete: (strings: readonly string[], ...values: unknown[]) => Promise<void>
  }
}

/** 文の先頭の空白とコメントを除く */
function stripLeading(statement: string): string {
  let rest = statement
  for (;;) {
    const trimmed = rest.trimStart()
    if (trimmed.startsWith('--')) {
      const end = trimmed.indexOf('\n')
      rest = end < 0 ? '' : trimmed.slice(end + 1)
    } else if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/')
      rest = end < 0 ? '' : trimmed.slice(end + 2)
    } else {
      return trimmed
    }
  }
}

/**
 * 生 SQL が読み取りの文であることを軽く確かめる。
 * 最初の語が `SELECT`、または `WITH` で文に `INSERT` `UPDATE` `DELETE` `REPLACE` の語を含まないこと。
 * 値は placeholder で渡るので、文字列の値に紛れた語では誤検出しない。迂回まで防ぐことは目指さない
 */
export function assertReadStatement(strings: readonly string[]) {
  const statement = strings.join('?')
  const firstWord = /^[a-z]+/i.exec(stripLeading(statement))?.[0]
  const upper = firstWord?.toUpperCase()
  if (
    upper === 'SELECT' ||
    (upper === 'WITH' && !/\b(insert|update|delete|replace)\b/i.test(statement))
  ) {
    return
  }
  throw new Error(`only a read statement can be fetched: ${statement.trim()}`)
}

/** sqlStore を包み、読むための store を作る */
export function createReadStore(sqlStore: SqlStore): ReadStore {
  return {
    table: (tableDef) => {
      const table = sqlStore.table(tableDef)
      return {
        select: (strings, ...values) =>
          table.select(strings, ...values) as Promise<any>,
      }
    },
    sql: (strings, ...values) => ({
      async fetch<T extends { [key in string]: unknown }>() {
        assertReadStatement(strings)
        return await sqlStore.sql(strings, ...values).fetch<T>()
      },
    }),
  }
}

/**
 * sqlStore を包み、書くための store を作る。
 * - `table(def)` は `tables` の値と同じオブジェクトだけを受け付ける (名前ではなく同一性で比べる)
 * - `saveAll` と `delete` は、`isConsuming()` が真のとき (そのプラグインの consume の間) だけ書ける
 */
export function createWriteStore<Tables extends TableDefs>(
  sqlStore: SqlStore,
  {
    pluginName,
    tables,
    isConsuming,
  }: {
    pluginName: string
    tables: Tables
    isConsuming: () => boolean
  }
): WriteStore<Tables[keyof Tables]> {
  const declared = new Set<AnyTableDef>(Object.values(tables))
  function assertConsuming(tableName: string) {
    if (!isConsuming()) {
      throw new Error(
        `${pluginName} plugin can write ${tableName} only while consuming`
      )
    }
  }
  return {
    table: (tableDef) => {
      if (!declared.has(tableDef)) {
        throw new Error(
          `${tableDef.name} is not a table declared in ${pluginName} plugin`
        )
      }
      const table = sqlStore.table(tableDef as AnyTableDef)
      return {
        async saveAll(records) {
          assertConsuming(tableDef.name)
          return (await table.saveAll(records)) as typeof records
        },
        async delete(strings, ...values) {
          assertConsuming(tableDef.name)
          await table.delete(strings, ...values)
        },
      }
    },
  }
}
