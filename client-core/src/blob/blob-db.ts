import type { SqlConnection, SqlStore } from '@my/util/sql-store/interface.ts'
import { reconcileFormats } from '../db-format.ts'
import { internalOwners } from '../internal-tables.ts'
import { createQueue } from '../queue.ts'

/**
 * 中身の DB。どの文もトランザクションも `run` を通して 1 つずつ行う
 * (トランザクションは接続全体にかかるので、間に別の処理の文が入ると、成功と返ってから取り消されうる)。
 * ログの列の中から `run` を呼んでよい。`run` の中からログの列に入ってはいけない (待ち合って止まる)
 */
export type BlobDb = {
  /** 列に入って処理を行う。閉じた後は失敗する。処理の中から `run` を呼ぶと止まる */
  run<T>(fn: (store: SqlStore) => Promise<T>): Promise<T>
  /** 走っている処理を待ってから閉じる */
  close(): Promise<void>
}

/**
 * 接続を中身の DB にする。形式を照合し、表が 1 つも無ければ作る。
 * 失敗したら接続を閉じてから reject する (形式の違いなら `FormatChangedError`)
 */
export async function prepareBlobDb(
  connection: SqlConnection,
  openSqlStore: (connection: SqlConnection) => Promise<SqlStore>
): Promise<BlobDb> {
  let store: SqlStore
  try {
    store = await openSqlStore(connection)
    // 消した分の空きをファイルから返せるように。表を作った後では変えられない
    await store.sql`PRAGMA auto_vacuum = INCREMENTAL`.fetch()
    await reconcileFormats(store, internalOwners.blob, {
      route: 'createIfEmpty',
    })
  } catch (error) {
    await connection.close()
    throw error
  }
  const enqueue = createQueue()
  return {
    run: (fn) => enqueue(() => fn(store)),
    close: () => enqueue(() => connection.close()),
  }
}
