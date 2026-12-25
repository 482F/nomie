/**
 * Rust の DB (sqlcipher の SQLite 3.46.1) の実行役で、tsutil の store の共通のテストを流す
 * (change tauri-data-folder の tasks 2.2・2.5。値の変換と文の順を、ほかの実装と同じ検査で固める)
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import {
  openSqlStoreWithDi,
  registerSqlStoreSpec,
} from '@my/util/sql-store/store.suite.ts'
import { sqlStoreI, type SqlConnection } from '@my/util/sql-store/interface.ts'
import { openRustConnection, sharedRustSqlServer } from '../helper/rust-sql.ts'
import {
  decodeSqlValue,
  encodeSqlValue,
} from '@nomie/client-web/src/tauri/rust-sql.ts'

const directory = mkdtempSync(join(tmpdir(), 'rust-sql-spec-'))
afterAll(() => {
  sharedRustSqlServer().stop()
  rmSync(directory, { recursive: true, force: true })
})

const initRust = sqlStoreI.register({
  createInternal({}, connection: SqlConnection) {
    return connection
  },
})

function newFile() {
  return join(directory, `${crypto.randomUUID()}.db`)
}

await registerSqlStoreSpec({
  openStore: () =>
    openSqlStoreWithDi((scope) =>
      scope.init(initRust, openRustConnection(newFile()))
    ),
  createPersistentLocation: () => {
    const fileName = newFile()
    return {
      open: () =>
        openSqlStoreWithDi((scope) =>
          scope.init(initRust, openRustConnection(fileName))
        ),
    }
  },
})

describe('Rust の DB の値の変換', () => {
  test('印を付けた値が往復する', () => {
    for (const v of [
      1n,
      -(2n ** 63n),
      2n ** 63n - 1n,
      1.5,
      Infinity,
      -Infinity,
      'é',
      new Uint8Array([0, 255]),
      null,
    ] as const) {
      const back = decodeSqlValue(
        JSON.parse(JSON.stringify(encodeSqlValue(v)))
      )
      expect(back).toStrictEqual(
        typeof v === 'bigint' && v <= 2n ** 53n && v >= -(2n ** 53n)
          ? Number(v)
          : v
      )
    }
    expect(Number.isNaN(decodeSqlValue(encodeSqlValue(NaN)))).toBe(true)
  })

  test('対になっていないサロゲートは置き換えて送る', async () => {
    const store = await openSqlStoreWithDi((scope) =>
      scope.init(initRust, openRustConnection(newFile()))
    )
    const [row] = await store.sql`SELECT ${'a\uD800b'} AS s`.fetch<{
      s: string
    }>()
    expect(row?.s).toBe('a\uFFFDb')
    await store.close()
  })
})
