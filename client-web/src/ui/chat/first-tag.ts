import { parseQuery, type Query } from '@nomie/client-core/query-language.ts'

/**
 * 検索の文字列の最初のタグの名前 (`and`・`or` の子を前から順に見た最初の `#名前`)。読めないか、タグが無ければ null。
 * チャンネルを作るときの、付けるタグの初期値 (architecture.md の「チャンネルは query と投稿時のタグ」)。
 * `and`・`or` でない組 (後で足す除外など) の中は見ない
 */
export function firstTagName(text: string): string | null {
  const parsed = parseQuery(text)
  return parsed.succeeded ? firstTagOf(parsed.query) : null
}

function firstTagOf(query: Query): string | null {
  if ('connection' in query) {
    for (const child of query.children) {
      const name = firstTagOf(child)
      if (name !== null) {
        return name
      }
    }
    return null
  }
  return 'kind' in query && query.kind === 'tag' ? query.name : null
}
