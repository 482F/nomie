import { sqlStoreI } from '@my/util/sql-store/interface.ts'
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

/** テストの端末が使うメモリ上などの sqlite。helper はこれを使い、tsutil の `initSqlStore` を直接使わない */
export const initSqlStore = sqlStoreI.register({
  createInternal({}, fileName: string) {
    return createNodeSqliteStore(
      fileName,
      yields ? { beforeCall: nextTask } : {}
    )
  },
})
