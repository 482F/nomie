/**
 * 検索の実行器の SQL の時間と実行計画を測る台 (backlog の [5])。
 * ビルトインのテーブル (searchable・message・tag) と同じ DDL の DB に合成データを入れ、
 * 実行器の SQL を組む関数 (`client-core/src/search.ts` の `buildSearchSql`) で組んだ SQL と、本文の検索の候補の手書きの SQL を測る。
 * 実行器の SQL の形や索引を変えるときは、これを両方のエンジンで `--plans` を付けて回し、索引が効くことを確かめる。
 *
 * 使い方 (nomie のルートで):
 *   node test/src/script/search-bench.ts                 # 10 万件、node:sqlite と sqlite-wasm (メモリ)
 *   node test/src/script/search-bench.ts --records 20000 --runs 3 --plans
 *   node test/src/script/search-bench.ts --text kana --only 本文  # 本文を日本語の文に似せ、多く出る文字の語で本文の索引を比べる
 *
 * - DDL は client-core の各 format.json の `sql` から取る (テーブル名だけ実際の名前に置き換える)。表の形が変われば、ここも追従する
 * - sqlite-wasm は、ブラウザと同じ wasm を Node のメモリで動かす。OPFS の読み書きの時間は含まない (実際の端末で測るのは別)
 * - 乱数は seed から決まるので、同じ引数なら同じデータになる
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import * as tagTable from '@nomie/client-core/plugin/builtin/tag/table.ts'
import {
  normalizeText,
  normalizeWord,
} from '@nomie/client-core/plugin/builtin/text/normalize.ts'
import * as textTable from '@nomie/client-core/plugin/builtin/text/table.ts'
import type { Queries } from '@nomie/client-core/plugin/type.ts'
import {
  buildSearchSql,
  findVocabularyCandidates,
  searchSqlText,
  type ResolvedTree,
  type SearchPage,
} from '@nomie/client-core/search.ts'

const nomieRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const builtinDir = join(nomieRoot, 'client-core/src/plugin/builtin')

const { values: args } = parseArgs({
  options: {
    records: { type: 'string', default: '100000' },
    runs: { type: 'string', default: '5' },
    seed: { type: 'string', default: '1' },
    plans: { type: 'boolean', default: false },
    /** 測る前に ANALYZE をする (本番はしない。統計で計画がどう変わるかを見るとき) */
    analyze: { type: 'boolean', default: false },
    engine: { type: 'string', multiple: true },
    /** 名前にこの文字列を含む候補を飛ばす (時間のかかりすぎるもの) */
    skip: { type: 'string', multiple: true },
    /** 名前にこの文字列を含む候補だけを測る (どれかを含めば測る) */
    only: { type: 'string', multiple: true },
    /**
     * 本文の作り方。words は語の一覧から選んで空白で区切る (語の種類が少ない)。
     * kana は、名詞・助詞・動詞・語尾をつないだ空白の無い文にし、ひらがな (て・い・る・し・た など) が多く出る
     */
    text: { type: 'string', default: 'words' },
  },
})
const recordCount = Number(args.records)
const runs = Number(args.runs)
const engines = args.engine ?? ['node-sqlite', 'sqlite-wasm']
const skips = args.skip ?? []
const onlys = args.only ?? []
const textMode = args.text
if (textMode !== 'words' && textMode !== 'kana') {
  throw new Error(`--text は words か kana: ${textMode}`)
}

// ---- DDL ----

/** format.json の `tables` の、テーブル名ごとの表を作る文 */
function readDdl(plugin: string): Map<string, string> {
  const json = JSON.parse(
    readFileSync(join(builtinDir, plugin, 'format.json'), 'utf8')
  ) as { tables: Record<string, { sql: string[] }> }
  return new Map(
    Object.entries(json.tables).map(([name, table]) => [
      name,
      table.sql.join(';\n'),
    ])
  )
}

function schemaStatements(): string[] {
  const statements: string[] = []
  for (const plugin of ['searchable', 'message', 'tag', 'text']) {
    for (const [name, sql] of readDdl(plugin)) {
      // 表の名前 "t" と、索引の名前 "t(列,...)"・全文索引の仮想表とトリガーと語彙の表の名前 "t fts(列)…" の先頭と、
      // 語彙の表の引数の仮想表の名前 't fts(列)' を、実際の表の名前にする
      statements.push(
        sql
          .replaceAll(/"t([( "])/g, `"${name}$1`)
          .replaceAll("'t fts(", `'${name} fts(`)
      )
    }
  }
  return statements
}

// ---- 合成データ ----

function createRandom(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    // xorshift32
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s / 0x1_0000_0000
  }
}

const words = [
  ...'設計 実装 テスト 会議 予定 メモ 買い物 旅行 読書 映画 料理 運動 仕事 家族 友人 天気 電車 写真 音楽 散歩 掃除 洗濯 勉強 英語 数学 歴史 地図 公園 病院 銀行'.split(
    ' '
  ),
  ...'nomie pinipi sqlite vue router worker opfs sync relay server client query index plugin timeline message tag search cursor lamport version merge conflict draft note link'.split(
    ' '
  ),
]
/** 1 回しか現れない語 (まれな語の検索に使う) */
const rareWord = 'ほとんど出ない語'

// --text kana の文の部品。日本語の文のように、ひらがなの語尾と助詞が多く出る
const kanaNouns = [
  ...'設計 実装 会議 予定 買い物 旅行 読書 映画 料理 運動 仕事 家族 友人 天気 電車 写真 音楽 散歩 掃除 洗濯 勉強 英語 歴史 地図 公園 病院 銀行 資料 結果 問題 理由 方法 時間 場所 説明 返事 連絡 準備 確認'.split(
    ' '
  ),
  ...'テスト メモ サーバ データ コード ブラウザ タグ リスト ページ ボタン'.split(
    ' '
  ),
]
const kanaParticles = 'は が を に で と の も へ から まで より'.split(' ')
const kanaVerbs =
  '書い 読ん 行っ 作っ 使っ 考え 話し 思っ 調べ 直し 試し 決め 待っ 見 出し 入れ 送っ 聞い 置い 続け'.split(
    ' '
  )
const kanaEndings =
  'ている ていた ました ます た ない ません てみた ておく ようにする ということ だと思う かもしれない てしまった ておきたい'.split(
    ' '
  )

/** 名詞・助詞を 1〜3 組と、動詞と語尾をつないだ 1 文 */
function kanaSentence(random: () => number): string {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!
  const pairs = 1 + Math.floor(random() * 3)
  let sentence = ''
  for (let i = 0; i < pairs; i++) {
    sentence += pick(kanaNouns) + pick(kanaParticles)
  }
  return `${sentence}${pick(kanaVerbs)}${pick(kanaEndings)}。`
}

type Data = {
  records: { id: string; type: string; createdAt: number }[]
  texts: Map<string, string>
  tagIds: string[]
  attachments: { recordId: string; tagId: string }[]
}

function createData(count: number, seed: number): Data {
  const random = createRandom(seed)
  const start = Date.UTC(2025, 0, 1)
  const span = 2 * 365 * 24 * 60 * 60 * 1000
  const tagIds = Array.from({ length: 300 }, (_, i) => `tag:t${i}`)
  const records: Data['records'] = []
  const texts = new Map<string, string>()
  const attachments: Data['attachments'] = []
  const times = Array.from(
    { length: count },
    () => start + Math.floor(random() * span)
  ).sort((a, b) => a - b)
  times.forEach((createdAt, i) => {
    // UUIDv7 に似た、時刻で並ぶ ID
    const id = `${createdAt.toString(16).padStart(12, '0')}-${i.toString(16).padStart(8, '0')}`
    // 8 割は message、2 割は searchable にだけある別の type (RSS の記事を想定)
    const type = random() < 0.8 ? 'messages' : 'rssArticles'
    records.push({ id, type, createdAt })
    if (type === 'messages') {
      const text =
        textMode === 'kana'
          ? Array.from({ length: 1 + Math.floor(random() * 4) }, () =>
              kanaSentence(random)
            ).join('')
          : Array.from(
              { length: 5 + Math.floor(random() * 25) },
              () => words[Math.floor(random() * words.length)]
            ).join(' ')
      texts.set(id, i === Math.floor(count / 3) ? `${text} ${rareWord}` : text)
    }
    // タグは 0〜3 個。番号の小さいタグほど多く付く (Zipf に近い)
    const tagCount = Math.floor(random() * 4)
    const chosen = new Set<string>()
    for (let t = 0; t < tagCount; t++) {
      chosen.add(tagIds[Math.floor(tagIds.length * random() ** 3)]!)
    }
    for (const tagId of chosen) {
      attachments.push({ recordId: id, tagId })
    }
  })
  return { records, texts, tagIds, attachments }
}

/** searchable の行の source (元のプラグインの名前) */
function sourceOf(record: Data['records'][number]): string {
  return record.type === 'messages' ? 'message' : 'rss'
}

// ---- 実行の口 (node:sqlite と sqlite-wasm を同じ形で使う) ----

type Value = SQLInputValue
type Row = Record<string, unknown>
type Engine = {
  name: string
  exec(sql: string): void
  all(sql: string, params?: Value[]): Row[]
  /** 1 つのトランザクションで、同じ文を行ごとに実行する */
  insertMany(sql: string, rows: Value[][]): void
  close(): void
}

function openNodeSqlite(): Engine {
  const db = new DatabaseSync(':memory:')
  return {
    name: 'node-sqlite',
    exec: (sql) => db.exec(sql),
    all(sql, params = []) {
      return db.prepare(sql).all(...params)
    },
    insertMany(sql, rows) {
      const statement = db.prepare(sql)
      db.exec('BEGIN')
      for (const row of rows) statement.run(...row)
      db.exec('COMMIT')
    },
    close: () => db.close(),
  }
}

async function openSqliteWasm(): Promise<Engine> {
  // nomie の test は sqlite-wasm に直接依存しないので、tsutil の依存から読む (tsutil と同じ版)
  const require = createRequire(join(nomieRoot, '../tsutil/package.json'))
  const entry = require
    .resolve('@sqlite.org/sqlite-wasm')
    .replace(/index\.mjs$/, 'node.mjs')
  const { default: init } = (await import(entry)) as {
    default: () => Promise<any>
  }
  const sqlite3 = await init()
  const db = new sqlite3.oo1.DB(':memory:')
  return {
    name: 'sqlite-wasm',
    exec: (sql) => db.exec(sql),
    all: (sql, params = []) =>
      db.exec({
        sql,
        bind: params.length > 0 ? params : undefined,
        rowMode: 'object',
        returnValue: 'resultRows',
      }),
    insertMany(sql, rows) {
      const statement = db.prepare(sql)
      db.exec('BEGIN')
      for (const row of rows) {
        statement.bind(row).stepReset()
      }
      db.exec('COMMIT')
      statement.finalize()
    },
    close: () => db.close(),
  }
}

function load(engine: Engine, data: Data) {
  for (const statement of schemaStatements()) engine.exec(statement)
  engine.insertMany(
    'INSERT INTO searchable_records (source, id, type, created_at) VALUES (?, ?, ?, ?)',
    data.records.map((r) => [sourceOf(r), r.id, r.type, r.createdAt])
  )
  const messages = data.records.filter((r) => r.type === 'messages')
  engine.insertMany(
    'INSERT INTO messages (id, author, created_at, deleted, post_id, post_lamport) VALUES (?, ?, ?, 0, ?, ?)',
    messages.map((r, i) => [r.id, 'nan', r.createdAt, r.id, i])
  )
  engine.insertMany(
    'INSERT INTO message_versions (id, lamport, message_id, text, user) VALUES (?, ?, ?, ?, ?)',
    messages.map((r, i) => [r.id, i, r.id, data.texts.get(r.id)!, 'nan'])
  )
  engine.insertMany(
    "INSERT INTO text_records (source, id, text) VALUES ('message', ?, ?)",
    messages.map((r) => [r.id, normalizeText(data.texts.get(r.id)!)])
  )
  engine.insertMany(
    "INSERT INTO tags (id, name, color, lamport, operation_id) VALUES (?, ?, '', 0, ?)",
    data.tagIds.map((id) => [id, id.slice(4), id])
  )
  engine.insertMany(
    'INSERT INTO tag_records (record_id, tag_id, attached, lamport, operation_id) VALUES (?, ?, 1, 0, ?)',
    data.attachments.map((a) => [
      a.recordId,
      a.tagId,
      `${a.recordId}/${a.tagId}`,
    ])
  )
}

// ---- 候補の SQL ----

const order = 'ORDER BY sr.created_at DESC, sr.id DESC, sr.source DESC LIMIT 50'
type Case = { name: string; sql: string; params?: Value[] }

const searchable = searchableTable.records.columns
const tagRecords = tagTable.tagsRecords.columns
/** searchable の `type` の条件 (実行器では searchable の query の `type` が返すもの) */
function typeLeaf(type: string): ResolvedTree {
  const queries: Queries = [
    {
      idColumn: searchable.id,
      condition: { column: searchable.type, operator: 'equal', value: type },
    },
  ]
  return {
    leaf: { kind: 'index', name: 'searchable', query: 'type', args: [type] },
    queries,
  }
}
/** tag の `hasTag` が返すのと同じ形の条件 (子孫の無いタグ) */
function tagLeaf(tagId: string): ResolvedTree {
  const queries: Queries = [
    {
      idColumn: tagRecords.recordId,
      condition: {
        connection: 'and',
        conditions: [
          { column: tagRecords.tagId, operator: 'in', value: [tagId] },
          { column: tagRecords.attached, operator: 'equal', value: true },
        ],
      },
    },
  ]
  return {
    leaf: { kind: 'plugin', name: 'tag', query: 'hasTag', args: [tagId] },
    queries,
  }
}
/** searchable の `record` が返すのと同じ形の条件 */
function recordLeaf(type: string, id: string): ResolvedTree {
  const queries: Queries = [
    {
      idColumn: searchable.id,
      condition: {
        connection: 'and',
        conditions: [
          { column: searchable.type, operator: 'equal', value: type },
          { column: searchable.id, operator: 'equal', value: id },
        ],
      },
    },
  ]
  return {
    leaf: {
      kind: 'index',
      name: 'searchable',
      query: 'record',
      args: [type, id],
    },
    queries,
  }
}
const textColumns = textTable.records.columns
/** text の `contains` が返すのと同じ形の条件 (語は本文と同じ規則でそろえる) */
function wordLeaf(word: string): ResolvedTree {
  const value = normalizeWord(word)
  const queries: Queries = [
    {
      idColumn: textColumns.id,
      condition: { column: textColumns.text, operator: 'contains', value },
    },
  ]
  return {
    leaf: { kind: 'index', name: 'text', query: 'contains', args: [word] },
    queries,
  }
}
const and = (...children: ResolvedTree[]): ResolvedTree => ({
  connection: 'and',
  children,
})
const or = (...children: ResolvedTree[]): ResolvedTree => ({
  connection: 'or',
  children,
})
/** 実行器の SQL (`buildSearchSql`) の候補 */
/**
 * 実行器の SQL の候補。`vocabulary` なら、1〜2 文字の語をすべて語彙の表で引く形にする
 * (実行器は、1 回の検索で語彙から読む出現を合わせて 5000 までにし、超える語は区切って LIKE で集める。ここは語彙で引いたときの 1 つの文の時間)
 */
function executor(
  name: string,
  tree: ResolvedTree,
  page?: SearchPage,
  vocabulary = false
): Case {
  const built = buildSearchSql(
    tree,
    page ?? { limit: 50 },
    new Map(),
    new Set(vocabulary ? findVocabularyCandidates(tree) : [])
  )
  return {
    name: `exec ${name}`,
    sql: searchSqlText(built),
    params: built.values,
  }
}

function cases(data: Data, fts: boolean): Case[] {
  /** 新しい方から 5,000 件目あたりのカーソルの前 (読み足しの深いページ) */
  const deep = data.records[Math.max(0, data.records.length - 5000)]!
  const deepPage: SearchPage = {
    limit: 50,
    before: { createdAt: deep.createdAt, id: deep.id, source: sourceOf(deep) },
  }
  /** 同じ位置の、timeline の範囲と新着の読み方 (古い側から取る) */
  const { before } = deepPage
  const rangePage: SearchPage = { limit: 501, from: before, take: 'oldest' }
  const newerPage: SearchPage = { limit: 100, after: before, take: 'oldest' }
  const message = data.records.find((r) => r.type === 'messages')!
  const popularTag = data.tagIds[0]!
  const rareTag = data.tagIds[data.tagIds.length - 1]!
  const secondTag = data.tagIds[1]!
  const text = `SELECT v.message_id AS id FROM message_versions AS v WHERE v.text LIKE '%' || ? || '%'`
  // 本文の検索の候補 (別の change で決める)。条件ごとの id の集合を作り、searchable と結合して並べる
  const cte = (name: string, body: string, params: Value[]): Case => ({
    name: `cte  ${name}`,
    sql: `WITH c AS (${body}) SELECT sr.id, sr.type FROM searchable_records AS sr JOIN c ON sr.id = c.id ${order}`,
    params,
  })
  // searchable を時刻の順に読み、条件を EXISTS で確かめる (索引で順に読めば、50 件見つかった時点で止まる)
  const exists = (name: string, where: string, params: Value[]): Case => ({
    name: `exst ${name}`,
    sql: `SELECT sr.id, sr.type FROM searchable_records AS sr WHERE ${where} ${order}`,
    params,
  })
  // 条件の id の集合を IN で引き、searchable は時刻の順に読む (集合は作り切るが、並べ替えは要らない)
  const inSet = (name: string, body: string, params: Value[]): Case => ({
    name: `in   ${name}`,
    sql: `SELECT sr.id, sr.type FROM searchable_records AS sr WHERE sr.id IN (${body}) ${order}`,
    params,
  })
  /**
   * 本文の索引の比べ (--text kana)。実行器と同じ `sr.id IN (…)` の形で、多く出る文字の語を trigram・1 文字ずつ・符号位置の語で引く。
   * 3 文字に満たない語は trigram で引けないので、LIKE (集合と EXISTS) を測る
   */
  function kanaCases(data: Data): Case[] {
    const texts = [...data.texts.values()]
    const label = (word: string) => {
      const share = texts.filter((t) => t.includes(word)).length / texts.length
      return `本文「${word}」(${(share * 100).toFixed(1)}%)`
    }
    const trigram =
      'SELECT message_id AS id FROM message_text WHERE message_text MATCH ?'
    const chars =
      'SELECT message_id AS id FROM message_chars WHERE message_chars MATCH ?'
    const codes =
      'SELECT message_id AS id FROM message_codes WHERE message_codes MATCH ?'
    const like = `SELECT v.message_id AS id FROM message_versions AS v WHERE v.text LIKE '%' || ? || '%'`
    const result: Case[] = []
    for (const word of [
      'ている',
      'ました',
      'ということ',
      'かもしれない',
      '書いている',
      '資料を確認',
      rareWord,
    ]) {
      result.push(
        inSet(`${label(word)} trigram`, trigram, [`"${word}"`]),
        inSet(`${label(word)} 1 文字ずつ`, chars, [
          `"${Array.from(word).join(' ')}"`,
        ]),
        inSet(`${label(word)} 符号位置の語`, codes, [`"${toCodeTokens(word)}"`])
      )
    }
    for (const word of ['て', 'てい', '設計']) {
      result.push(
        inSet(`${label(word)} LIKE`, like, [word]),
        exists(
          `${label(word)} LIKE`,
          `EXISTS (SELECT 1 FROM message_versions AS v WHERE v.message_id = sr.id AND v.text LIKE '%' || ? || '%')`,
          [word]
        ),
        inSet(`${label(word)} 1 文字ずつ`, chars, [
          `"${Array.from(word).join(' ')}"`,
        ])
      )
    }
    return result
  }

  const list: Case[] = [
    executor('最新 50 件', and()),
    executor('5,000 件目より前の 50 件', and(), deepPage),
    executor('type だけ', typeLeaf('messages')),
    executor('type だけ、5,000 件目より前', typeLeaf('messages'), deepPage),
    executor('この件から新しい側の 501 件', and(), rangePage),
    executor('この件より新しい 100 件', and(), newerPage),
    executor('type だけ、この件から 501 件', typeLeaf('messages'), rangePage),
    executor('type だけ、より新しい 100 件', typeLeaf('messages'), newerPage),
    executor('多いタグ、この件から 501 件', tagLeaf(popularTag), rangePage),
    executor('多いタグ、より新しい 100 件', tagLeaf(popularTag), newerPage),
    executor('少ないタグ、この件から 501 件', tagLeaf(rareTag), rangePage),
    executor('type と ID で 1 件', recordLeaf('messages', message.id)),
    executor('多いタグ', tagLeaf(popularTag)),
    executor('少ないタグ', tagLeaf(rareTag)),
    executor(
      '多いタグ and type',
      and(tagLeaf(popularTag), typeLeaf('messages'))
    ),
    executor(
      '少ないタグ and type',
      and(tagLeaf(rareTag), typeLeaf('messages'))
    ),
    executor(
      '多いタグ or 少ないタグ',
      or(tagLeaf(popularTag), tagLeaf(rareTag))
    ),
    executor('type or 少ないタグ', or(typeLeaf('messages'), tagLeaf(rareTag))),
    executor(
      'type (少ない方) or 多いタグ',
      or(typeLeaf('rssArticles'), tagLeaf(popularTag))
    ),
    executor(
      '多いタグ and 2 番目のタグ',
      and(tagLeaf(popularTag), tagLeaf(secondTag))
    ),
    // 実行器の語 (本文の索引の contains)。3 文字以上は全文索引、それ未満は LIKE。
    // 短い語は実行器が 2,000 行ずつに区切って集めるが、ここでは区切らない 1 つの文の時間 (区切りの合計とほぼ同じ) を測る
    executor('語: よく出る語 (3 文字)', wordLeaf('買い物')),
    executor('語: まれな語', wordLeaf(rareWord)),
    executor('語: 英語の一部 (3 文字)', wordLeaf('SQL')),
    executor('語: 2 文字の語', wordLeaf('設計')),
    executor('語: 1 文字の語', wordLeaf('銀')),
    executor('語: 2 文字の語、5,000 件目より前', wordLeaf('設計'), deepPage),
    executor(
      '語: よく出る語 and 多いタグ',
      and(wordLeaf('買い物'), tagLeaf(popularTag))
    ),
    executor(
      '語: よく出る語 and type',
      and(wordLeaf('買い物'), typeLeaf('messages'))
    ),
    executor(
      '語: 3 文字の語 3 つ',
      and(wordLeaf('買い物'), wordLeaf('テスト'), wordLeaf('timeline'))
    ),
    executor(
      '語: 2 文字の語 3 つ',
      and(wordLeaf('設計'), wordLeaf('実装'), wordLeaf('会議'))
    ),
    executor('語彙: 2 文字の語', wordLeaf('設計'), undefined, true),
    executor('語彙: 1 文字の語', wordLeaf('銀'), undefined, true),
    executor(
      '語彙: 2 文字の語 3 つ',
      and(wordLeaf('設計'), wordLeaf('実装'), wordLeaf('会議')),
      undefined,
      true
    ),
    executor('除外: 語', { not: wordLeaf('買い物') }),
    executor('除外: 多いタグ', { not: tagLeaf(popularTag) }),
    executor(
      '除外: type and 少ないタグ',
      and(typeLeaf('messages'), { not: tagLeaf(rareTag) })
    ),
    cte('よく出る語', text, ['買い物']),
    exists(
      'よく出る語',
      `EXISTS (SELECT 1 FROM message_versions AS v WHERE v.message_id = sr.id AND v.text LIKE '%' || ? || '%')`,
      ['買い物']
    ),
    cte('まれな語', text, [rareWord]),
    exists(
      'まれな語',
      `EXISTS (SELECT 1 FROM message_versions AS v WHERE v.message_id = sr.id AND v.text LIKE '%' || ? || '%')`,
      [rareWord]
    ),
  ]
  const tag =
    'SELECT record_id AS id FROM tag_records WHERE tag_id = ? AND attached = 1'
  if (fts) {
    const match =
      'SELECT message_id AS id FROM message_text WHERE message_text MATCH ?'
    list.push(
      cte('よく出る語 (FTS5 trigram)', match, ['"買い物"']),
      inSet('よく出る語 (FTS5 trigram)', match, ['"買い物"']),
      cte('まれな語 (FTS5 trigram)', match, [`"${rareWord}"`]),
      inSet('まれな語 (FTS5 trigram)', match, [`"${rareWord}"`]),
      inSet(
        '#多いタグ and よく出る語 (FTS5 trigram)',
        `${tag} INTERSECT ${match}`,
        [popularTag, '"買い物"']
      ),
      // trigram は 3 文字に満たない語を MATCH で引けない。2 文字の語は LIKE に頼るが、FTS 表の LIKE は索引を使える
      cte(
        '2 文字の語 (FTS5 表に LIKE)',
        "SELECT message_id AS id FROM message_text WHERE text LIKE '%' || ? || '%'",
        ['設計']
      ),
      cte('2 文字の語 (FTS5 MATCH、0 件になる)', match, ['"設計"'])
    )
    // 1 文字ずつに区切った FTS5 (unicode61)。語は文字の並びの phrase で引くので、1 文字の語も引ける
    const unigram =
      'SELECT message_id AS id FROM message_chars WHERE message_chars MATCH ?'
    const phrase = (word: string) => `"${Array.from(word).join(' ')}"`
    const codes =
      'SELECT message_id AS id FROM message_codes WHERE message_codes MATCH ?'
    const codePhrase = (word: string) => `"${toCodeTokens(word)}"`
    const paddedShort = `SELECT message_id AS id FROM message_padded WHERE message_padded MATCH (
      SELECT group_concat('"' || replace(term, '"', '""') || '"', ' OR ') FROM message_padded_vocab WHERE term >= ? AND term < ?)`
    list.push(
      cte('1 文字の語・多い (1 文字ずつの FTS5)', unigram, [phrase('銀')]),
      inSet('1 文字の語・多い (1 文字ずつの FTS5)', unigram, [phrase('銀')]),
      cte('1 文字の語・まれ (1 文字ずつの FTS5)', unigram, [phrase('ほ')]),
      cte('2 文字の語 (1 文字ずつの FTS5)', unigram, [phrase('設計')]),
      inSet('2 文字の語 (1 文字ずつの FTS5)', unigram, [phrase('設計')]),
      cte('よく出る語 (1 文字ずつの FTS5)', unigram, [phrase('買い物')]),
      cte('まれな語 (1 文字ずつの FTS5)', unigram, [phrase(rareWord)]),
      cte('英語の一部 (1 文字ずつの FTS5)', unigram, [phrase('sql')]),
      // 空白またぎ: 「設計 実装」の「計実」。1 文字ずつの FTS5 は区切りの空白も区切りとして読むので一致してしまう
      cte('空白またぎの「計実」 (1 文字ずつの FTS5)', unigram, [
        phrase('計実'),
      ]),
      // 1 文字ずつを符号位置の語 (u + 36 進) にした FTS5。空白・記号も 1 つの語になるので、空白をまたいで一致しない
      cte('空白またぎの「計実」 (符号位置の語)', codes, [codePhrase('計実')]),
      cte('1 文字の語・多い (符号位置の語)', codes, [codePhrase('銀')]),
      cte('2 文字の語 (符号位置の語)', codes, [codePhrase('設計')]),
      cte('まれな語 (符号位置の語)', codes, [codePhrase(rareWord)]),
      cte('英語の一部 (符号位置の語)', codes, [codePhrase('SQL')]),
      // trigram の本文の末尾に 2 文字足し、短い語は「その語で始まる trigram」の OR に広げる
      cte('1 文字の語・多い (trigram の OR に広げる)', paddedShort, [
        '銀',
        '銀\uffff',
      ]),
      cte('1 文字の語・まれ (trigram の OR に広げる)', paddedShort, [
        'ほ',
        'ほ\uffff',
      ]),
      cte('2 文字の語 (trigram の OR に広げる)', paddedShort, [
        '設計',
        '設計\uffff',
      ]),
      cte('1 文字の語・多い (LIKE)', text, ['銀']),
      exists(
        '1 文字の語・多い (LIKE)',
        `EXISTS (SELECT 1 FROM message_versions AS v WHERE v.message_id = sr.id AND v.text LIKE '%' || ? || '%')`,
        ['銀']
      )
    )
    if (textMode === 'kana') list.push(...kanaCases(data))
  }
  return list
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

function measure(engine: Engine, c: Case): { ms: number; rows: number } {
  let rows = 0
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    rows = engine.all(c.sql, c.params).length
    times.push(performance.now() - t)
  }
  return { ms: median(times), rows }
}

function plan(engine: Engine, c: Case): string {
  return engine
    .all(`EXPLAIN QUERY PLAN ${c.sql}`, c.params)
    .map((row) => String(row['detail']))
    .join(' / ')
}

/**
 * 1 文字ずつを、符号位置を 36 進で書いた語 (`u` + 36 進) に変える。空白や記号も語になり、区切りは変換で足す空白だけになる。
 * 大文字・小文字・全角と半角・ひらがなとカタカナは、先に本文と同じ規則 (`normalizeText`) でそろえる
 */
function toCodeTokens(text: string): string {
  return Array.from(normalizeText(text))
    .map((c) => `u${c.codePointAt(0)!.toString(36)}`)
    .join(' ')
}

/** FTS5 の索引の大きさ (shadow table の data の合計) */
function ftsBytes(engine: Engine, table: string): string {
  const bytes = engine.all(
    `SELECT SUM(length(block)) AS bytes FROM ${table}_data`
  )[0]?.['bytes']
  return `${(Number(bytes) / 1e6).toFixed(1)} MB`
}

const data = createData(recordCount, Number(args.seed))
console.log(
  `records ${data.records.length} (messages ${data.texts.size}), tags ${data.tagIds.length}, attachments ${data.attachments.length}, runs ${runs} (中央値)`
)
for (const engineName of engines) {
  const engine =
    engineName === 'node-sqlite' ? openNodeSqlite() : await openSqliteWasm()
  const loadStart = performance.now()
  load(engine, data)
  const version = engine.all('SELECT sqlite_version() AS version')[0]?.[
    'version'
  ]
  console.log(
    `\n## ${engine.name} (SQLite ${version}、読み込み ${Math.round(performance.now() - loadStart)} ms)`
  )
  const textBytes = engine.all(
    'SELECT SUM(length(CAST(text AS BLOB))) AS bytes FROM message_versions'
  )[0]?.['bytes']
  console.log(`本文: ${(Number(textBytes) / 1e6).toFixed(1)} MB`)
  let fts = false
  const ftsStart = performance.now()
  try {
    engine.exec(
      "CREATE VIRTUAL TABLE message_text USING fts5(message_id UNINDEXED, text, tokenize = 'trigram')"
    )
    engine.exec(
      'INSERT INTO message_text (message_id, text) SELECT message_id, text FROM message_versions'
    )
    console.log(
      `FTS5 trigram: 作成 ${Math.round(performance.now() - ftsStart)} ms、索引 ${ftsBytes(engine, 'message_text')}`
    )
    const charsStart = performance.now()
    engine.exec(
      "CREATE VIRTUAL TABLE message_chars USING fts5(message_id UNINDEXED, text, tokenize = 'unicode61')"
    )
    engine.insertMany(
      'INSERT INTO message_chars (message_id, text) VALUES (?, ?)',
      [...data.texts].map(([id, body]) => [id, Array.from(body).join(' ')])
    )
    console.log(
      `FTS5 1 文字ずつ: 作成 ${Math.round(performance.now() - charsStart)} ms、索引 ${ftsBytes(engine, 'message_chars')}`
    )
    const codesStart = performance.now()
    engine.exec(
      "CREATE VIRTUAL TABLE message_codes USING fts5(message_id UNINDEXED, text, tokenize = 'ascii')"
    )
    engine.insertMany(
      'INSERT INTO message_codes (message_id, text) VALUES (?, ?)',
      [...data.texts].map(([id, body]) => [id, toCodeTokens(body)])
    )
    console.log(
      `FTS5 符号位置の語: 作成 ${Math.round(performance.now() - codesStart)} ms、索引 ${ftsBytes(engine, 'message_codes')}`
    )
    const paddedStart = performance.now()
    engine.exec(
      "CREATE VIRTUAL TABLE message_padded USING fts5(message_id UNINDEXED, text, tokenize = 'trigram')"
    )
    engine.exec(
      'CREATE VIRTUAL TABLE message_padded_vocab USING fts5vocab(message_padded, row)'
    )
    engine.insertMany(
      'INSERT INTO message_padded (message_id, text) VALUES (?, ?)',
      [...data.texts].map(([id, body]) => [id, `${body}\ue000\ue000`])
    )
    const [vocab] = engine.all(
      'SELECT count(*) AS terms FROM message_padded_vocab'
    )
    console.log(
      `FTS5 trigram (末尾に 2 文字): 作成 ${Math.round(performance.now() - paddedStart)} ms、索引 ${ftsBytes(engine, 'message_padded')}、trigram ${String(vocab?.['terms'])} 種`
    )
    fts = true
  } catch (e) {
    console.log(`FTS5: 使えない (${String(e).split('\n')[0]})`)
  }
  // 本番は ANALYZE をしない。統計があると計画が変わるので、比べたいときだけ付ける
  if (args.analyze) engine.exec('ANALYZE')
  console.log('')
  for (const c of cases(data, fts)) {
    const name = `${engine.name} ${c.name}`
    if (
      skips.some((skip) => name.includes(skip)) ||
      (onlys.length > 0 && !onlys.some((only) => name.includes(only)))
    ) {
      continue
    }
    const { ms, rows } = measure(engine, c)
    console.log(
      `${ms.toFixed(1).padStart(8)} ms  ${String(rows).padStart(3)} 件  ${c.name}`
    )
    if (args.plans) console.log(`             ${plan(engine, c)}`)
  }
  engine.close()
}
