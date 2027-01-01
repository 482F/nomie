import { isIndexedContainsValue } from './contains-length.ts'
import { normalizeTagName } from './plugin/builtin/tag/name.ts'
import { normalizeWord } from './plugin/builtin/text/normalize.ts'
import type { SearchLeaf, SearchTree } from './search.ts'

/*
 * 検索の文字列 (URL の `q` とチャンネルの設定に残る) の書き方。規則の定義はこの 1 か所。
 *
 *   #タグ  @type:messages  語  "空白や括弧を含む語"  '同じく囲んだ語'
 *   空白 = かつ、or = または (かつを先に組む)、括弧で囲む。空の文字列はすべてのレコード
 *
 * 迷ったらエラーにする。エラーにしたものは後から意味を足せるが、一度通したものの意味を変えると、残っている URL の指すものが変わる。
 * 条件は、特定のワークスペースにも、見る人にも、時刻にもよらない (同じ文字列を、横断検索が複数のワークスペースで使う)
 */

/** 文字列の 1 つの条件 */
export type QueryTerm =
  /** タグの付いたレコード。`name` はタグの名前の規則に変えたもの */
  | { kind: 'tag'; name: string }
  /** `@<prefix>:<value>` */
  | { kind: 'prefix'; prefix: string; value: string }
  /** 本文の語 */
  | { kind: 'word'; text: string }

/** 検索の条件。子の無い `and` はすべてのレコード */
export type Query = QueryTerm | { connection: 'and' | 'or'; children: Query[] }

/** 読めない理由 */
export type QueryErrorReason =
  /** 閉じていない `"` か `'` */
  | 'unclosedQuote'
  /** 対の無い `(` か `)` */
  | 'unpairedParenthesis'
  /** 条件があるはずの所に無い (中身の無い括弧、前か後に条件の無い `or`) */
  | 'missingCondition'
  /** 値の無い `#`・`@名前:`・`""`・`''` と、タグの名前にすると空になる値 */
  | 'emptyValue'
  /** 囲まない値に、囲まずに書けない文字がある (`findUnquotable`)。値を `"` で囲む */
  | 'needsQuote'
  /** 閉じる `"`・`'` か `)` のすぐ後ろに文字が続く (空白で区切る) */
  | 'needsSpace'
  /** 囲んだ値の中の、囲んだ引用符か `\` の前でない `\` */
  | 'invalidEscape'
  /** `@名前:値` の形でない */
  | 'invalidPrefix'
  /**
   * 後で意味を足せるように空けてある書き方: 条件の先頭の `-`、囲まない `and`・`not`、
   * 囲まない語の先頭の `ー`、文字も数字も含まない囲まない語 (`|`・`&` など)
   */
  | 'reserved'
  /** 条件が多すぎるか、括弧が深すぎる */
  | 'tooComplex'

/** 読めない理由と、文字列の中の位置 (`start` 以上 `end` 未満) */
export type QueryError = {
  reason: QueryErrorReason
  start: number
  end: number
}

export type ParsedQuery =
  | { succeeded: true; query: Query }
  | { succeeded: false; error: QueryError }

/** 条件の数と、括弧の深さの上限 (SQLite の式の深さの上限を超えて、検索が SQL のエラーで失敗しないように) */
export const maxQueryTerms = 200

/**
 * 3 文字に満たない語 (`countShortQueryWords`) がこれ以上なら、画面が検索に時間がかかりうることを知らせる
 * (語の数そのものは `maxQueryTerms` のほかに上限を置かない)。短い語は全文索引で引けず、全件を区切って読む
 * (1 つで 10 万件あたり 30〜137 ms。backlog の [5])
 */
export const shortQueryWordWarningThreshold = 3

/**
 * 条件の中の、本文の索引で 3 文字に満たない語の数 (本文と同じ規則でそろえた後の符号位置で数える。同じ語も 1 つずつ数える)。
 * そろえて空になる語は何も読まないので数えない
 */
export function countShortQueryWords(query: Query): number {
  if ('connection' in query) {
    return query.children.reduce(
      (sum, child) => sum + countShortQueryWords(child),
      0
    )
  }
  if (query.kind !== 'word') {
    return 0
  }
  const word = normalizeWord(query.text)
  return word !== '' && !isIndexedContainsValue(word) ? 1 : 0
}

class QuerySyntaxError extends Error {
  readonly error: QueryError
  constructor(reason: QueryErrorReason, start: number, end: number) {
    super(`${reason} at ${start}`)
    this.error = { reason, start, end }
  }
}

/** `-` と、それに見える文字 (ハイフン・ダッシュ・マイナス)。条件の先頭では、後の除外のために空けてある */
const dash = /^[-\u2010-\u2015\u2212]/u

/** 長音符 (全角と半角)。囲まない語の先頭では、全角で打った除外の `-` と見分けられないので空けてある */
const prolongedSound = /^[\u30fc\uff70]/u

/** 値を囲む引用符 (半角にした文字で比べる) */
const quotes: ReadonlySet<string> = new Set(['"', "'"])

/** 囲まない語に、文字・数字・多くの絵文字のどれかがあるか。無い語 (`|`・`&`・`...` など) は、後で組み合わせの記号に使えるように空けてある */
const wordContent = /[\p{L}\p{M}\p{N}\p{So}]/u

/**
 * `#`・`@` の条件の値に、囲まずに書ける文字の続き: 文字・数字・多くの絵文字 (肌の色・ZWJ を含む)・`_` `-` `+` と、
 * 後ろにそれらが続く `.` `/` `・`、末尾の `#`。
 * 通す側を決めるのは、`#a、 #b`・`#a・ #b`・`#a#b` などを書いた人の意図と違う名前のタグとして黙って通さないため。足すのは後からできる
 */
const plainValue =
  /^(?:[./・]*[\p{L}\p{M}\p{N}\p{So}\u{1f3fb}-\u{1f3ff}\u200d_+-])*(?:#+$)?/u

/**
 * 囲まない値の中の、囲まずに書けない文字の位置 (無ければ -1)。`half` は値を半角にしたもの、`marked` は `#`・`@` の条件か。
 * 語は、`(`・`"`・`“` `”`・かぎ括弧 (`「」『』｢｣`。後で囲む記号に使えるように空けてある) と、末尾の続きでない `#` を除くすべての文字を通す
 * (`'` は値の先頭でだけ囲む記号で、途中では文字。`don't` は語)。
 * 途中の `#` は、`会議#設計` を書いた人の意図と違う 1 つの語として黙って通さないため (タグの値と同じ。末尾の `C#` は通す)
 */
function findUnquotable(half: string, marked: boolean): number {
  if (!marked) {
    return half.search(/[("“”「」『』｢｣]|#(?!#*$)/u)
  }
  const { length } = plainValue.exec(half)![0]
  return length < half.length ? length : -1
}

/** 全角の英数字と記号 (U+FF01〜U+FF5E) を半角にする。Unicode の版によらない (NFKC は版で変わりうる) */
function toHalfWidth(text: string): string {
  return text.replace(/[\uff01-\uff5e]/gu, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0)
  )
}

/** 字句。条件か、`or` か、括弧 */
type Token = { start: number; end: number } & (
  | { type: '(' | ')' | 'or' }
  | { type: 'term'; term: QueryTerm }
)

/** 文字列を字句に分ける。読めなければ `QuerySyntaxError` を投げる */
function tokenize(text: string): Token[] {
  // 記号の判定は半角にした文字列で行い、値は元の文字列から取る (1 文字ずつの対応なので位置は同じ)
  const half = toHalfWidth(text)
  const tokens: Token[] = []
  let position = 0

  /** 条件や括弧がそこで終われるか (終わり・空白・閉じ括弧) */
  const isBoundary = (at: number) =>
    half.length <= at || /[\s)]/u.test(half.charAt(at))

  function assertBoundary() {
    if (!isBoundary(position)) {
      throw new QuerySyntaxError('needsSpace', position, position + 1)
    }
  }

  /** `"` か `'` で始まる値を、同じ引用符で閉じるまで読む (もう一方の引用符は値の文字) */
  function readQuoted(): string {
    const start = position++
    const quote = half.charAt(start)
    let value = ''
    while (position < text.length) {
      const c = half.charAt(position)
      if (c === quote) {
        position++
        assertBoundary()
        return value
      }
      if (text.charAt(position) === '\\') {
        const next = half.charAt(position + 1)
        if (next !== quote && next !== '\\') {
          throw new QuerySyntaxError('invalidEscape', position, position + 1)
        }
        position++
      }
      value += text.charAt(position++)
    }
    throw new QuerySyntaxError('unclosedQuote', start, text.length)
  }

  /** 囲まない値を、空白か閉じ括弧の前まで読む */
  function readBare(marked: boolean): string {
    const start = position
    while (!isBoundary(position)) {
      position++
    }
    const at = findUnquotable(half.slice(start, position), marked)
    if (0 <= at) {
      throw new QuerySyntaxError('needsQuote', start + at, start + at + 1)
    }
    return text.slice(start, position)
  }

  /** 値を読む。空なら、`start` からの条件の全体を指すエラー。`marked` は `#`・`@` の条件か */
  function readValue(
    start: number,
    marked: boolean
  ): { value: string; quoted: boolean } {
    const quoted = quotes.has(half.charAt(position))
    const value = quoted ? readQuoted() : readBare(marked)
    if (value === '') {
      throw new QuerySyntaxError('emptyValue', start, position)
    }
    return { value, quoted }
  }

  function readToken(): Token {
    const start = position
    const c = half.charAt(start)
    if (c === '(' || c === ')') {
      position++
      if (c === ')') {
        assertBoundary()
      }
      return { type: c, start, end: position }
    }
    if (dash.test(c)) {
      throw new QuerySyntaxError('reserved', start, start + 1)
    }
    if (c === '#') {
      position++
      const name = normalizeTagName(readValue(start, true).value)
      if (name === '') {
        throw new QuerySyntaxError('emptyValue', start, position)
      }
      return {
        type: 'term',
        term: { kind: 'tag', name },
        start,
        end: position,
      }
    }
    if (c === '@') {
      const prefix = /^@([a-z0-9_]+):/u.exec(half.slice(start))?.[1]
      if (prefix === undefined) {
        throw new QuerySyntaxError('invalidPrefix', start, start + 1)
      }
      position += prefix.length + 2
      const { value, quoted } = readValue(start, true)
      return {
        type: 'term',
        term: {
          kind: 'prefix',
          prefix,
          value: quoted ? value : toHalfWidth(value),
        },
        start,
        end: position,
      }
    }
    if (prolongedSound.test(c)) {
      throw new QuerySyntaxError('reserved', start, start + 1)
    }
    const { value, quoted } = readValue(start, false)
    const keyword = quoted ? '' : toHalfWidth(value).toLowerCase()
    if (
      keyword === 'and' ||
      keyword === 'not' ||
      (!quoted && !wordContent.test(value))
    ) {
      throw new QuerySyntaxError('reserved', start, position)
    }
    return keyword === 'or'
      ? { type: 'or', start, end: position }
      : {
          type: 'term',
          term: { kind: 'word', text: value },
          start,
          end: position,
        }
  }

  while (position < text.length) {
    if (/\s/u.test(text.charAt(position))) {
      position++
    } else {
      tokens.push(readToken())
    }
  }
  return tokens
}

/** 子が 1 つなら、その子そのものにする */
function connect(connection: 'and' | 'or', children: Query[]): Query {
  const [first] = children
  return first && children.length === 1 ? first : { connection, children }
}

/** 検索の文字列を解いて条件にする。読めなければ、直さずに理由と位置を返す */
export function parseQuery(text: string): ParsedQuery {
  let tokens: Token[]
  let index = 0
  let terms = 0
  const end = { start: text.length, end: text.length }

  function parseOr(depth: number): Query {
    const children = [parseAnd(depth)]
    while (tokens[index]?.type === 'or') {
      index++
      children.push(parseAnd(depth))
    }
    return connect('or', children)
  }

  function parseAnd(depth: number): Query {
    const children = [parseOperand(depth)]
    for (;;) {
      const type = tokens[index]?.type
      if (type !== 'term' && type !== '(') {
        return connect('and', children)
      }
      children.push(parseOperand(depth))
    }
  }

  function parseOperand(depth: number): Query {
    const token = tokens[index++]
    if (token?.type === 'term') {
      if (maxQueryTerms < ++terms) {
        throw new QuerySyntaxError('tooComplex', token.start, token.end)
      }
      return token.term
    }
    if (token?.type === '(') {
      if (maxQueryTerms <= depth) {
        throw new QuerySyntaxError('tooComplex', token.start, token.end)
      }
      const query = parseOr(depth + 1)
      if (tokens[index++]?.type !== ')') {
        throw new QuerySyntaxError(
          'unpairedParenthesis',
          token.start,
          token.end
        )
      }
      return query
    }
    const { start, end: tokenEnd } = token ?? end
    throw new QuerySyntaxError('missingCondition', start, tokenEnd)
  }

  try {
    tokens = tokenize(text)
    if (tokens.length === 0) {
      return { succeeded: true, query: { connection: 'and', children: [] } }
    }
    const query = parseOr(0)
    const rest = tokens[index]
    if (rest) {
      // 条件と or は parseOr が読み切るので、残るのは対の無い閉じ括弧だけ
      throw new QuerySyntaxError('unpairedParenthesis', rest.start, rest.end)
    }
    return { succeeded: true, query }
  } catch (error) {
    if (error instanceof QuerySyntaxError) {
      return { succeeded: false, error: error.error }
    }
    throw error
  }
}

/** 値を、解くと同じ値に戻る形にする。要るときだけ `"` で囲む */
function formatValue(value: string, kind: QueryTerm['kind']): string {
  const half = toHalfWidth(value)
  const marked = kind !== 'word'
  // 囲まない語は、先頭の記号・組み合わせの語・文字の無い語が別の意味になり、囲まない `@名前:` の値は半角になる。
  // 先頭の `'` (と `"`) は、どの値でも囲む記号として読まれる
  const special =
    (kind === 'word'
      ? dash.test(half) ||
        prolongedSound.test(half) ||
        /^[#@]|^(?:or|and|not)$/iu.test(half) ||
        !wordContent.test(value)
      : kind === 'prefix' && half !== value) || quotes.has(half.charAt(0))
  return special || /[\s)]/u.test(half) || 0 <= findUnquotable(half, marked)
    ? `"${value.replace(/["＂\\]/gu, (c) => `\\${c}`)}"`
    : value
}

/** 2 つの条件が等しいか */
export function isSameQuery(a: Query, b: Query): boolean {
  if ('connection' in a || 'connection' in b) {
    return (
      'connection' in a &&
      'connection' in b &&
      a.connection === b.connection &&
      a.children.length === b.children.length &&
      a.children.every((child, i) => isSameQuery(child, b.children[i]!))
    )
  }
  switch (a.kind) {
    case 'tag':
      return b.kind === 'tag' && a.name === b.name
    case 'prefix':
      return b.kind === 'prefix' && a.prefix === b.prefix && a.value === b.value
    case 'word':
      return b.kind === 'word' && a.text === b.text
  }
}

/**
 * 条件を検索の文字列にする。`parseQuery` で解くと元の条件に等しい。
 * `Query` の型は文字列に書けない形 (子の無い `or`・規則の形でないタグの名前など) も許すので、作った文字列を解いて比べ、違えば例外を投げる
 */
export function formatQuery(query: Query): string {
  const text = toText(query)
  const parsed = parseQuery(text)
  if (!parsed.succeeded || !isSameQuery(parsed.query, query)) {
    throw new Error(
      `the condition cannot be written as a query string: ${JSON.stringify(query)}`
    )
  }
  return text
}

function toText(query: Query): string {
  if ('connection' in query) {
    return query.children
      .map((child) => {
        const text = toText(child)
        // 「または」の中の「かつ」だけは、括弧が無くても同じに組まれる
        return 'connection' in child &&
          !(query.connection === 'or' && child.connection === 'and')
          ? `(${text})`
          : text
      })
      .join(query.connection === 'and' ? ' ' : ' or ')
  }
  switch (query.kind) {
    case 'tag':
      return `#${formatValue(query.name, query.kind)}`
    case 'prefix':
      return `@${query.prefix}:${formatValue(query.value, query.kind)}`
    case 'word':
      return formatValue(query.text, query.kind)
  }
}

/** `@名前` が表す検索の条件。URL に出る名前はここのキーで決まる (query の関数の名前を変えても URL は変わらない) */
const prefixLeaves: ReadonlyMap<string, (value: string) => SearchLeaf> =
  new Map([
    [
      'type',
      (typeName) => ({
        kind: 'index',
        name: 'searchable',
        query: 'type',
        args: [typeName],
      }),
    ],
  ])

/**
 * 条件を検索の実行器の木にする。語は本文の索引 (`text`) の `contains` の葉にする。まだ使えない条件 (知らない `@名前`) は、何にも一致しない条件として木に入れ、`unusable` に並べる
 * (実行器の「解決できない葉」と同じく、全体を失敗にしない。画面が何の効いていないかを出す)
 */
export function toSearchTree(query: Query): {
  tree: SearchTree
  unusable: QueryTerm[]
} {
  const unusable: QueryTerm[] = []
  function convert(q: Query): SearchTree {
    if ('connection' in q) {
      return { connection: q.connection, children: q.children.map(convert) }
    }
    if (q.kind === 'tag') {
      return { kind: 'plugin', name: 'tag', query: 'hasTag', args: [q.name] }
    }
    if (q.kind === 'word') {
      return { kind: 'index', name: 'text', query: 'contains', args: [q.text] }
    }
    const leaf = prefixLeaves.get(q.prefix)?.(q.value)
    if (leaf) {
      return leaf
    }
    unusable.push(q)
    return { connection: 'or', children: [] }
  }
  return { tree: convert(query), unusable }
}

/** ID が `id` の、名前が `typeName` のテーブル定義のレコード 1 件の木 (URL の `<type>/<id>` が指す件を引く) */
export function recordTree(typeName: string, id: string): SearchTree {
  return {
    kind: 'index',
    name: 'searchable',
    query: 'record',
    args: [typeName, id],
  }
}

/** 検索の文字列の中の、`#` で始まる 1 つの語 (補完の対象)。`start` 以上 `end` 未満が語で、`value` は `#` の後から caret までの値 (囲みの引用符を外し、`\` の逃がしを戻したもの) */
export type TagToken = { start: number; end: number; value: string }

/**
 * caret を含む語が `#` で始まれば、その語を返す (検索欄の補完。change tag-completion の Decision 3)。読めない途中の文字列でも、caret の前までを読む。
 * 語の分け方は `tokenize` と同じ定義 (半角にした文字、空白と `)` の境、値の先頭でだけ囲みの始まりになる引用符、`@名前:`) で読む。
 * 語の終わりは、囲まない値なら次の境、閉じた囲みなら境まで、閉じていない囲みなら caret (後ろを消さない)。`-` で始まる語 (後の除外のために空けてある) と `#` の前の caret は null
 */
export function findTagTokenAt(text: string, caret: number): TagToken | null {
  const half = toHalfWidth(text)
  const isBoundary = (at: number) =>
    half.length <= at || /[\s)]/u.test(half.charAt(at))
  let position = 0
  while (position < text.length && position <= caret) {
    const c = half.charAt(position)
    if (/\s/u.test(c) || c === '(' || c === ')') {
      position++
      continue
    }
    const start = position
    if (c === '#') {
      position++
    } else if (c === '@') {
      position += /^@[a-z0-9_]+:/u.exec(half.slice(start))?.[0].length ?? 1
    }
    const valueStart = position
    let value = ''
    let closed = true
    if (quotes.has(half.charAt(position))) {
      const quote = half.charAt(position++)
      closed = false
      while (position < text.length) {
        if (half.charAt(position) === quote) {
          position++
          closed = true
          break
        }
        const next = half.charAt(position + 1)
        if (
          text.charAt(position) === '\\' &&
          (next === quote || next === '\\')
        ) {
          position++
        }
        if (position < caret) {
          value += text.charAt(position)
        }
        position++
      }
    }
    if (closed) {
      while (!isBoundary(position)) {
        position++
      }
    }
    const end = position
    if (caret <= end) {
      if (c !== '#' || caret <= start) {
        return null
      }
      return {
        start,
        end: closed ? end : Math.max(caret, valueStart),
        value:
          valueStart < text.length && quotes.has(half.charAt(valueStart))
            ? value
            : text.slice(valueStart, caret),
      }
    }
  }
  return null
}

/**
 * 語をタグの条件 (`#` と `formatQuery` の形の名前。要るときは `"` で囲む) に置き換え、後ろが空白でなければ空白を 1 つ足す。
 * 置き換えた文字列と、置き換えた後ろ (足した空白の後) の caret の位置を返す。名前が条件に書けなければ例外を投げる
 */
export function completeTagToken(
  text: string,
  token: Pick<TagToken, 'start' | 'end'>,
  name: string
): { text: string; caret: number } {
  const replacement = formatQuery({ kind: 'tag', name })
  const after = text.slice(token.end)
  const space = /^\s/u.test(after) ? '' : ' '
  return {
    text: `${text.slice(0, token.start)}${replacement}${space}${after}`,
    caret: token.start + replacement.length + 1,
  }
}
