import * as di from '@my/util/di/injectable.ts'
import {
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

/** テストの端末が使うメモリ上などの sqlite。helper はこれを使い、tsutil の `initSqlStore` を直接使わない */
export const initSqlStore = sqlStoreI.register({
  createInternal({}, fileName: string) {
    return openConnection(fileName)
  },
})

/** メモリ上の sqlite の接続 (端末の層の、ワークスペース DB の保存先に渡す) */
export function openMemoryConnection(): SqlConnection {
  return openConnection(':memory:')
}

/** ファイルの sqlite を、DI のスコープの外で使う store として開く (テストが DB のファイルを直接読み書きする) */
export function openStore(fileName: string): Promise<SqlStore> {
  return new Promise((resolve, reject) =>
    di
      .main(
        {
          dependencies: { sqlStore: sqlStoreI },
          init(scope) {
            scope.init(initSqlStore, fileName)
          },
        },
        ({ sqlStore }) => resolve(sqlStore)
      )
      .catch(reject)
  )
}
