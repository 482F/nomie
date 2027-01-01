import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  createTableDef,
  dropTable,
  fullTextIndexName,
  fullTextVocabularyName,
  type SqlConnection,
} from '@my/util/sql-store/interface.ts'
import { openSqliteWasmInThisThread } from '@my/util/sql-store/sqlite-wasm.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { records as textRecords } from '@nomie/client-core/plugin/builtin/text/table.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type {
  Queries,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import {
  buildSearchSql,
  chooseVocabularyLeaves,
  resolveSearchTree,
  searchSqlText,
  type SearchLeaf,
  type SearchTree,
} from '@nomie/client-core/search.ts'
import { setupPlugins } from '../helper/client-core.ts'
import { deleteFormatRecord, rewriteFormatRecord } from '../helper/db-format.ts'
import { openStatementGatedConnection } from '../helper/sql-store.ts'

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

/** 本文の索引の `contains` の葉 */
function containsLeaf(word: string): SearchLeaf {
  return { kind: 'index', name: 'text', query: 'contains', args: [word] }
}

type Engine = 'node-sqlite' | 'sqlite-wasm'
const engines: Engine[] = ['node-sqlite', 'sqlite-wasm']

/** エンジンの、メモリ上の新しい DB の接続。node:sqlite は helper の既定 (undefined) */
async function connectionOf(
  engine: Engine
): Promise<SqlConnection | undefined> {
  return engine === 'sqlite-wasm'
    ? await openSqliteWasmInThisThread({ type: 'memory' })
    : undefined
}

/** message と tag を読み込んだ、bob がログインしている端末。`find` は語の検索に一致した message の本文 (古い順) */
async function setupMessages(engine: Engine) {
  const setup = await setupPlugins(
    { message: messagePluginDef, tag: tagPluginDef },
    { user: 'bob', connection: await connectionOf(engine) }
  )
  disposes.push(() => setup.sqlStore.close())
  const { message } = setup.pluginRuntime.expose(setup.plugins)
  /** 投稿して、その message の ID を返す (timeline の最も新しい件) */
  async function post(text: string) {
    await message.operator.post(text, [])
    const [view] = await message.core.getTimeline({ limit: 1 })
    return view!.id
  }
  async function find(tree: SearchTree | string): Promise<string[]> {
    const { records, unresolved } = await setup.pluginRuntime.search(
      typeof tree === 'string' ? containsLeaf(tree) : tree,
      { limit: 1000 }
    )
    expect(unresolved).toStrictEqual([])
    const views = await message.core.getMessages(
      records
        .filter(({ source }) => source === 'message')
        .map(({ id }) => messages.columns.id.as(id))
    )
    return views.map(({ text }) => text).toReversed()
  }
  return { ...setup, message, post, find }
}

describe.each(engines)('spec: 本文の索引 (%s)', (engine) => {
  test('部分一致 (3 文字以上は全文索引、それ未満は LIKE で、語の長さで一致は変わらない)', async () => {
    const { post, find } = await setupMessages(engine)
    await post('会議の資料を確認した')
    await post('設計 実装')
    expect(await find('資料を')).toStrictEqual(['会議の資料を確認した'])
    expect(await find('計 実')).toStrictEqual(['設計 実装'])
    expect(await find('計実')).toStrictEqual([])
    expect(await find('資')).toStrictEqual(['会議の資料を確認した'])
    expect(await find('資料')).toStrictEqual(['会議の資料を確認した'])
  })

  test('全角と半角、大文字と小文字をそろえる', async () => {
    const { post, find } = await setupMessages(engine)
    await post('ＡＢＣのｶﾞｲﾄﾞ')
    expect(await find('abc')).toStrictEqual(['ＡＢＣのｶﾞｲﾄﾞ'])
    expect(await find('ガイド')).toStrictEqual(['ＡＢＣのｶﾞｲﾄﾞ'])
    expect(await find('Ａb')).toStrictEqual(['ＡＢＣのｶﾞｲﾄﾞ'])
  })

  test('語末の ς は σ にそろえる', async () => {
    const { post, find } = await setupMessages(engine)
    await post('ΟΔΟΣ')
    expect(await find('δοσ')).toStrictEqual(['ΟΔΟΣ'])
    expect(await find('οδος')).toStrictEqual(['ΟΔΟΣ'])
  })

  test('ひらがなとカタカナをそろえる (3 文字以上の語と、それ未満の語)', async () => {
    const { post, find } = await setupMessages(engine)
    await post('ラーメンを食べた')
    await post('すしやさん')
    await post('ﾊﾞｲｵﾘﾝとゔぃおら')
    expect(await find('らーめん')).toStrictEqual(['ラーメンを食べた'])
    expect(await find('らー')).toStrictEqual(['ラーメンを食べた'])
    expect(await find('ヲ食べ')).toStrictEqual(['ラーメンを食べた'])
    expect(await find('スシヤ')).toStrictEqual(['すしやさん'])
    expect(await find('シ')).toStrictEqual(['すしやさん'])
    expect(await find('ばいおりん')).toStrictEqual(['ﾊﾞｲｵﾘﾝとゔぃおら'])
    expect(await find('ヴィオラ')).toStrictEqual(['ﾊﾞｲｵﾘﾝとゔぃおら'])
    expect(await find('ヴィ')).toStrictEqual(['ﾊﾞｲｵﾘﾝとゔぃおら'])
  })

  test('カタカナにだけある 1 文字の ヷ は、わ と結合文字の濁点にも、半角の ﾜﾞ にも一致する', async () => {
    const { post, find } = await setupMessages(engine)
    await post('ヷイン')
    await post('わ\u3099いん')
    await post('ﾜﾞｲﾝ')
    expect(await find('ヷイ')).toStrictEqual(['ヷイン', 'わ\u3099いん', 'ﾜﾞｲﾝ'])
    expect(await find('わ\u3099いん')).toStrictEqual([
      'ヷイン',
      'わ\u3099いん',
      'ﾜﾞｲﾝ',
    ])
    expect(await find('わい')).toStrictEqual([])
    // 1 つの本文の中の 2 つ目も 1 文字にまとめる
    await post('ゐ\u3099とゑ\u3099')
    expect(await find('ヸとヹ')).toStrictEqual(['ゐ\u3099とゑ\u3099'])
  })

  test('語の前後の空白は除き、空白だけの語はどれにも一致しない', async () => {
    const { post, find } = await setupMessages(engine)
    await post('定例会議')
    expect(await find('会議 ')).toStrictEqual(['定例会議'])
    expect(await find(' ')).toStrictEqual([])
  })

  test('空白の連なり (改行・全角の空白を含む) は 1 つの空白にそろえ、改行をまたいで一致する', async () => {
    const { post, find } = await setupMessages(engine)
    await post('定例会議\n\n議事録')
    await post('定例　\t会議')
    await post('週次  報告  資料')
    expect(await find('会議 議事')).toStrictEqual(['定例会議\n\n議事録'])
    expect(await find('例 会')).toStrictEqual(['定例　\t会議'])
    expect(await find('報告 資')).toStrictEqual(['週次  報告  資料'])
    expect(
      await find({
        connection: 'and',
        children: [containsLeaf('会議'), containsLeaf('議事')],
      })
    ).toStrictEqual(['定例会議\n\n議事録'])
  })

  test('LIKE と MATCH の記号も、その文字として一致する', async () => {
    const { post, find } = await setupMessages(engine)
    await post('100%_done')
    await post('say "hi"')
    await post('a\\b')
    expect(await find('%_d')).toStrictEqual(['100%_done'])
    expect(await find('"hi"')).toStrictEqual(['say "hi"'])
    expect(await find('\\')).toStrictEqual(['a\\b'])
    expect(await find('%')).toStrictEqual(['100%_done'])
    expect(await find('_')).toStrictEqual(['100%_done'])
  })

  test('message の投稿と編集: 編集した本文の語に一致し、前の本文の語に一致しない', async () => {
    const { message, post, find } = await setupMessages(engine)
    const id = await post('会議の資料')
    const view = (await message.core.getMessage(id))!
    await message.operator.edit(id, view.heads, '議事録')
    expect(await find('議事録')).toStrictEqual(['議事録'])
    expect(await find('資料')).toStrictEqual([])
  })

  test('message の削除: 消した message の本文の語に一致しない', async () => {
    const { message, post, find } = await setupMessages(engine)
    const id = await post('会議の資料')
    await post('別の資料')
    await message.operator.delete(id)
    expect(await find('資料')).toStrictEqual(['別の資料'])
  })

  test('message の競合: 表示する版の本文の語にだけ一致する', async () => {
    const { message, post, find, pluginRuntime } = await setupMessages(engine)
    const id = await post('元の案')
    const base = (await message.core.getMessage(id))!.versionId
    const edit = (text: string, lamport: number): StampedOperation => ({
      id: uuidv7(),
      actor: crypto.randomUUID(),
      seq: 1,
      version: 1,
      user: 'bob',
      plugin: 'message',
      type: 'edit',
      body: { messageId: id, bases: [base], text },
      lamport,
    })
    await pluginRuntime.applyReceived([edit('案B', 11), edit('案A', 10)])
    const view = (await message.core.getMessage(id))!
    expect(view.conflicted).toBe(true)
    expect(await find(view.text)).toStrictEqual([view.text])
    expect(view.text).toBe('案B')
    expect(await find('案A')).toStrictEqual([])
  })
})

describe('spec: 本文の索引の作り直し', () => {
  test('本文の索引を宣言していない message の形式で作ったワークスペースを開き直すと、投稿した message の本文の語で引ける', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nomie-text-search-'))
    disposes.push(() => rm(dir, { recursive: true, force: true }))
    const fileName = join(dir, 'workspace.sqlite')
    const actorId = crypto.randomUUID()
    const defs = { message: messagePluginDef, tag: tagPluginDef }
    const first = await setupPlugins(defs, {
      fileName,
      actorId,
      user: 'bob',
    })
    await first.pluginRuntime
      .expose(first.plugins)
      .message.operator.post('定例会議の議事録', [])
    // 本文の索引の無い形式の DB にする: 提供者の表と記録を消し、message の記録の索引から text を外す
    await dropTable(first.sqlStore, 'text_records')
    await deleteFormatRecord(first.sqlStore, { kind: 'index', name: 'text' })
    await rewriteFormatRecord(
      first.sqlStore,
      { kind: 'plugin', name: 'message' },
      (format) => ({ ...format, indexes: ['searchable'] })
    )
    await first.sqlStore.close()

    const reopened = await setupPlugins(defs, {
      fileName,
      actorId,
      mode: 'open',
    })
    disposes.push(() => reopened.sqlStore.close())
    await reopened.pluginRuntime.retryUnapplied()
    const { records } = await reopened.pluginRuntime.search(
      containsLeaf('議事録'),
      { limit: 10 }
    )
    expect(records.map(({ source, type }) => ({ source, type }))).toEqual([
      { source: 'message', type: 'messages' },
    ])
  })
})

// ---- 実行器の contains (全文索引のある列とない列) ----

const noteTable = {
  notes: createTableDef('searchNotes', ({ string, integer }) => ({
    id: { type: string(), notNull: true },
    /** 全文索引のある列 */
    indexed: { type: string(), notNull: true },
    /** 全文索引のない列 (indexed と同じ本文) */
    plain: { type: string(), notNull: true },
    count: { type: integer(), notNull: true },
  })),
}
noteTable.notes.setFullTextIndex(noteTable.notes.columns.indexed, {
  tokenize: 'trigram',
})
const notes = noteTable.notes.columns

/** 実行器の contains を試すプラグイン。`addMany` は 1 つの operation で多くの行を足す (区切りを試す) */
const notePluginDef = definePlugin()
  .name('note')
  .indexes({ searchable: searchableIndexDef })
  .table(noteTable)
  .repository({
    write: ({ store }) => ({
      async saveNotes(rows: { id: string; text: string }[]) {
        await store.table(noteTable.notes).saveAll(
          rows.map(({ id, text }) => ({
            id: notes.id.as(id),
            indexed: text,
            plain: text,
            count: 0,
          }))
        )
      },
    }),
  })
  .schema(({ string, integer }) => ({
    addMany: {
      version: 1,
      body: { prefix: string(), text: string(), count: integer() },
    },
  }))
  .consumer(({ repo, derived }) => ({
    async addMany(_meta, { prefix, text, count }) {
      const rows = Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i}`,
        text,
      }))
      await repo.saveNotes(rows)
      for (const { id } of rows) {
        await derived.searchable.put(noteTable.notes, id)
      }
    },
  }))
  .operation(() => ({
    addMany: (prefix: string, text: string, count: number) => [
      { prefix, text, count },
    ],
  }))
  .query(() => ({
    contains: (column: 'indexed' | 'plain', value: string): Queries => [
      {
        idColumn: notes.id,
        condition: { column: notes[column], operator: 'contains', value },
      },
    ],
    countContains: (): Queries => [
      {
        idColumn: notes.id,
        condition: { column: notes.count, operator: 'contains', value: '1' },
      },
    ],
    /** connection の中の contains (遅い要素の判定と列の検査が、入れ子をたどることを試す) */
    nestedContains: (column: 'plain' | 'count', value: string): Queries => [
      {
        idColumn: notes.id,
        condition: {
          connection: 'and',
          conditions: [{ column: notes[column], operator: 'contains', value }],
        },
      },
    ],
    /** 2 つの contains の or (1 つの条件の中に、全文索引で引く値と区切る値がある形を試す) */
    orContains: (a: string, b: string): Queries => [
      {
        idColumn: notes.id,
        condition: {
          connection: 'or',
          conditions: [
            { column: notes.indexed, operator: 'contains', value: a },
            { column: notes.indexed, operator: 'contains', value: b },
          ],
        },
      },
    ],
    /** 全文索引のある列の値が等しい行 (contains でない条件は、語彙の表の候補にならない) */
    equals: (value: string): Queries => [
      {
        idColumn: notes.id,
        condition: { column: notes.indexed, operator: 'equal', value },
      },
    ],
    /** 文字列でない値の contains */
    numberContains: (): Queries => [
      {
        idColumn: notes.id,
        condition: {
          column: notes.plain,
          operator: 'contains',
          value: 1 as unknown as string,
        },
      },
    ],
  }))
  .define()

function noteLeaf(query: string, ...args: string[]): SearchLeaf {
  return { kind: 'plugin', name: 'note', query, args }
}

async function setupNotes(connection?: SqlConnection) {
  const setup = await setupPlugins({ note: notePluginDef }, { connection })
  disposes.push(() => setup.sqlStore.close())
  const { note } = setup.pluginRuntime.expose(setup.plugins)
  const ids = async (tree: SearchTree, signal?: AbortSignal) =>
    (await setup.pluginRuntime.search(tree, { limit: 100_000 }, signal)).records
      .map(({ id }) => id)
      .sort()
  return { ...setup, note, ids }
}

describe('spec: 部分一致の条件', () => {
  test('全文索引のある列とない列で、3 文字の値と 2 文字の値の結果は同じ行', async () => {
    const { note, ids } = await setupNotes()
    await note.operator.addMany('a', '会議の資料を確認した', 2)
    await note.operator.addMany('b', '設計 実装', 1)
    await note.operator.addMany('c', '100%_done', 1)
    for (const value of ['資料を', '資料', '計 実', '%_d']) {
      const indexed = await ids(noteLeaf('contains', 'indexed', value))
      expect(indexed.length).toBeGreaterThan(0)
      expect(await ids(noteLeaf('contains', 'plain', value))).toStrictEqual(
        indexed
      )
    }
  })

  test('文字列でない列の contains は、葉の名前を含むエラーで失敗する (connection の中でも)', async () => {
    const { pluginRuntime } = await setupNotes()
    await expect(
      pluginRuntime.search(noteLeaf('countContains'), { limit: 10 })
    ).rejects.toThrow('plugin note query countContains')
    await expect(
      pluginRuntime.search(noteLeaf('nestedContains', 'count', '1'), {
        limit: 10,
      })
    ).rejects.toThrow('plugin note query nestedContains')
  })

  test('文字列でない値の contains は、葉の名前を含むエラーで失敗する', async () => {
    const { pluginRuntime, note } = await setupNotes()
    await note.operator.addMany('a', '1', 1)
    const searching = pluginRuntime.search(noteLeaf('numberContains'), {
      limit: 10,
    })
    await expect(searching).rejects.toThrow('plugin note query numberContains')
    await expect(searching).rejects.toSatisfy(
      (e: Error) =>
        e.cause instanceof Error &&
        e.cause.message.includes('the value of contains for column plain')
    )
  })

  test('全文索引のある列の 3 文字以上の値は、全文索引の仮想表を引く', async () => {
    const { sqlStore, pluginManager } = await setupNotes()
    const lookup = ({ name }: SearchLeaf) => ({
      query: pluginManager.getPluginByName(name)!.query,
      readable: pluginManager.getQueryReadableTables('plugin', name)!,
    })
    const plan = async (value: string) => {
      const { tree } = await resolveSearchTree(
        noteLeaf('contains', 'indexed', value),
        lookup
      )
      const vocabulary = await chooseVocabularyLeaves(
        tree,
        async ({ strings, values }) => {
          const [row] = await sqlStore
            .sql(strings, ...values)
            .fetch<{ count: number }>()
          return row!.count
        }
      )
      const { strings, values } = buildSearchSql(
        tree,
        { limit: 10 },
        new Map(),
        vocabulary
      )
      const rows = await sqlStore
        .sql(
          ['EXPLAIN QUERY PLAN ' + strings[0], ...strings.slice(1)],
          ...values
        )
        .fetch<{ detail: string }>()
      return {
        text: searchSqlText({ strings, values }),
        detail: rows.map(({ detail }) => detail).join('\n'),
      }
    }
    const fts = fullTextIndexName(notes.indexed)
    const vocabulary = fullTextVocabularyName(notes.indexed)
    const long = await plan('会議の')
    expect(long.text).toContain(`"${fts}" MATCH`)
    expect(long.detail).toContain(fts)
    for (const value of ['会議', '会']) {
      const short = await plan(value)
      expect(short.text).toContain(`"${vocabulary}" WHERE term >=`)
      expect(short.text).not.toContain('LIKE')
      expect(short.detail).toContain(vocabulary)
    }
  })

  test('短い値は、本文の末尾と 3 文字に満たない本文でも、語彙の表で引き、区切らない', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('a', '了解', 1)
    await note.operator.addMany('b', 'a', 1)
    await note.operator.addMany('c', '会議の資料', 1)
    const cases = [
      ['了解', ['a-0']],
      ['解', ['a-0']],
      ['a', ['b-0']],
      ['料', ['c-0']],
      ['資料', ['c-0']],
      ['議資', []],
    ] as const
    for (const [value, expected] of cases) {
      expect(await ids(noteLeaf('contains', 'indexed', value))).toStrictEqual(
        expected
      )
      expect(await ids(noteLeaf('contains', 'plain', value))).toStrictEqual(
        expected
      )
    }
    // plain (全文索引の無い列) だけを区切る。indexed は区切らない
    const collectsBefore = gate.collects()
    for (const [value] of cases) {
      await ids(noteLeaf('contains', 'indexed', value))
    }
    expect(gate.collects()).toBe(collectsBefore)
  })

  test('空の値は、全文索引のある列でもない列でも、すべての行 (空の本文を含む) に一致する', async () => {
    const { note, ids } = await setupNotes()
    await note.operator.addMany('a', '', 1)
    await note.operator.addMany('b', 'x', 1)
    expect(await ids(noteLeaf('contains', 'indexed', ''))).toStrictEqual([
      'a-0',
      'b-0',
    ])
    expect(await ids(noteLeaf('contains', 'plain', ''))).toStrictEqual([
      'a-0',
      'b-0',
    ])
  })

  test('1 つの条件の中に区切る値があれば、その要素を区切って集める', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('a', 'abcd', 1)
    await note.operator.addMany('b', 'x\ufffdy', 1)
    expect(await ids(noteLeaf('orContains', 'abc', 'x\ufffd'))).toStrictEqual([
      'a-0',
      'b-0',
    ])
    expect(gate.collects()).toBe(1)
  })

  test('足す文字や FTS5 が読み替える文字を含む値は、全文索引で引かずに区切る', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('a', 'x\ufffdy', 1)
    await note.operator.addMany('b', 'x', 1)
    for (const value of ['x\ufffd', '\ufffdy', 'x\ufffdy', '\ufdd0']) {
      const before = gate.collects()
      expect(await ids(noteLeaf('contains', 'indexed', value))).toStrictEqual(
        await ids(noteLeaf('contains', 'plain', value))
      )
      expect(gate.collects()).toBeGreaterThan(before)
    }
  })
})

// ---- 遅い要素を区切って集める (design の Decision 7) ----

/** 区切って集める文 (遅い要素の 1 区切り) か */
const isCollectStatement = (sql: string) =>
  sql.startsWith('INSERT OR IGNORE INTO temp.')

/**
 * 区切って集める文を数え、`stopAt` 回目の文の手前で止める接続。`reached` で止まったことを、`release` で放す
 */
function gatedCollect(stopAt: number) {
  let collects = 0
  const reached = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  const connection = openStatementGatedConnection(':memory:', async (sql) => {
    if (!isCollectStatement(sql)) {
      return
    }
    collects++
    if (collects === stopAt) {
      reached.resolve()
      await released.promise
    }
  })
  return {
    connection,
    reached: reached.promise,
    release: () => released.resolve(),
    collects: () => collects,
  }
}

describe('遅い要素を区切って集める', () => {
  // 1 区切りは 2000 行なので、5000 行は 3 区切り
  const rows = 5000

  test('遅い検索の区切りの間に投稿の operator が終わり、区切りの間の変化を含めて集め直す', async () => {
    const gate = gatedCollect(1)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('old', '短い語 ab を含む', rows)

    const order: string[] = []
    const searching = ids(noteLeaf('contains', 'plain', 'ab')).then((found) => {
      order.push('search')
      return found
    })
    await gate.reached
    const posting = note.operator.addMany('new', 'ab', 1).then(() => {
      order.push('post')
    })
    gate.release()
    await posting
    const found = await searching

    expect(order).toStrictEqual(['post', 'search'])
    expect(found).toHaveLength(rows + 1)
    expect(found).toContain('new-0')
    // 最初の試みの 1 区切りの後、集め直しで 3 区切り
    expect(gate.collects()).toBe(1 + 3)
  })

  test('打ち切った検索は、集めるのをやめて reject し、集めた temp の表を残さない', async () => {
    const gate = gatedCollect(1)
    const { note, ids, sqlStore } = await setupNotes(gate.connection)
    await note.operator.addMany('old', 'ab', rows)

    const abort = new AbortController()
    const searching = ids(noteLeaf('contains', 'plain', 'ab'), abort.signal)
    await gate.reached
    abort.abort()
    gate.release()

    await expect(searching).rejects.toThrow(
      expect.objectContaining({ name: 'AbortError' })
    )
    expect(gate.collects()).toBe(1)
    expect(
      await sqlStore.sql`SELECT name FROM temp.sqlite_schema`.fetch()
    ).toStrictEqual([])
  })

  test('connection の中の遅い contains も区切って集め、最後の文は集めた temp の表を引く', async () => {
    const statements: string[] = []
    const connection = openStatementGatedConnection(':memory:', async (sql) => {
      statements.push(sql)
    })
    const { note, ids } = await setupNotes(connection)
    await note.operator.addMany('old', 'ab', rows)
    statements.length = 0
    expect(await ids(noteLeaf('nestedContains', 'plain', 'ab'))).toHaveLength(
      rows
    )
    expect(statements.filter(isCollectStatement)).toHaveLength(3)
    const last = statements.findLast((sql) =>
      sql.includes('FROM "searchable_records"')
    )
    expect(last).toMatch(/IN \(SELECT "id" FROM temp\./)
    expect(last).not.toContain('LIKE')
  })

  test('区切りの間の変化が続くと 3 回まで集め直し、4 回目は区切らずに集める', async () => {
    let creates = 0
    let disturb: (() => void) | undefined
    const connection = openStatementGatedConnection(':memory:', async (sql) => {
      if (sql.startsWith('CREATE TEMP TABLE')) {
        creates++
      }
      // 区切るたびに、次の区切りの前に入る operator を呼ぶ (待たない。区切りが列を放した後に走る)
      if (isCollectStatement(sql)) {
        disturb?.()
      }
    })
    const { note, ids } = await setupNotes(connection)
    await note.operator.addMany('old', 'ab', rows)
    const added: Promise<void>[] = []
    let count = 0
    disturb = () => {
      added.push(note.operator.addMany(`new${count++}`, 'ab', 1))
    }
    const found = await ids(noteLeaf('contains', 'plain', 'ab'))
    disturb = undefined
    await Promise.all(added)

    expect(creates).toBe(4)
    expect(found.length).toBeGreaterThanOrEqual(rows + 3)
  })

  test('中止済みの信号の検索は、遅い要素が無くても reject する', async () => {
    const { note, ids } = await setupNotes()
    await note.operator.addMany('old', 'abc', 1)
    const abort = new AbortController()
    abort.abort(new Error('aborted before'))
    await expect(
      ids(noteLeaf('contains', 'indexed', 'abc'), abort.signal)
    ).rejects.toThrow('aborted before')
  })

  test('出現の多い短い値は区切って集める', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('many', 'x', 6000)
    expect(await ids(noteLeaf('contains', 'indexed', 'x'))).toHaveLength(6000)
    expect(gate.collects()).toBe(3)
  })

  test('語彙の表から読む出現は 1 回の検索で合わせて 5000 まで (別の値も、同じ値の並びも)', async () => {
    const statements: string[] = []
    const connection = openStatementGatedConnection(':memory:', async (sql) => {
      statements.push(sql)
    })
    const { note, ids } = await setupNotes(connection)
    await note.operator.addMany('x', 'x', 3000)
    await note.operator.addMany('y', 'y', 3000)
    const x = noteLeaf('contains', 'indexed', 'x')
    const y = noteLeaf('contains', 'indexed', 'y')
    const vocabulary = `"${fullTextVocabularyName(notes.indexed)}" WHERE term >=`
    const last = () =>
      statements.findLast((sql) => sql.includes('FROM "searchable_records"'))!

    statements.length = 0
    expect(await ids({ connection: 'or', children: [x, y] })).toHaveLength(6000)
    // x は語彙の表、y は区切って集める (6000 行は 3 区切り)
    expect(statements.filter(isCollectStatement)).toHaveLength(3)
    expect(last().split(vocabulary)).toHaveLength(2)

    // 別の値の出現は、それぞれの値の分だけ数える (3000 と 100 なら、どちらも語彙の表)
    await note.operator.addMany('z', 'z', 100)
    const z = noteLeaf('contains', 'indexed', 'z')
    statements.length = 0
    expect(await ids({ connection: 'or', children: [x, z] })).toHaveLength(3100)
    expect(statements.filter(isCollectStatement)).toHaveLength(0)
    expect(last().split(vocabulary)).toHaveLength(3)

    statements.length = 0
    expect(await ids({ connection: 'and', children: [x, x] })).toHaveLength(
      3000
    )
    // 表は 6100 行なので 4 区切り
    expect(statements.filter(isCollectStatement)).toHaveLength(4)
    expect(last().split(vocabulary)).toHaveLength(2)
  })

  test('contains でない条件は、語彙の表の出現に数えない', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('x', 'x', 3000)
    await note.operator.addMany('y', 'y', 3000)
    expect(
      await ids({
        connection: 'or',
        children: [
          noteLeaf('equals', 'x'),
          noteLeaf('contains', 'indexed', 'y'),
        ],
      })
    ).toHaveLength(6000)
    expect(gate.collects()).toBe(0)
  })

  test('全文索引で引ける語だけの検索は区切らない', async () => {
    const gate = gatedCollect(Infinity)
    const { note, ids } = await setupNotes(gate.connection)
    await note.operator.addMany('old', 'abc', rows)
    expect(await ids(noteLeaf('contains', 'indexed', 'abc'))).toHaveLength(rows)
    expect(gate.collects()).toBe(0)
  })
})

test('同じ条件の値の葉がもう一度現れて上限を超えたら、前の現れも語彙の表で引かない', async () => {
  const condition = {
    column: notes.indexed,
    operator: 'contains' as const,
    value: 'x',
  }
  const leaf = noteLeaf('contains', 'indexed', 'x')
  const tree = {
    connection: 'and' as const,
    children: [
      { leaf, queries: [{ idColumn: notes.id, condition }] },
      { leaf, queries: [{ idColumn: notes.id, condition }] },
    ],
  }
  const counts: number[] = []
  const chosen = await chooseVocabularyLeaves(tree, async ({ values }) => {
    counts.push(values.at(-1) as number)
    return 3000
  })
  expect(chosen.size).toBe(0)
  // 2 回目は残り (2000) + 1 件まで数える
  expect(counts).toStrictEqual([5001, 2001])
  // 出現がちょうど残りと同じなら語彙の表で引く
  const exact = await chooseVocabularyLeaves(
    tree.children[0]!,
    async () => 5000
  )
  expect([...exact]).toStrictEqual([condition])
  // 1 回だけなら語彙の表で引く
  const once = await chooseVocabularyLeaves(tree.children[0]!, async () => 3000)
  expect([...once]).toStrictEqual([condition])
})

test('本文の索引の表は、全文索引を持つ', () => {
  expect(textRecords.fullTextIndexes).toStrictEqual([textRecords.columns.text])
})
