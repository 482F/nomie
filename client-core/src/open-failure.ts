import { DbMissingError, FormatChangedError } from './db-format.ts'
import type { ErrorSummary, OpenFailure } from './terminal-channel/type.ts'

/** 例外を、境を越える形にする */
export function toErrorSummary(error: unknown): ErrorSummary {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/**
 * 開けなかった理由を、例外から決める。例外とその `cause` の連鎖 (DI の用意の失敗は `cause` に包まれる) から、
 * `FormatChangedError` を探して形式の変化 (違った持ち主) に、`DbMissingError` をワークスペース DB が無いことにする。
 * どちらも無ければ、その他の失敗 (渡した例外の名前と message)。境の本体の側が、用意の失敗の原因を決めるのにも使う
 */
export function failureOf(error: unknown): OpenFailure {
  const seen = new Set<unknown>()
  for (
    let current: unknown = error;
    current instanceof Error && !seen.has(current);
    current = current.cause
  ) {
    seen.add(current)
    if (current instanceof FormatChangedError) {
      const { kind, name } = current.owner
      return { kind: 'formatChanged', owner: { kind, name } }
    }
    if (current instanceof DbMissingError) {
      return { kind: 'missing' }
    }
  }
  return { kind: 'error', error: toErrorSummary(error) }
}
