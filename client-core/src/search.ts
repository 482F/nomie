import {
  columnValueToSql,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { records as searchableRecords } from './plugin/builtin/searchable/table.ts'
import type { Column, Condition, JsonValue, Queries } from './plugin/type.ts'

/**
 * 条件の木の葉。読み込んだプラグイン (`plugin`) か索引の提供者 (`index`) の `query` の関数を名前で指し、引数を渡す。
 * 関数の返す Queries の一致を表す。木は画面と本体の境を越えるので JSON の値だけで作る
 */
export type SearchLeaf = {
  kind: 'plugin' | 'index'
  name: string
  query: string
  args: JsonValue[]
}

/** 条件の木。子の無い `and` はすべてのレコードに、子の無い `or` はどのレコードにも一致する集合の単位元 */
export type SearchTree =
  | SearchLeaf
  | { connection: 'and' | 'or'; children: SearchTree[] }

/** 検索の区切りの位置。要素の並びの鍵 */
export type SearchCursor = { createdAt: number; id: string; source: string }

/** 検索の区切り。カーソルの条件をすべて満たす要素のうち、`take` の側の `limit` 件を返す */
export type SearchPage = {
  limit: number
  /** これより古い要素だけを返す (これ自身を含まない) */
  before?: SearchCursor
  /** これより新しい要素だけを返す (これ自身を含まない) */
  after?: SearchCursor
  /** これ自身と、これより新しい要素だけを返す */
  from?: SearchCursor
  /** これ自身と、これより古い要素だけを返す */
  to?: SearchCursor
  /** `limit` 件を取る側。既定は `'newest'`。返す順はどちらでも新しい順 */
  take?: 'newest' | 'oldest'
}

/** 区切りのカーソルの条件ごとの、並びの鍵の比較 */
const cursorOperators = {
  before: '<',
  after: '>',
  from: '>=',
  to: '<=',
} as const

/** 検索の結果の要素 (searchable に登録された行) */
export type SearchRecord = {
  source: string
  id: string
  type: string
  createdAt: number
}

export type SearchResult = {
  /** (createdAt, id, source) の新しい順 */
  records: SearchRecord[]
  /** 解決できなかった葉 (どのレコードにも一致しない集合として組んだもの) */
  unresolved: Pick<SearchLeaf, 'kind' | 'name' | 'query'>[]
}

/** 葉を Queries にした木。解決できない葉は空の Queries */
export type ResolvedTree =
  | { leaf: SearchLeaf; queries: Queries }
  | { connection: 'and' | 'or'; children: ResolvedTree[] }

/** 文に渡す値 (`columnValueToSql` の結果と、件数とカーソルの値) */
export type SearchSqlValue = number | string | Uint8Array | null

/**
 * 組んだ文。`strings` は値の位置で区切った文の部品で、tagged template と同じく `values` より 1 つ多い
 * (sql-store の `sql(strings, ...values)` にそのまま渡せる)
 */
export type SearchSql = { strings: string[]; values: SearchSqlValue[] }

/** 組んだ文を、値の位置を `?` にした 1 つの文にする (測る台と実行計画を見るため) */
export function searchSqlText({ strings }: SearchSql): string {
  return strings.join('?')
}

/** 葉の名前を含むエラーの文の一部 */
export function describeLeaf(
  leaf: Pick<SearchLeaf, 'kind' | 'name' | 'query'>
): string {
  return `${leaf.kind} ${leaf.name} query ${leaf.query}`
}

/** 値を置く位置の印。文の部品 (識別子) には現れない (`quoteIdentifier` が拒む) */
const placeholder = '\u0000'

function quoteIdentifier(name: string): string {
  if (name.includes(placeholder)) {
    throw new Error(`identifier ${JSON.stringify(name)} contains NUL`)
  }
  return `"${name.replaceAll('"', '""')}"`
}

const alias = 'sr'
/** 集合を引く副問い合わせの表の別名。外側の `sr` の列を指さないよう、列はいつもこの別名で修飾する */
const innerAlias = 'q'

function qualified(tableAlias: string, column: Column): string {
  return `${tableAlias}.${quoteIdentifier(column.name)}`
}

const comparisonOperators = {
  equal: '=',
  not_equal: '<>',
  less_than: '<',
  greater_than: '>',
} as const

/**
 * 条件の木を、searchable の表 (`sr`) の 1 つの SELECT と、文に渡す値の配列にする。形を決めるのはこの関数だけ
 * (形を変えるときは `test/src/script/search-bench.ts` を両方のエンジンで回して、索引が効くことを確かめる)。
 * - Queries の要素のうち `idColumn` が searchable の `id` のものは、条件を `sr` に直接掛ける (searchable 自身の type・作成時刻)。
 *   それ以外は `sr.id IN (SELECT <idColumn> FROM <表> WHERE <条件>)` にする (ほかの表の条件は ID の集合で引く)
 * - 要素の和は OR、`and` は AND、`or` は OR。子の無い `and` は真、子の無い `or` と空の Queries は偽
 * - 並びは (created_at, id, source) の新しい順。`take` が `'oldest'` なら古い順 (返す前に `runSearch` が並べ直す)。
 *   区切りのカーソルは、その 3 つの row value の比較
 *
 * 列の検査 (`checkQueries`) は済んでいるものとする。値の変換が投げたら、葉の名前を含むエラーにする
 */
export function buildSearchSql(
  tree: ResolvedTree,
  page: SearchPage
): SearchSql {
  const values: SearchSqlValue[] = []
  const columns = searchableRecords.columns

  function value(column: Column, v: unknown): string {
    values.push(columnValueToSql(column, v))
    return placeholder
  }

  function condition(tableAlias: string, c: Condition): string {
    if ('connection' in c) {
      if (c.conditions.length <= 0) {
        return c.connection === 'and' ? '1' : '0'
      }
      return c.conditions
        .map((child) => `(${condition(tableAlias, child)})`)
        .join(c.connection === 'and' ? ' AND ' : ' OR ')
    }
    const column = qualified(tableAlias, c.column)
    if (c.operator === 'in' || c.operator === 'not in') {
      if (!Array.isArray(c.value)) {
        throw new Error(
          `the value of ${c.operator} for column ${c.column.name} must be an array`
        )
      }
      // 空の集合は `x IN ()` (何にも一致しない) と `x NOT IN ()` (すべてに一致する) になる。SQLite は空の並びを受け付ける
      const placeholders = c.value.map((v) => value(c.column, v)).join(', ')
      return `${column} ${c.operator === 'in' ? 'IN' : 'NOT IN'} (${placeholders})`
    }
    return `${column} ${comparisonOperators[c.operator]} ${value(c.column, c.value)}`
  }

  function element(q: Queries[number]): string {
    if (q.idColumn === columns.id) {
      return condition(alias, q.condition)
    }
    const table = quoteIdentifier(sqlTableName(q.idColumn.table))
    return (
      `${qualified(alias, columns.id)} IN (SELECT ${qualified(innerAlias, q.idColumn)} ` +
      `FROM ${table} AS ${innerAlias} WHERE ${condition(innerAlias, q.condition)})`
    )
  }

  function node(t: ResolvedTree): string {
    if ('leaf' in t) {
      if (t.queries.length <= 0) {
        return '0'
      }
      try {
        return t.queries.map((q) => `(${element(q)})`).join(' OR ')
      } catch (e) {
        throw new Error(`cannot search by ${describeLeaf(t.leaf)}`, {
          cause: e,
        })
      }
    }
    if (t.children.length <= 0) {
      return t.connection === 'and' ? '1' : '0'
    }
    return t.children
      .map((child) => `(${node(child)})`)
      .join(t.connection === 'and' ? ' AND ' : ' OR ')
  }

  const where: string[] = []
  const filter = node(tree)
  if (filter !== '1') {
    where.push(`(${filter})`)
  }
  const key = [columns.createdAt, columns.id, columns.source].map((c) =>
    qualified(alias, c)
  )
  for (const bound of ['before', 'after', 'from', 'to'] as const) {
    const cursor = page[bound]
    if (cursor !== undefined) {
      where.push(
        `(${key.join(', ')}) ${cursorOperators[bound]} (${placeholder}, ${placeholder}, ${placeholder})`
      )
      values.push(cursor.createdAt, cursor.id, cursor.source)
    }
  }
  const direction = page.take === 'oldest' ? 'ASC' : 'DESC'
  values.push(page.limit)
  const selected = [
    columns.source,
    columns.id,
    columns.type,
    columns.createdAt,
  ].map((c) => qualified(alias, c))
  const sql =
    `SELECT ${selected.join(', ')} FROM ${quoteIdentifier(sqlTableName(searchableRecords))} AS ${alias}` +
    (where.length <= 0 ? '' : ` WHERE ${where.join(' AND ')}`) +
    ` ORDER BY ${key.map((k) => `${k} ${direction}`).join(', ')} LIMIT ${placeholder}`
  return { strings: sql.split(placeholder), values }
}

/** 葉が指す query の関数の持ち主と、その関数が読めるテーブルの SQL の名前 (spec plugin-read-scope) */
export type QueryTarget = {
  query: object
  readable: readonly string[]
}

/** 条件の列を、木の葉ごとにたどる */
function columnsOf(condition: Condition): Column[] {
  return 'connection' in condition
    ? condition.conditions.flatMap(columnsOf)
    : [condition.column]
}

/**
 * Queries の要素ごとに、`idColumn` の表が `readable` (葉の query の関数が読めるテーブル) にあり、
 * 条件のすべての列が `idColumn` と同じ表の定義 (同一性で比べる) であることを確かめ、外れれば葉の名前を含む例外を投げる
 */
export function checkQueries(
  leaf: Pick<SearchLeaf, 'kind' | 'name' | 'query'>,
  queries: Queries,
  readable: readonly string[]
): void {
  const readableSet = new Set(readable)
  for (const { idColumn, condition } of queries) {
    const tableName = sqlTableName(idColumn.table)
    if (!readableSet.has(tableName)) {
      throw new Error(
        `${describeLeaf(leaf)} cannot search ${tableName}: ` +
          `it can read ${0 < readable.length ? readable.join(', ') : 'no tables'}`
      )
    }
    for (const column of columnsOf(condition)) {
      if (column.table !== idColumn.table) {
        throw new Error(
          `${describeLeaf(leaf)} cannot use column ${sqlTableName(column.table)}.${column.name} ` +
            `in a condition on ${tableName}`
        )
      }
    }
  }
}

/**
 * 木の葉を、`lookup` で引いた持ち主の `query` の関数で Queries にし (前から順に 1 つずつ呼ぶ)、列を検査する。
 * 持ち主が無いか、`query` の自身の持つ名前で関数でないものは、解決できない葉として空の Queries にし、`unresolved` に集める。
 * 関数が投げたか、返したものが配列でないか、列の検査に外れたら、葉の名前を含む例外を投げる
 */
export async function resolveSearchTree(
  tree: SearchTree,
  lookup: (leaf: SearchLeaf) => QueryTarget | undefined
): Promise<{ tree: ResolvedTree; unresolved: SearchResult['unresolved'] }> {
  const unresolved: SearchResult['unresolved'] = []

  async function resolve(t: SearchTree): Promise<ResolvedTree> {
    if ('connection' in t) {
      const children: ResolvedTree[] = []
      for (const child of t.children) {
        children.push(await resolve(child))
      }
      return { connection: t.connection, children }
    }
    const leaf: SearchLeaf = t
    const target = lookup(leaf)
    const fn: unknown =
      target !== undefined && Object.hasOwn(target.query, leaf.query)
        ? (target.query as { [name in string]: unknown })[leaf.query]
        : undefined
    if (target === undefined || typeof fn !== 'function') {
      unresolved.push({ kind: leaf.kind, name: leaf.name, query: leaf.query })
      return { leaf, queries: [] }
    }
    let queries: unknown
    try {
      queries = await (fn as (...args: unknown[]) => unknown)(...leaf.args)
    } catch (e) {
      throw new Error(`cannot search by ${describeLeaf(leaf)}`, { cause: e })
    }
    if (!Array.isArray(queries)) {
      throw new Error(
        `cannot search by ${describeLeaf(leaf)}: it did not return an array`
      )
    }
    checkQueries(leaf, queries as Queries, target.readable)
    return { leaf, queries: queries as Queries }
  }

  return { tree: await resolve(tree), unresolved }
}

/**
 * 検索する。葉を解決し (`resolveSearchTree`)、組んだ文 (`buildSearchSql`) を `sqlStore` で読む。
 * 1 つの状態を読むよう、呼ぶ側が operation の記録・適用と同じ列 (exclusive) の中で呼ぶ
 */
export async function runSearch(
  {
    sqlStore,
    lookup,
  }: {
    sqlStore: Pick<SqlStore, 'sql'>
    lookup: (leaf: SearchLeaf) => QueryTarget | undefined
  },
  tree: SearchTree,
  page: SearchPage
): Promise<SearchResult> {
  const resolved = await resolveSearchTree(tree, lookup)
  const { strings, values } = buildSearchSql(resolved.tree, page)
  const rows = await sqlStore
    .sql(strings, ...values)
    .fetch<{ [key in string]: unknown }>()
  const records = rows.map(({ source, id, type, createdAt }) => {
    if (
      typeof source !== 'string' ||
      typeof id !== 'string' ||
      typeof type !== 'string' ||
      typeof createdAt !== 'number'
    ) {
      throw new Error(
        `unexpected row of ${sqlTableName(searchableRecords)} in a search result`
      )
    }
    return { source, id, type, createdAt }
  })
  return {
    records: page.take === 'oldest' ? records.reverse() : records,
    unresolved: resolved.unresolved,
  }
}
