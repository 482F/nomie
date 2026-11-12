import { describe, expect, test } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import {
  createTableDef,
  sqlStoreI,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { initSqlStore } from '@my/util/sql-store/node-sqlite.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  createReadStore,
  createWriteStore,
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
