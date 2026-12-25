import type { SqlConnection, SqlStore } from '@my/util/sql-store/interface.ts'
import { reconcileFormats, type DbOpenMode } from './db-format.ts'
import { internalOwners } from './internal-tables.ts'
import { createQueue } from './queue.ts'

/**
 * 端末固有の DB (ワークスペースのフォルダごと)。登録の行とプラグインの端末固有の値を持つ。
 * どの文もトランザクションも `run` を通して 1 つずつ行う (トランザクションは接続全体にかかるので、
 * 間に別の処理の文が入ると、成功と返ってから取り消されうる)。接続と store はこの外に出さない
 */
export type LocalDb = {
  /** 列に入って処理を行う。閉じた後は失敗する。処理の中から `run` を呼ぶと止まる */
  run<T>(fn: (store: SqlStore) => Promise<T>): Promise<T>
  /** 走っている処理を待ってから閉じる */
  close(): Promise<void>
}

/**
 * 接続を端末固有の DB にする。形式を照合する。`create` は表を作り、`open` は表が 1 つも無ければ作らずに `DbMissingError` を投げる。
 * 失敗したら接続を閉じてから reject する (形式の違いなら `FormatChangedError`)
 */
export async function prepareLocalDb(
  connection: SqlConnection,
  route: DbOpenMode,
  openSqlStore: (connection: SqlConnection) => Promise<SqlStore>
): Promise<LocalDb> {
  let store: SqlStore
  try {
    store = await openSqlStore(connection)
    // 書き換えた行の前の値 (平文のパスワードを暗号文に書き直したときの平文) を、ファイルの空いた場所に残さない
    // (change `os-secret-store` の design の Decision 4。ジャーナルと保存先の場所の使い回しは確かめていない)
    await store.sql`PRAGMA secure_delete = ON`.execute()
    await reconcileFormats(store, internalOwners.local, { route })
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
