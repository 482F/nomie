import {
  canLookUpFullTextIndex,
  columnValueToSql,
  fullTextIndexName,
  fullTextVocabularyName,
  hasFullTextIndex,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { isIndexedContainsValue } from './contains-length.ts'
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

/**
 * 条件の木。子の無い `and` はすべてのレコードに、子の無い `or` はどのレコードにも一致する集合の単位元。
 * `not` は、検索の対象のレコードのうち子に一致しないもの
 */
export type SearchTree =
  | SearchLeaf
  | { connection: 'and' | 'or'; children: SearchTree[] }
  | { not: SearchTree }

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
  | { not: ResolvedTree }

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

/** 条件の葉のうち `contains` のもの */
type ContainsCondition = Extract<Condition, { column: Column }> & {
  operator: 'contains'
}

/**
 * 準備で、語彙の表で引くと決めた 1〜2 文字の `contains` の葉 (change search-leftovers の Decision 4)。
 * 葉の条件の値そのもので持つ (同じ列と値でも、現れごとに決める)
 */
export type VocabularyLeaves = ReadonlySet<Condition>

/**
 * `contains` の葉の引き方 (change search-leftovers の Decision 3)。文の形 (`containsCondition`) と区切る要素の選び方 (`hasSlowContains`) は、どちらもこの結果だけで決める。
 * - `match`: 全文索引の `MATCH` (3 文字以上)
 * - `vocabulary`: 全文索引の語彙の表 (1〜2 文字で、準備で語彙から引くと決めた葉)
 * - `like`: `LIKE`。遅い要素として区切って集める
 */
export function planContains(
  condition: ContainsCondition,
  vocabulary: VocabularyLeaves
): 'match' | 'vocabulary' | 'like' {
  const { column, value } = condition
  if (
    typeof value !== 'string' ||
    !hasFullTextIndex(column) ||
    !canLookUpFullTextIndex(value)
  ) {
    return 'like'
  }
  if (isIndexedContainsValue(value)) {
    return 'match'
  }
  return vocabulary.has(condition) ? 'vocabulary' : 'like'
}

/** 1〜2 文字の値を語彙の表で引く候補か (全文索引のある列で、索引で引ける 1〜2 文字の値) */
function isVocabularyCandidate(condition: ContainsCondition): boolean {
  const { column, value } = condition
  return (
    typeof value === 'string' &&
    hasFullTextIndex(column) &&
    canLookUpFullTextIndex(value) &&
    value !== '' &&
    !isIndexedContainsValue(value)
  )
}

/** 条件が、区切って集める `contains` (`planContains` が `like`) を含むか */
function hasSlowContains(
  condition: Condition,
  vocabulary: VocabularyLeaves
): boolean {
  if ('connection' in condition) {
    return condition.conditions.some((c) => hasSlowContains(c, vocabulary))
  }
  return (
    condition.operator === 'contains' &&
    planContains(condition as ContainsCondition, vocabulary) === 'like'
  )
}

/** `LIKE ? ESCAPE '\'` の値: `%`・`_`・`\` の前に `\` を置き、前後に `%` を付ける */
function likeContainsPattern(value: string): string {
  return `%${value.replace(/[%_\\]/gu, (c) => `\\${c}`)}%`
}

/** FTS5 の `MATCH` の値: `"` で囲んだ phrase (中の `"` は 2 つ重ねる) */
function matchPhrase(value: string): string {
  return `"${value.replaceAll('"', '""')}"`
}

/** 語彙の表の `term` の範囲の上の端: 値の後ろに U+10FFFF を 2 つ (trigram は 3 文字なので、値で始まる語はこれ以下) */
function vocabularyUpperBound(value: string): string {
  return `${value}\u{10ffff}\u{10ffff}`
}

/**
 * 条件を SQL の式にする部品。値は `values` に順に積み、文の値の位置には印を置く (`buildSearchSql` と `buildCollectSql` が使う)。
 * 値の変換が投げたら、そのまま投げる
 */
function createConditionBuilder(vocabulary: VocabularyLeaves) {
  const values: SearchSqlValue[] = []

  function value(column: Column, v: unknown): string {
    values.push(columnValueToSql(column, v))
    return placeholder
  }

  /**
   * `contains` の条件。`planContains` の引き方で、`rowid IN (仮想表の MATCH)`・`rowid IN (語彙の表の term の範囲の doc)`・`LIKE` にする。
   * どの値も列の型の変換を通す (`string` の列でなければ失敗する)
   */
  function containsCondition(tableAlias: string, c: ContainsCondition): string {
    const { column, value: v } = c
    if (typeof v !== 'string') {
      throw new Error(
        `the value of contains for column ${column.name} must be a string`
      )
    }
    switch (planContains(c, vocabulary)) {
      case 'match': {
        const fts = quoteIdentifier(fullTextIndexName(column))
        return `${tableAlias}.rowid IN (SELECT rowid FROM ${fts} WHERE ${fts} MATCH ${value(column, matchPhrase(v))})`
      }
      case 'vocabulary': {
        const table = quoteIdentifier(fullTextVocabularyName(column))
        return `${tableAlias}.rowid IN (SELECT doc FROM ${table} WHERE term >= ${value(column, v)} AND term <= ${value(column, vocabularyUpperBound(v))})`
      }
      case 'like':
        return `${qualified(tableAlias, column)} LIKE ${value(column, likeContainsPattern(v))} ESCAPE '\\'`
    }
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
    if (c.operator === 'contains') {
      return containsCondition(tableAlias, c as ContainsCondition)
    }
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

  return { values, value, condition }
}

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
  page: SearchPage,
  /** 先に ID の集合にした要素 (区切って集めた遅い要素) と、その集合を置いた temp の表の名前 (`runSearch`) */
  collected: ReadonlyMap<Queries[number], string> = new Map(),
  /** 準備で語彙の表で引くと決めた葉 (`chooseVocabularyLeaves`) */
  vocabulary: VocabularyLeaves = new Set()
): SearchSql {
  const { values, condition } = createConditionBuilder(vocabulary)
  const columns = searchableRecords.columns

  function element(q: Queries[number]): string {
    const temp = collected.get(q)
    if (temp !== undefined) {
      return `${qualified(alias, columns.id)} IN (SELECT "id" FROM temp.${quoteIdentifier(temp)})`
    }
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
    if ('not' in t) {
      // 子が NULL (IN の副問い合わせに NULL がある) でも、肯定と否定で行を分け合うよう、NOT でなく IS NOT TRUE にする
      return `(${node(t.not)}) IS NOT TRUE`
    }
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

/**
 * 木の葉の Queries の要素のうち、全文索引で引けない `contains` を含む要素 (遅い要素)。区切って先に ID の集合にする (design の Decision 7)
 */
export function findSlowLeafElements(
  tree: ResolvedTree,
  vocabulary: VocabularyLeaves = new Set()
): { leaf: SearchLeaf; element: Queries[number] }[] {
  if ('not' in tree) {
    return findSlowLeafElements(tree.not, vocabulary)
  }
  if ('leaf' in tree) {
    const { leaf } = tree
    return tree.queries
      .filter((q) => hasSlowContains(q.condition, vocabulary))
      .map((element) => ({ leaf, element }))
  }
  return tree.children.flatMap((child) =>
    findSlowLeafElements(child, vocabulary)
  )
}

/** 1 回の検索で、語彙の表から読む出現の合計の上限 (change search-leftovers の Decision 4) */
export const vocabularyOccurrenceLimit = 5000

/** 木の中の、語彙の表で引く候補の `contains` の葉 (木の順。現れるたびに 1 つ) */
export function findVocabularyCandidates(
  tree: ResolvedTree
): ContainsCondition[] {
  function ofCondition(c: Condition): ContainsCondition[] {
    if ('connection' in c) {
      return c.conditions.flatMap(ofCondition)
    }
    return c.operator === 'contains' &&
      isVocabularyCandidate(c as ContainsCondition)
      ? [c as ContainsCondition]
      : []
  }
  if ('not' in tree) {
    return findVocabularyCandidates(tree.not)
  }
  if ('leaf' in tree) {
    return tree.queries.flatMap((q) => ofCondition(q.condition))
  }
  return tree.children.flatMap(findVocabularyCandidates)
}

/** 語彙の表の、値で始まる語の出現を `limit` 件まで数える文 */
export function buildCountVocabularySql(
  condition: ContainsCondition,
  limit: number
): SearchSql {
  const value = condition.value as string
  const table = quoteIdentifier(fullTextVocabularyName(condition.column))
  const sql = `SELECT count(*) AS "count" FROM (SELECT 1 FROM ${table} WHERE term >= ${placeholder} AND term <= ${placeholder} LIMIT ${placeholder})`
  return {
    strings: sql.split(placeholder),
    values: [
      columnValueToSql(condition.column, value),
      columnValueToSql(condition.column, vocabularyUpperBound(value)),
      limit,
    ],
  }
}

/**
 * 語彙の表で引く葉を決める (change search-leftovers の Decision 4)。候補を木の順に、現れるたびに出現を残り + 1 件まで数え、残り以下なら語彙で引くと決めて残りから引く。
 * 超えたら、その葉と残りの候補は `like` にする。同じ葉 (同じ条件の値) がもう一度現れて超えたら、前の現れも `like` にする (文は現れごとに語彙を読むため)。
 * 数えるのは残り + 1 件までなので、読む出現は合わせて上限 + 候補の数まで
 */
export async function chooseVocabularyLeaves(
  tree: ResolvedTree,
  count: (sql: SearchSql) => Promise<number>
): Promise<Set<Condition>> {
  const chosen = new Set<Condition>()
  let remaining = vocabularyOccurrenceLimit
  for (const candidate of findVocabularyCandidates(tree)) {
    const occurrences = await count(
      buildCountVocabularySql(candidate, remaining + 1)
    )
    if (remaining < occurrences) {
      chosen.delete(candidate)
      break
    }
    remaining -= occurrences
    chosen.add(candidate)
  }
  return chosen
}

/** 区切って集める 1 つの区切りの行の数 (rowid の範囲の幅。10 万行の LIKE で 1 区切り 3 ms ほど) */
export const collectChunkSize = 2000

/** 遅い要素の ID の集合を置く temp の表を作る文 */
export function createCollectTableSql(temp: string): string {
  return `CREATE TEMP TABLE ${quoteIdentifier(temp)} ("id" PRIMARY KEY) WITHOUT ROWID`
}

/** 遅い要素の ID の集合を置いた temp の表を捨てる文 */
export function dropCollectTableSql(temp: string): string {
  return `DROP TABLE IF EXISTS temp.${quoteIdentifier(temp)}`
}

/** 遅い要素の表の rowid の最大を読む文 (区切りの範囲の終わり) */
export function maxRowidSql(element: Queries[number]): string {
  return `SELECT max(rowid) AS "maxRowid" FROM ${quoteIdentifier(sqlTableName(element.idColumn.table))}`
}

/**
 * 遅い要素の、rowid が `after` より大きく `upTo` 以下の行のうち条件を満たす行の `idColumn` を、temp の表に足す文。
 * 値の変換が投げたら、そのまま投げる (呼ぶ側が葉の名前を含むエラーにする)
 */
export function buildCollectSql(
  element: Queries[number],
  temp: string,
  after: number,
  upTo: number,
  vocabulary: VocabularyLeaves = new Set()
): SearchSql {
  const { values, condition } = createConditionBuilder(vocabulary)
  const table = quoteIdentifier(sqlTableName(element.idColumn.table))
  const where = condition(innerAlias, element.condition)
  values.push(after, upTo)
  const sql =
    `INSERT OR IGNORE INTO temp.${quoteIdentifier(temp)} ("id") SELECT ${qualified(innerAlias, element.idColumn)} ` +
    `FROM ${table} AS ${innerAlias} WHERE (${where}) AND ${innerAlias}.rowid > ${placeholder} AND ${innerAlias}.rowid <= ${placeholder}`
  return { strings: sql.split(placeholder), values }
}

/** 葉が指す query の関数の持ち主と、その関数が読めるテーブルの SQL の名前 (spec plugin-read-scope) */
export type QueryTarget = {
  query: object
  readable: readonly string[]
}

/** 条件の葉 (列と演算子と値) をたどる */
function leafConditionsOf(
  condition: Condition
): Extract<Condition, { column: Column }>[] {
  return 'connection' in condition
    ? condition.conditions.flatMap(leafConditionsOf)
    : [condition]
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
    for (const c of leafConditionsOf(condition)) {
      if (c.operator === 'contains' && c.column.type.name !== 'string') {
        throw new Error(
          `${describeLeaf(leaf)} cannot use contains on column ${sqlTableName(c.column.table)}.${c.column.name}, which is not a string column`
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
    if ('not' in t) {
      return { not: await resolve(t.not) }
    }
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

/** 検索が使う、本体の部品 (plugin-runtime が渡す) */
export type SearchContext = {
  sqlStore: Pick<SqlStore, 'sql'>
  lookup: (leaf: SearchLeaf) => QueryTarget | undefined
  /**
   * `fn` を、operation の記録・適用と同じ列 (exclusive) の 1 回の処理として行う。
   * 検索は、遅い要素を区切って集める間、区切りごとにこれを呼び、列を譲る (design の Decision 7)
   */
  exclusive: <T>(fn: () => Promise<T>) => Promise<T>
  /** 変化の世代。operation が applied になるか、プラグインを作り直すと増える (区切りの間の変化を見つける) */
  generation: () => number
}

/** 区切りの間に変化があったときに集め直す回数。超えたら、区切らずに 1 回の exclusive で集める (進むことを保証する) */
export const maxCollectRetries = 3

/** temp の表の名前の通し番号 (同じ接続で同時に走る検索の表が重ならないように) */
let collectTableCount = 0

/**
 * 検索する。葉を解決し (`resolveSearchTree`)、組んだ文 (`buildSearchSql`) を読む。1 つの状態を読むよう、
 * 葉の解決・遅い要素の集合・最後の SELECT が、同じ世代 (間に変化の無い状態) で行われたときだけ結果を返す (design の Decision 7)。
 * - 遅い要素が無ければ、すべてを 1 回の exclusive で行う
 * - 遅い要素は、temp の表に、rowid の範囲 `collectChunkSize` 行ずつ、区切りごとに exclusive に入り直して集める
 * - 区切りの間に世代が変わったら、葉の解決から集め直す。`maxCollectRetries` 回を超えたら、区切らずに 1 回の exclusive で行う
 * - `signal` が中止されたら、次の区切りの前で中止の理由で reject する。temp の表は、成功でも失敗でも捨てる
 */
export async function runSearch(
  context: SearchContext,
  tree: SearchTree,
  page: SearchPage,
  signal?: AbortSignal
): Promise<SearchResult> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    const result = await tryRunSearch(
      context,
      tree,
      page,
      maxCollectRetries <= attempt,
      signal
    )
    if (result !== undefined) {
      return result
    }
  }
}

/** 1 回の試み。区切りの間に世代が変わったら undefined。`whole` なら区切らずに 1 回の exclusive で行う */
async function tryRunSearch(
  { sqlStore, lookup, exclusive, generation }: SearchContext,
  tree: SearchTree,
  page: SearchPage,
  whole: boolean,
  signal: AbortSignal | undefined
): Promise<SearchResult | undefined> {
  const temps: string[] = []

  /** 遅い要素を、temp の表に `after` から `upTo` までの範囲で集める */
  async function collect(
    slow: { leaf: SearchLeaf; element: Queries[number] },
    temp: string,
    after: number,
    upTo: number,
    vocabulary: VocabularyLeaves
  ) {
    let sql: SearchSql
    try {
      sql = buildCollectSql(slow.element, temp, after, upTo, vocabulary)
    } catch (e) {
      throw new Error(`cannot search by ${describeLeaf(slow.leaf)}`, {
        cause: e,
      })
    }
    await sqlStore.sql(sql.strings, ...sql.values).execute()
  }

  /** 葉を解決し、語彙の表で引く葉を決め、遅い要素の temp の表を作り、各表の rowid の最大を読む */
  async function prepare() {
    const resolved = await resolveSearchTree(tree, lookup)
    const vocabulary = await chooseVocabularyLeaves(
      resolved.tree,
      async ({ strings, values }) => {
        const [row] = await sqlStore
          .sql(strings, ...values)
          .fetch<{ count: number }>()
        return row?.count ?? 0
      }
    )
    const slows = []
    for (const slow of findSlowLeafElements(resolved.tree, vocabulary)) {
      const temp = `search ${++collectTableCount}`
      await sqlStore.sql([createCollectTableSql(temp)]).execute()
      temps.push(temp)
      const [row] = await sqlStore
        .sql([maxRowidSql(slow.element)])
        .fetch<{ maxRowid: number | null }>()
      slows.push({ ...slow, temp, maxRowid: row?.maxRowid ?? 0 })
    }
    return { resolved, slows, vocabulary }
  }

  /** 集めた temp の表で、最後の SELECT を読む */
  async function finish({
    resolved,
    slows,
    vocabulary,
  }: Awaited<ReturnType<typeof prepare>>): Promise<SearchResult> {
    const collected = new Map(slows.map(({ element, temp }) => [element, temp]))
    const { strings, values } = buildSearchSql(
      resolved.tree,
      page,
      collected,
      vocabulary
    )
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

  try {
    if (whole) {
      return await exclusive(async () => {
        const prepared = await prepare()
        for (const slow of prepared.slows) {
          await collect(slow, slow.temp, 0, slow.maxRowid, prepared.vocabulary)
        }
        return await finish(prepared)
      })
    }
    const prepared = await exclusive(async () => {
      const value = await prepare()
      // 遅い要素が無ければ、同じ exclusive で読み終える
      return value.slows.length <= 0
        ? { done: await finish(value) }
        : { value, generation: generation() }
    })
    if ('done' in prepared) {
      return prepared.done
    }
    const { value, generation: started } = prepared
    for (const slow of value.slows) {
      for (let after = 0; after < slow.maxRowid; after += collectChunkSize) {
        signal?.throwIfAborted()
        const changed = await exclusive(async () => {
          if (generation() !== started) {
            return true
          }
          await collect(
            slow,
            slow.temp,
            after,
            Math.min(after + collectChunkSize, slow.maxRowid),
            value.vocabulary
          )
          return false
        })
        if (changed) {
          return undefined
        }
      }
    }
    signal?.throwIfAborted()
    return await exclusive(async () =>
      generation() === started ? await finish(value) : undefined
    )
  } finally {
    if (0 < temps.length) {
      await exclusive(async () => {
        for (const temp of temps) {
          await sqlStore.sql([dropCollectTableSql(temp)]).execute()
        }
      })
    }
  }
}
