import { isUuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import type { SearchCursor } from '@nomie/client-core/terminal-channel/connect.ts'

/*
 * timeline の引数 `at` の値 (読んでいる位置。change note-screen の Decision 5)。type と ID を `/` でつなぐ (message なら `messages/<id>`)。
 * timeline は同じ値を、描く件の識別 (DOM の印) にも使う。値の形はここの 1 か所で決める
 */

/** `at` の値を解いた結果。`none` は空、`invalid` は `<type>/<id>` の形でない値 */
export type ParsedAnchor =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'record'; type: string; id: string }

/** `at` の値を解く (type はテーブル定義の名前なので `/` を含まない。ID は含みうるので、最初の `/` で分ける) */
export function parseAnchor(at: string): ParsedAnchor {
  if (at === '') {
    return { kind: 'none' }
  }
  const index = at.indexOf('/')
  if (index <= 0 || index === at.length - 1) {
    return { kind: 'invalid' }
  }
  return {
    kind: 'record',
    type: at.slice(0, index),
    id: at.slice(index + 1),
  }
}

/** 件の type と ID から `at` の値を作る */
export function formatAnchor(type: string, id: string): string {
  return `${type}/${id}`
}

/**
 * 手元に無い件の、あったはずの位置のカーソル (ID の UUIDv7 の時刻を作成時刻の代わりにする)。
 * message の ID は post の operation の関数の中で作り、作成時刻はその operation の時刻なので、差は数ミリ秒の見込み。
 * ID が UUIDv7 の形でなければ null
 */
export function estimatedCursor(id: string): SearchCursor | null {
  return isUuidv7(id) ? cursorAt(uuidv7Timestamp(id), id) : null
}

/** 検索の対象に無い件の位置のカーソル。source は分からないので空にする (同じ時刻と ID の件が無ければ、並びに影響しない) */
export function cursorAt(createdAt: number, id: string): SearchCursor {
  return { createdAt, id, source: '' }
}
