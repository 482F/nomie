import {
  countShortQueryWords,
  isSameQuery,
  parseQuery,
  shortQueryWordWarningThreshold,
  toSearchTree,
  type QueryTerm,
} from '@nomie/client-core/query-language.ts'
import type { SearchTree } from '@nomie/client-core/terminal-channel/connect.ts'
import { queryErrorLabel } from './query-label.ts'
import { messagesQuery } from './ui.ts'

/** 検索の文字列から一覧を描くのに要るもの。読めなければ理由 */
export type QuerySearch =
  | {
      tree: SearchTree
      /** まだ使えない条件 */
      unusable: QueryTerm[]
      /** 3 文字に満たない語が多く、時間がかかりうる */
      slow: boolean
      /** message の一覧 (`@type:messages` だけ) か */
      isMessageList: boolean
    }
  | { error: string }

const messageList = parseQuery(messagesQuery)

/** 検索の文字列を、一覧を描くのに要るものにする (timeline の画面とチャンネルの画面が使う) */
export function querySearch(text: string): QuerySearch {
  const parsed = parseQuery(text)
  return parsed.succeeded
    ? {
        ...toSearchTree(parsed.query),
        slow:
          shortQueryWordWarningThreshold <= countShortQueryWords(parsed.query),
        isMessageList:
          messageList.succeeded && isSameQuery(parsed.query, messageList.query),
      }
    : { error: queryErrorLabel(text, parsed.error) }
}
