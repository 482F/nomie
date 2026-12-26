import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openRustConnection } from './rust-sql.ts'
import * as di from '@my/util/di/injectable.ts'
import {
  createSqlConnection,
  sqlStoreI,
  type SqlConnection,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { createNodeSqliteStore } from '@my/util/sql-store/node-sqlite.ts'

/**
 * `SQL_YIELD=1` のとき、文の実行とトランザクションの開始・終了の直前に 1 拍 (マクロタスク) 待つ。
 *
 * node:sqlite は同期的なので、そのままでは consume や store の呼び出しの await を忘れても、マイクロタスクの順で先に終わって成功する。
 * 1 拍待つと、文の実行が非同期の実装 (ブラウザの sqlite-wasm) と同じ条件になり、待ち忘れと、
 * `exclusive` の列の外からの割り込みがテストの失敗として表に出る。`pnpm run check` は両方の条件で走らせる
 */
const yields = process.env['SQL_YIELD'] === '1'

/**
 * `SQL_RUST=1` のとき、node:sqlite の代わりに Rust の DB (Tauri 版の sqlcipher の SQLite 3.46.1。helper/rust-sql.ts) で開く
 * (change tauri-data-folder の tasks 2.6。テストの node:sqlite と版の違う SQLite でも、同じ振る舞いになることを見る)。
 * メモリ上の DB は一時のファイルにする
 */
const rust = process.env['SQL_RUST'] === '1'
let rustDirectory: string | undefined
let rustFileCount = 0

function rustFileName(fileName: string) {
  if (fileName !== ':memory:') {
    return fileName
  }
  rustDirectory ??= mkdtempSync(join(tmpdir(), 'nomie-rust-sql-'))
  // 乱数は使わない (fixture が乱数を決まった列に差し替えるので、名前が重なる)
  return join(rustDirectory, `memory-${++rustFileCount}.db`)
}

function nextTask() {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

/**
 * `SQL_YIELD` に合わせた node-sqlite の接続を開く。
 * `before` を渡すと、文の実行とトランザクションの開始・終了の直前に待つ (`SQL_YIELD` の 1 拍は、その後に待つ)
 */
export function openConnection(
  fileName: string,
  before?: () => Promise<void>
): SqlConnection {
  if (rust) {
    return openRustConnection(
      rustFileName(fileName),
      before === undefined && !yields
        ? undefined
        : async () => {
            await before?.()
            if (yields) {
              await nextTask()
            }
          }
    )
  }
  if (before === undefined && !yields) {
    return createNodeSqliteStore(fileName)
  }
  return createNodeSqliteStore(fileName, {
    beforeCall: async () => {
      await before?.()
      if (yields) {
        await nextTask()
      }
    },
  })
}

/**
 * ファイルの DB で、確定のたびのディスクへの書き出しの待ち (fsync) をやめる。
 *
 * 既定 (`synchronous = FULL`、ロールバックジャーナル) では、確定のたびに数回 fsync を待つ。fsync の遅い機械 (WSL2 の仮想ディスクなど) では、
 * 確定の多いテスト (中身のかたまりを 40 個取る blob-sync の「再開」など) が、テストの中身と関係なく 5 秒の上限を超えた。
 * テストは電源断を試さないので、待たなくても確かめる中身は変わらない。本番の保存先 (sqlite-wasm・Rust) はここを通らない
 */
function skipDiskSync(db: DatabaseSync, fileName: string) {
  if (fileName !== ':memory:') {
    db.exec('PRAGMA synchronous = OFF')
  }
}

/**
 * 文を選んで止められる、`SQL_YIELD` に合わせた node:sqlite の接続を開く。文の実行 (`BEGIN` / `COMMIT` / `ROLLBACK` を含む) の直前に、
 * その文を `beforeStatement` に渡して待つ (`SQL_YIELD` の 1 拍は、その後に待つ)。
 * tsutil の node-sqlite の `beforeCall` は文を受け取らないので、文を 1 つ実行する役を同じ形でここに持つ
 * (前に呼ばれた文が終わってから、次の文の `beforeStatement` を呼ぶ)
 */
export function openStatementGatedConnection(
  fileName: string,
  beforeStatement: (sql: string) => Promise<void>
): SqlConnection {
  if (rust) {
    return openRustConnection(rustFileName(fileName), async (sql) => {
      await beforeStatement(sql)
      if (yields) {
        await nextTask()
      }
    })
  }
  const db = new DatabaseSync(fileName, { enableForeignKeyConstraints: true })
  skipDiskSync(db, fileName)
  function assertTransaction(requireTransaction: boolean) {
    if (requireTransaction && !db.isTransaction) {
      throw new Error(
        'the transaction has been rolled back by SQLite; the statement is not executed'
      )
    }
  }
  let previous: Promise<unknown> = Promise.resolve()
  function inCallOrder<T>(sql: string, execute: () => T): Promise<T> {
    const result = previous.then(async () => {
      await beforeStatement(sql)
      if (yields) {
        await nextTask()
      }
      return execute()
    })
    previous = Promise.allSettled([result])
    return result
  }
  return createSqlConnection({
    all(sql, values, { requireTransaction }) {
      return inCallOrder(sql, () => {
        assertTransaction(requireTransaction)
        return db.prepare(sql).all(...values)
      })
    },
    run(sql, values, { requireTransaction }) {
      return inCallOrder(sql, () => {
        assertTransaction(requireTransaction)
        db.prepare(sql).run(...values)
      })
    },
    async close() {
      if (db.isOpen) {
        db.close()
      }
    },
  })
}

/** テストの端末が使うメモリ上などの sqlite。helper はこれを使い、tsutil の `initSqlStore` を直接使わない */
export const initSqlStore = sqlStoreI.register({
  createInternal({}, fileName: string) {
    return openConnection(fileName)
  },
})

/** 開いた接続 (sqlite-wasm など) で、DI の SqlStore を作る */
export const initSqlStoreWithConnection = sqlStoreI.register({
  createInternal({}, connection: SqlConnection) {
    return connection
  },
})

/** メモリ上の sqlite の接続 (端末の層の、ワークスペース DB の保存先に渡す) */
export function openMemoryConnection(): SqlConnection {
  return openConnection(':memory:')
}

/** ファイルの sqlite を、DI のスコープの外で使う store として開く (テストが DB のファイルを直接読み書きする) */
export function openStore(fileName: string): Promise<SqlStore> {
  return openStoreWithConnection(openConnection(fileName))
}

/** 開いた接続を、DI のスコープの外で使う store にする */
export function openStoreWithConnection(
  connection: SqlConnection
): Promise<SqlStore> {
  return new Promise((resolve, reject) =>
    di
      .main(
        {
          dependencies: { sqlStore: sqlStoreI },
          init(scope) {
            scope.init(initSqlStoreWithConnection, connection)
          },
        },
        ({ sqlStore }) => resolve(sqlStore)
      )
      .catch(reject)
  )
}
