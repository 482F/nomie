import { describe, expect, test } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import {
  createTableDef,
  sqlStoreI,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { initSqlStore } from '../../helper/sql-store.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  createIndexWriteStore,
  createReadStore,
  createReadTableFinder,
  createWriteStore,
  type AnyTableDef,
} from '@nomie/client-core/plugin/store.ts'

const notes = createTableDef('notes', ({ string }) => ({
  id: { type: string(), notNull: true },
  text: { type: string(), notNull: true },
  updatedAt: { type: string() },
}))
// 名前が同じ別の定義
const anotherNotes = createTableDef('notes', ({ string }) => ({
  id: { type: string(), notNull: true },
  text: { type: string(), notNull: true },
  updatedAt: { type: string() },
}))
const others = createTableDef('others', ({ string }) => ({
  id: { type: string(), notNull: true },
}))

async function setup() {
  const sqlStore = await new Promise<SqlStore>((resolve, reject) =>
    di
      .main(
        {
          dependencies: { sqlStore: sqlStoreI },
          init(scope) {
            scope.init(initSqlStore, ':memory:')
          },
        },
        ({ sqlStore }) => resolve(sqlStore)
      )
      .catch(reject)
  )
  await sqlStore.table(notes).init()
  await sqlStore.table(others).init()
  await sqlStore
    .table(notes)
    .saveAll([{ id: notes.columns.id.as('a'), text: 'A', updatedAt: null }])
  const state = { consuming: false }
  const readStore = createReadStore(sqlStore)
  const writeStore = createWriteStore(sqlStore, {
    pluginName: 'note',
    tables: { notes },
    isConsuming: () => state.consuming,
  })
  return { sqlStore, readStore, writeStore, state }
}

describe('読む側の store', () => {
  test('select は行を返し、どのテーブル定義も受け付ける', async () => {
    const { readStore } = await setup()
    const rows = await readStore.table(notes).select`WHERE id = ${'a'}`
    assertIsNotAny(rows).is<{ id: string; text: string }[]>()
    expect(rows).toStrictEqual([{ id: 'a', text: 'A', updatedAt: null }])
    expect(await readStore.table(others).select``).toStrictEqual([])
  })

  test('SELECT と WITH ... SELECT は fetch できる', async () => {
    const { readStore } = await setup()
    expect(
      await readStore.sql`SELECT text FROM notes WHERE id = ${'a'}`.fetch()
    ).toStrictEqual([{ text: 'A' }])
    expect(
      await readStore.sql`
        -- コメント
        /* ブロックのコメント */
        WITH n AS (SELECT text, updated_at FROM notes)
        SELECT text, updated_at FROM n
      `.fetch()
    ).toStrictEqual([{ text: 'A', updatedAt: null }])
  })

  test('値に書き込みの語があっても誤検出しない', async () => {
    const { readStore } = await setup()
    expect(
      await readStore.sql`
        WITH n AS (SELECT id FROM notes WHERE text = ${'delete'})
        SELECT id FROM n
      `.fetch()
    ).toStrictEqual([])
  })

  test('INSERT ... RETURNING と WITH ... DELETE はエラーになり、テーブルは変わらない', async () => {
    const { readStore } = await setup()
    await expect(
      readStore.sql`
        INSERT INTO notes (id, text) VALUES (${'b'}, ${'B'}) RETURNING *
      `.fetch()
    ).rejects.toThrowError('only a read statement can be fetched')
    await expect(
      readStore.sql`
        WITH n AS (SELECT id FROM notes) DELETE FROM notes WHERE id IN n RETURNING id
      `.fetch()
    ).rejects.toThrowError('only a read statement can be fetched')
    expect(await readStore.table(notes).select``).toStrictEqual([
      { id: 'a', text: 'A', updatedAt: null },
    ])
  })

  test('書くメソッドを持たない', async () => {
    const { readStore } = await setup()
    const table = readStore.table(notes)
    expect(
      // @ts-expect-error -- 読む側の store に saveAll は無い
      table.saveAll
    ).toBeUndefined()
    expect(
      // @ts-expect-error -- 読む側の store に execute は無い
      readStore.sql`SELECT 1`.execute
    ).toBeUndefined()
  })
})

describe('文の読むテーブル', () => {
  test('生 SQL の JOIN・サブクエリ・WITH は、読むすべてのテーブルを求める', async () => {
    const { sqlStore } = await setup()
    const finder = createReadTableFinder(sqlStore)

    expect(
      assertIsNotAny(
        await finder.sql(
          ['SELECT n.id FROM notes AS n JOIN others AS o ON n.id = o.id'],
          []
        )
      ).is<ReadonlySet<string>>()
    ).toStrictEqual(new Set(['notes', 'others']))
    expect(
      await finder.sql(
        ['SELECT id FROM notes WHERE id IN (SELECT id FROM others)'],
        []
      )
    ).toStrictEqual(new Set(['notes', 'others']))
    expect(
      await finder.sql(
        [
          `
            -- コメント
            WITH o AS (SELECT id FROM others WHERE id = `,
          `)
            SELECT notes.id FROM notes JOIN o ON notes.id = o.id
          `,
        ],
        ['a']
      )
    ).toStrictEqual(new Set(['notes', 'others']))
  })

  test('索引だけを通した読み取りは、索引の元のテーブルとして求める', async () => {
    const { sqlStore } = await setup()
    await sqlStore.sql`CREATE INDEX notes_text ON notes (text)`.execute()
    const finder = createReadTableFinder(sqlStore)
    // テーブルを開かずに索引だけを読むこと
    const plan = await sqlStore.sql`
      EXPLAIN QUERY PLAN SELECT text FROM notes WHERE text = ${'A'}
    `.fetch<{ detail: string }>()
    expect(plan.map(({ detail }) => detail).join('\n')).toContain(
      'COVERING INDEX notes_text'
    )

    expect(
      await finder.sql(['SELECT text FROM notes WHERE text = ', ''], ['A'])
    ).toStrictEqual(new Set(['notes']))
  })

  test('select の文は、テーブル定義のテーブルと、断片の中のサブクエリのテーブルを求める', async () => {
    const { sqlStore } = await setup()
    const finder = createReadTableFinder(sqlStore)

    expect(await finder.select(notes, [''], [])).toStrictEqual(
      new Set(['notes'])
    )
    expect(
      await finder.select(
        notes,
        ['WHERE id IN (SELECT id FROM others WHERE id IN ', ')'],
        [['a', 'b']]
      )
    ).toStrictEqual(new Set(['notes', 'others']))
  })

  test('select の文は、SQL の予約語の名前のテーブルも求める', async () => {
    const { sqlStore } = await setup()
    const order = createTableDef('order', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    await sqlStore.table(order).init()
    const finder = createReadTableFinder(sqlStore)

    expect(await finder.select(order, [''], [])).toStrictEqual(
      new Set(['order'])
    )
  })

  test('テーブルを読まない文は空になる', async () => {
    const { sqlStore } = await setup()
    const finder = createReadTableFinder(sqlStore)

    expect(await finder.sql(['SELECT 1'], [])).toStrictEqual(new Set())
  })

  test('後から作ったテーブルも求まり、main 以外のデータベースのテーブルはどの定義にも無い名前になる', async () => {
    const { sqlStore } = await setup()
    const finder = createReadTableFinder(sqlStore)
    expect(await finder.sql(['SELECT id FROM notes'], [])).toStrictEqual(
      new Set(['notes'])
    )

    await sqlStore.sql`CREATE TABLE later (id TEXT)`.execute()
    await sqlStore.sql`CREATE TEMP TABLE scratch (id TEXT)`.execute()

    expect(await finder.sql(['SELECT id FROM later'], [])).toStrictEqual(
      new Set(['later'])
    )
    const [name, ...rest] = await finder.sql(
      ['SELECT id FROM temp.scratch'],
      []
    )
    expect(rest).toEqual([])
    expect(name).toMatch(/^\(root page \d+ of database 1\)$/)
  })
})

describe('読む側の store の範囲の検査', () => {
  /** 実行した文 (EXPLAIN と sqlite_schema の読み取りを除く) を記録する sqlStore */
  function recordStatements(sqlStore: SqlStore) {
    const executed: string[] = []
    const isOwn = (statement: string) =>
      !/^\s*EXPLAIN\b/.test(statement) && !statement.includes('sqlite_schema')
    const recording: SqlStore = {
      ...sqlStore,
      sql: (strings, ...values) => {
        if (isOwn(strings.join('?'))) {
          executed.push(strings.join('?').trim())
        }
        return sqlStore.sql(strings, ...values)
      },
      table: ((tableDef: AnyTableDef) => {
        const table = sqlStore.table(tableDef)
        return {
          ...table,
          select: (strings: readonly string[], ...values: unknown[]) => {
            executed.push(`select ${tableDef.name}`)
            return table.select(strings, ...values)
          },
        }
      }) as SqlStore['table'],
    }
    return { recording, executed }
  }

  test('同じ文を繰り返し実行すると、そのたびに読むテーブルを比べる', async () => {
    const { sqlStore } = await setup()
    const compared: ReadonlySet<string>[] = []
    let captured = 0
    const readStore = createReadStore(sqlStore, {
      finder: createReadTableFinder(sqlStore),
      capture: () => {
        captured++
        return (tables) => {
          compared.push(tables)
        }
      },
    })

    for (let i = 0; i < 2; i++) {
      await readStore.sql`SELECT id FROM others`.fetch()
      await readStore.table(notes).select`WHERE id = ${'a'}`
    }

    expect(captured).toBe(4)
    expect(compared).toStrictEqual([
      new Set(['others']),
      new Set(['notes']),
      new Set(['others']),
      new Set(['notes']),
    ])
  })

  test('範囲の外のテーブルを読む文は、実行せずに例外を投げる', async () => {
    const { sqlStore } = await setup()
    const { recording, executed } = recordStatements(sqlStore)
    const readStore = createReadStore(recording, {
      finder: createReadTableFinder(recording),
      capture: () => (tables) => {
        if (tables.has('others')) {
          throw new Error('others is out of scope')
        }
      },
    })

    await expect(
      readStore.sql`SELECT n.id FROM notes AS n JOIN others AS o ON n.id = o.id`.fetch()
    ).rejects.toThrowError('others is out of scope')
    await expect(
      readStore.table(notes)
        .select`WHERE id IN (SELECT id FROM others WHERE id = ${'a'})`
    ).rejects.toThrowError('others is out of scope')
    expect(executed).toEqual([])

    // 範囲の中なら実行する
    expect(
      await readStore.sql`SELECT text FROM notes WHERE id = ${'a'}`.fetch()
    ).toStrictEqual([{ text: 'A' }])
    expect(executed).toEqual(['SELECT text FROM notes WHERE id = ?'])
  })
})

describe('書く側の store', () => {
  test('consume 中は、宣言したテーブルに saveAll と delete で書ける', async () => {
    const { readStore, writeStore, state } = await setup()
    state.consuming = true
    await writeStore
      .table(notes)
      .saveAll([{ id: notes.columns.id.as('b'), text: 'B', updatedAt: null }])
    await writeStore.table(notes).delete`WHERE id = ${'a'}`
    expect(await readStore.table(notes).select``).toStrictEqual([
      { id: 'b', text: 'B', updatedAt: null },
    ])
  })

  test('宣言に無い定義 (同じ名前の別の定義を含む) はエラーになる', async () => {
    const { writeStore } = await setup()
    expect(() =>
      writeStore.table(
        // @ts-expect-error -- 宣言したテーブルではない
        others
      )
    ).toThrowError('others is not a table declared in note plugin')
    // 名前も形も同じ別の定義は、型では区別できないので実行時に落とす
    expect(() => writeStore.table(anotherNotes)).toThrowError(
      'notes is not a table declared in note plugin'
    )
  })

  test('consume 中でなければ書き込みはエラーになり、テーブルは変わらない', async () => {
    const { readStore, writeStore } = await setup()
    const table = writeStore.table(notes)
    await expect(
      table.saveAll([
        { id: notes.columns.id.as('b'), text: 'B', updatedAt: null },
      ])
    ).rejects.toThrowError('note plugin can write notes only while consuming')
    await expect(table.delete`WHERE id = ${'a'}`).rejects.toThrowError(
      'note plugin can write notes only while consuming'
    )
    expect(await readStore.table(notes).select``).toStrictEqual([
      { id: 'a', text: 'A', updatedAt: null },
    ])
  })

  test('生 SQL を持たない', async () => {
    const { writeStore } = await setup()
    expect(
      // @ts-expect-error -- 書く側の store に sql は無い
      writeStore.sql
    ).toBeUndefined()
  })
})

// 索引の提供者のテーブル (createIndexTableDef が作るものと同じく、source 列と主キー (source, id) を持つ)
const indexRecords = createTableDef(
  'indexRecords',
  ({ string }) => ({
    id: { type: string(), notNull: true },
    source: { type: string(), notNull: true },
    type: { type: string(), notNull: true },
  }),
  { primaryKey: ['source', 'id'] }
)

async function setupIndex() {
  const { sqlStore, readStore } = await setup()
  await sqlStore.table(indexRecords).init()
  const states = { a: { consuming: false }, b: { consuming: false } }
  const createStore = (sourceName: 'a' | 'b') =>
    createIndexWriteStore(sqlStore, {
      indexName: 'idx',
      sourceName,
      tables: { records: indexRecords },
      isConsuming: () => states[sourceName].consuming,
    })
  return {
    readStore,
    storeA: createStore('a'),
    storeB: createStore('b'),
    states,
  }
}

describe('書き口の store', () => {
  test('元のプラグインの名前を source に入れて保存する', async () => {
    const { readStore, storeA, states } = await setupIndex()
    states.a.consuming = true
    const saved = await storeA
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'notes' }])
    assertIsNotAny(saved).is<{ id: string; type: string }[]>()
    expect(saved).toStrictEqual([
      { id: indexRecords.columns.id.as('r1'), type: 'notes' },
    ])
    expect(await readStore.table(indexRecords).select``).toStrictEqual([
      { id: 'r1', source: 'a', type: 'notes' },
    ])
  })

  test('行の型は source を含まない', async () => {
    const { storeA } = await setupIndex()
    const table = storeA.table(indexRecords)
    // 型の検査だけ (consume 中でないので書かれない)
    await expect(
      table.saveAll([
        // @ts-expect-error -- source は書き口の store が付ける
        { id: indexRecords.columns.id.as('r1'), type: 'notes', source: 'b' },
      ])
    ).rejects.toThrowError()
  })

  test('他のプラグインの行は消せない', async () => {
    const { readStore, storeA, storeB, states } = await setupIndex()
    states.a.consuming = true
    await storeA
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'notes' }])
    states.b.consuming = true
    await storeB.table(indexRecords).delete`id = ${'r1'}`
    expect(await readStore.table(indexRecords).select``).toStrictEqual([
      { id: 'r1', source: 'a', type: 'notes' },
    ])
    // 自分の行は消せる (値の無い断片も受け付ける)
    await storeA.table(indexRecords).delete`id = 'r1'`
    expect(await readStore.table(indexRecords).select``).toStrictEqual([])
  })

  test('断片の OR は source の条件の外に出ない', async () => {
    const { readStore, storeA, storeB, states } = await setupIndex()
    states.a.consuming = true
    states.b.consuming = true
    await storeA
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'notes' }])
    await storeB
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r2'), type: 'notes' }])
    await storeB.table(indexRecords).delete`id = ${'r1'} OR id = ${'r2'}`
    expect(await readStore.table(indexRecords).select``).toStrictEqual([
      { id: 'r1', source: 'a', type: 'notes' },
    ])
  })

  test('他のプラグインの行は上書きできない', async () => {
    const { readStore, storeA, storeB, states } = await setupIndex()
    states.a.consuming = true
    states.b.consuming = true
    await storeA
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'notes' }])
    await storeB
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'items' }])
    expect(
      await readStore.table(indexRecords).select`ORDER BY source`
    ).toStrictEqual([
      { id: 'r1', source: 'a', type: 'notes' },
      { id: 'r1', source: 'b', type: 'items' },
    ])
    // 同じプラグインの同じ ID は上書きする
    await storeA
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'others' }])
    expect(
      await readStore.table(indexRecords).select`ORDER BY source`
    ).toStrictEqual([
      { id: 'r1', source: 'a', type: 'others' },
      { id: 'r1', source: 'b', type: 'items' },
    ])
  })

  test('宣言していないテーブルはエラーになる', async () => {
    const { storeA } = await setupIndex()
    expect(() =>
      storeA.table(
        // @ts-expect-error -- 提供者が宣言したテーブルではない
        notes
      )
    ).toThrowError('notes is not a table declared in idx index')
  })

  test('元のプラグインの consume 中でなければエラーになり、テーブルは変わらない', async () => {
    const { readStore, storeA, storeB, states } = await setupIndex()
    states.b.consuming = true
    await storeB
      .table(indexRecords)
      .saveAll([{ id: indexRecords.columns.id.as('r1'), type: 'notes' }])
    // b の consume 中でも、a の書き口は書けない
    const table = storeA.table(indexRecords)
    await expect(
      table.saveAll([{ id: indexRecords.columns.id.as('r2'), type: 'notes' }])
    ).rejects.toThrowError(
      'a plugin can write indexRecords of idx index only while consuming'
    )
    await expect(table.delete`id = ${'r1'}`).rejects.toThrowError(
      'a plugin can write indexRecords of idx index only while consuming'
    )
    expect(await readStore.table(indexRecords).select``).toStrictEqual([
      { id: 'r1', source: 'b', type: 'notes' },
    ])
  })

  test('生 SQL を持たない', async () => {
    const { storeA } = await setupIndex()
    expect(
      // @ts-expect-error -- 書き口の store に sql は無い
      storeA.sql
    ).toBeUndefined()
  })
})
