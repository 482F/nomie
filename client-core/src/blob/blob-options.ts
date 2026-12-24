import { defaultResponseTimeoutMs } from '../communicator/request.ts'

/** 中身の口の時計と間隔。テストが差し替える (間隔はどれもミリ秒) */
export type BlobOptions = {
  /** 今の時刻 (unix 時刻のミリ秒)。使われなくなった中身を残す時間を数える */
  now: () => number
  /** ally の応答を待つ時間の上限 */
  responseTimeoutMs: number
  /** 失敗した ally に聞き直すまでの間隔。失敗するたびに倍にし、`retryMaxMs` を超えない。受け取れたら戻す */
  retryInitialMs: number
  retryMaxMs: number
  /** 空き容量の不足で止まっているときに、空きを調べ直す間隔 */
  spaceCheckMs: number
  /** 参照と、プラグインの要る中身の一覧を読み直す間隔の下限 */
  refreshMs: number
  /** 渡せる中身が増えたかもしれないという知らせを、まとめる時間 */
  announceMs: number
  /** 取っている途中の進みを知らせる間隔の下限 */
  progressMs: number
}

/** 時計と間隔の既定 (2026-12-24 に決めた値) */
export const defaultBlobOptions: BlobOptions = {
  now: () => Date.now(),
  responseTimeoutMs: defaultResponseTimeoutMs,
  retryInitialMs: 5000,
  retryMaxMs: 5 * 60_000,
  spaceCheckMs: 30_000,
  refreshMs: 1000,
  announceMs: 1000,
  progressMs: 1000,
}
