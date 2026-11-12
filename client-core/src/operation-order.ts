import type { OperationMeta } from './plugin/type.ts'

/**
 * operation の順序を比べる。`lamport` の小さい方を先とし、等しければ `id` の文字列の比較で小さい方を先とする。
 * a が先なら負、b が先なら正、同じ (`lamport`, `id`) なら 0 を返す (`Array.prototype.sort` の比較関数に使える)。
 *
 * 後勝ちにするプラグインは、レコードに最後に書いた operation の (`lamport`, `id`) を持ち、
 * 受け取った operation の方が後の場合だけ上書きする。
 */
export function compareOperations(
  a: Pick<OperationMeta, 'lamport' | 'id'>,
  b: Pick<OperationMeta, 'lamport' | 'id'>
): number {
  if (a.lamport !== b.lamport) {
    return a.lamport < b.lamport ? -1 : 1
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1
  }
  return 0
}
