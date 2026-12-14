import {
  sqlTableName,
  type ColumnDef,
  type ExtractRecordType,
  type SqlStore,
  type TableDef,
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

/** 読む側の store の文が読むテーブルを求める部品。結果はテーブルの SQL の名前の集合 */
export interface ReadTableFinder {
  /** 生 SQL の `fetch` の文が読むテーブル */
  sql: (
    strings: readonly string[],
    values: readonly unknown[]
  ) => Promise<ReadonlySet<string>>
  /** `table(def).select` の文 (`def` のテーブルに断片を続けたもの) が読むテーブル */
  select: (
    tableDef: AnyTableDef,
    strings: readonly string[],
    values: readonly unknown[]
  ) => Promise<ReadonlySet<string>>
}

/** `EXPLAIN` の行のうち、使う列 */
type ExplainRow = { opcode: string; p2: number; p3: number }

/**
 * 文の読むテーブルを、`EXPLAIN` の読み取りのカーソルを開く命令 (`OpenRead` / `ReopenIdx`) の root page と、
 * `sqlite_schema` の `rootpage` を突き合わせて求める部品を作る。DB の接続ごとに 1 つ作る。
 * - JOIN・サブクエリ・`WITH`・索引を通した読み取りも、元のテーブル (索引の行の `tbl_name`) として数える
 * - root page → テーブル名の表は覚えておき、引けない root page があれば 1 回だけ読み直す。
 *   それでも引けないもの、または main 以外のデータベースのものは、どのテーブル定義にも無い名前 (`(root page N of database M)`) にする
 *   (持ち主の無いテーブルとして違反にする。見逃しより誤検出を選ぶ)
 * - 文ごとの結果は、種類 (`sql` か、`select` とテーブル名) と断片をつないだ字面で覚える
 *   (配列の値の展開で `?` の数が変わっても、読むテーブルは変わらない)。
 *   断片に値を埋め込む `raw()` (配列でないオブジェクト) を含む文は覚えない
 * - 仮想テーブル (FTS5 など) の読み取りは `VOpen` なので数えない
 */
export function createReadTableFinder(sqlStore: SqlStore): ReadTableFinder {
  let rootPages: Map<number, string> | undefined
  const cache = new Map<string, ReadonlySet<string>>()

  async function loadRootPages() {
    const rows = await sqlStore.sql`
      SELECT rootpage, tbl_name FROM sqlite_schema WHERE rootpage IS NOT NULL
    `.fetch<{ rootpage: number; tblName: string }>()
    rootPages = new Map(
      rows.map(({ rootpage, tblName }) => [rootpage, tblName])
    )
    return rootPages
  }

  async function explain(
    strings: readonly string[],
    values: readonly unknown[]
  ) {
    const [first = '', ...rest] = strings
    const rows = await sqlStore
      .sql([`EXPLAIN ${first}`, ...rest], ...values)
      .fetch<ExplainRow>()
    const opened = rows.filter(
      ({ opcode }) => opcode === 'OpenRead' || opcode === 'ReopenIdx'
    )
    let pages = rootPages ?? (await loadRootPages())
    if (opened.some(({ p2, p3 }) => p3 === 0 && !pages.has(p2))) {
      pages = await loadRootPages()
    }
    return new Set(
      opened.map(
        ({ p2, p3 }) =>
          (p3 === 0 ? pages.get(p2) : undefined) ??
          `(root page ${p2} of database ${p3})`
      )
    )
  }

  async function find(
    key: string,
    strings: readonly string[],
    values: readonly unknown[]
  ) {
    const cached = cache.get(key)
    if (cached) {
      return cached
    }
    const tables = await explain(strings, values)
    const hasRaw = values.some(
      (value) =>
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        !(value instanceof Uint8Array)
    )
    if (!hasRaw) {
      cache.set(key, tables)
    }
    return tables
  }

  return {
    sql: (strings, values) =>
      find(['sql', ...strings].join('\0'), strings, values),
    select(tableDef, strings, values) {
      const tableName = sqlTableName(tableDef)
      // tsutil の select と同じ文を組む (表の名前は、tsutil と同じく引用符で囲み、中の `"` は 2 つ重ねる)
      const [first = '', ...rest] = strings
      return find(
        ['select', tableName, ...strings].join('\0'),
        [
          `SELECT * FROM "${tableName.replaceAll('"', '""')}"\n${first}`,
          ...rest,
        ],
        values
      )
    },
  }
}

/**
 * 読む側の store が文を実行する前に、文の読むテーブルを範囲と比べる処理。
 * プラグインと索引の提供者ごとに作る
 */
export interface ReadScopeCheck {
  finder: ReadTableFinder
  /**
   * 呼んだ時点の文脈を読み、読むテーブルの SQL の名前の集合を、その文脈の範囲と比べる関数を返す。
   * 範囲の外なら、返した関数が例外を投げる
   */
  capture: () => (tables: ReadonlySet<string>) => void
}

/**
 * sqlStore を包み、読むための store を作る。
 * `scope` を渡すと、文を実行する前に、その文が読むテーブルを呼んだ時点の文脈の範囲と比べ、外なら実行せずに例外を投げる
 * (同じ文でも、呼ぶたびに比べる)。渡さなければ比べない
 */
export function createReadStore(
  sqlStore: SqlStore,
  scope?: ReadScopeCheck
): ReadStore {
  return {
    table: (tableDef) => {
      const table = sqlStore.table(tableDef)
      return {
        async select(strings, ...values) {
          if (scope) {
            // 文脈は、待つ前に読む
            const assertInScope = scope.capture()
            assertInScope(await scope.finder.select(tableDef, strings, values))
          }
          return (await table.select(strings, ...values)) as any
        },
      }
    },
    sql: (strings, ...values) => ({
      async fetch<T extends { [key in string]: unknown }>() {
        assertReadStatement(strings)
        if (scope) {
          const assertInScope = scope.capture()
          assertInScope(await scope.finder.sql(strings, values))
        }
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

/** テーブル定義の行から `source` 列を除いたもの (書き口の store が `source` を付ける) */
type IndexRecordOf<Def extends AnyTableDef> = Omit<RecordOf<Def>, 'source'>

/**
 * 索引の提供者の `writer` が受け取る、書くための store。
 * `table(def)` は提供者の `table` に宣言したテーブル定義 (`Tables`) だけを受け付ける。生 SQL は持たない
 */
export interface IndexWriteStore<Tables extends AnyTableDef> {
  table: <Def extends Tables>(
    tableDef: Def
  ) => {
    /** 各行の `source` 列に元のプラグインの名前を入れて upsert する */
    saveAll: (records: IndexRecordOf<Def>[]) => Promise<IndexRecordOf<Def>[]>
    /**
     * 条件の断片 (`WHERE` を除いたもの) に合う行のうち、`source` が元のプラグインの名前の行だけを消す
     * (`WHERE source = ? AND (<断片>)`)
     */
    delete: (strings: readonly string[], ...values: unknown[]) => Promise<void>
  }
}

/**
 * sqlStore を包み、索引の提供者の書き口の store を作る。元のプラグインごとに 1 つ作る。
 * - `table(def)` は `tables` の値と同じオブジェクトだけを受け付ける (名前ではなく同一性で比べる)
 * - `saveAll` は行の `source` に `sourceName` を入れ、`delete` は `source` が `sourceName` の行に限る。
 *   提供者のテーブルの主キーは (`source`, `id`) なので、他のプラグインの行を上書きしない
 * - `saveAll` と `delete` は、`isConsuming()` が真のとき (元のプラグインの consume の間) だけ書ける
 */
export function createIndexWriteStore<Tables extends TableDefs>(
  sqlStore: SqlStore,
  {
    indexName,
    sourceName,
    tables,
    isConsuming,
  }: {
    indexName: string
    /** 元のプラグインの名前 */
    sourceName: string
    tables: Tables
    isConsuming: () => boolean
  }
): IndexWriteStore<Tables[keyof Tables]> {
  const declared = new Set<AnyTableDef>(Object.values(tables))
  function assertConsuming(tableName: string) {
    if (!isConsuming()) {
      throw new Error(
        `${sourceName} plugin can write ${tableName} of ${indexName} index only while consuming`
      )
    }
  }
  return {
    table: (tableDef) => {
      if (!declared.has(tableDef)) {
        throw new Error(
          `${tableDef.name} is not a table declared in ${indexName} index`
        )
      }
      const table = sqlStore.table(tableDef as AnyTableDef)
      return {
        async saveAll(records) {
          assertConsuming(tableDef.name)
          await table.saveAll(
            records.map((record) => ({ ...record, source: sourceName }))
          )
          return records
        },
        async delete(strings, ...values) {
          assertConsuming(tableDef.name)
          // WHERE source = ? AND (<断片>)
          const fragment = [...strings]
          fragment[0] = ` AND (${fragment[0] ?? ''}`
          fragment[fragment.length - 1] = `${fragment.at(-1) ?? ''})`
          await table.delete(
            ['WHERE source = ', ...fragment],
            sourceName,
            ...values
          )
        },
      }
    },
  }
}
