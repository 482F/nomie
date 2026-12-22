import { isUuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import type { MessageCursor } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'

/*
 * timeline の引数 `at` の値 (読んでいる位置。change note-screen の Decision 5)。type と ID を `/` でつなぐ (`messages/<id>`)。
 * [5] で timeline に message 以外が混ざっても URL の形を変えずに済むように type を付ける。値の形はここの 1 か所で決める
 */

/** `at` の値を解いた結果。`none` は空、`invalid` は位置の求められない値 */
export type ParsedAnchor =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'message'; id: string }

const prefix = `${messages.name}/`

/** `at` の値を解く */
export function parseAnchor(at: string): ParsedAnchor {
  if (at === '') {
    return { kind: 'none' }
  }
  if (!at.startsWith(prefix) || at.length === prefix.length) {
    return { kind: 'invalid' }
  }
  return { kind: 'message', id: at.slice(prefix.length) }
}

/** message の ID から `at` の値を作る */
export function formatAnchor(id: string): string {
  return prefix + id
}

/**
 * まだ届いていない message の、あったはずの位置のカーソル (ID の UUIDv7 の時刻を作成時刻の代わりにする)。
 * message の ID は post の operation の関数の中で作り、作成時刻はその operation の時刻なので、差は数ミリ秒の見込み。
 * ID が UUIDv7 の形でなければ null
 */
export function estimatedCursor(id: string): MessageCursor | null {
  return isUuidv7(id)
    ? { createdAt: uuidv7Timestamp(id), id: messages.columns.id.as(id) }
    : null
}
