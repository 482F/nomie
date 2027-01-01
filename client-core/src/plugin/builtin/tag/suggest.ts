import { normalizeWord } from '../text/normalize.ts'
import { isValidTagName, normalizeTagName } from './name.ts'
import type { Tag } from './table.ts'

/*
 * タグの候補の選び方と並べ方 (builtin-tag の「タグの候補」。change tag-completion の Decision 1)。
 * 入力とタグの名前・表示名を、タグの名前の形 (`normalizeTagName`) にしてから本文の語と同じ規則 (`normalizeWord`。ひらがなをカタカナにする) でそろえて比べる
 */

/** 候補の 1 つ。表示に要るものと、付いている record の数 (外した組を除く) */
export type TagSuggestion = Tag & { count: number }

/** そろえた形を覚える数の上限。超えたら捨てて覚え直す */
const maxCachedKeys = 50_000
/** 元の文字列 → そろえた形。そろえ方は文字列だけで決まるので、覚えても結果は変わらない */
const keyCache = new Map<string, string>()
/** 名前 → 規則の形か。規則の検査も文字列だけで決まる */
const validNameCache = new Map<string, boolean>()

/** 名前が規則の形か (覚えておく) */
function isSuggestableName(name: string): boolean {
  const cached = validNameCache.get(name)
  if (cached !== undefined) {
    return cached
  }
  const valid = isValidTagName(name)
  if (validNameCache.size >= maxCachedKeys) {
    validNameCache.clear()
  }
  validNameCache.set(name, valid)
  return valid
}

/** 比べるためにそろえた形 */
export function toSuggestKey(input: string): string {
  const cached = keyCache.get(input)
  if (cached !== undefined) {
    return cached
  }
  const key = normalizeWord(normalizeTagName(input))
  if (keyCache.size >= maxCachedKeys) {
    keyCache.clear()
  }
  keyCache.set(input, key)
  return key
}

/** 一致の強さ。前方一致 0、部分一致 1、一致しない null */
function matchRank(key: string, tag: Tag): 0 | 1 | null {
  if (key === '') {
    return 0
  }
  const keys = [toSuggestKey(tag.name), toSuggestKey(tag.displayName)]
  if (keys.some((k) => k.startsWith(key))) {
    return 0
  }
  return keys.some((k) => k.includes(key)) ? 1 : null
}

/** 入力に合う、規則の形の名前のタグと一致の強さ。除く名前のタグは含めない */
export function matchTags(
  input: string,
  tags: readonly Tag[],
  excludedNames: readonly string[]
): { tag: Tag; rank: 0 | 1 }[] {
  const key = toSuggestKey(input)
  const excluded = new Set(excludedNames)
  const matched: { tag: Tag; rank: 0 | 1 }[] = []
  for (const tag of tags) {
    if (excluded.has(tag.name) || !isSuggestableName(tag.name)) {
      continue
    }
    const rank = matchRank(key, tag)
    if (rank !== null) {
      matched.push({ tag, rank })
    }
  }
  return matched
}

/** 一致したタグを、一致の強さ → 付いている数の多い順 → 名前の順に並べ、`limit` 件にする */
export function rankTags(
  matched: readonly { tag: Tag; rank: 0 | 1 }[],
  counts: ReadonlyMap<string, number>,
  limit: number
): TagSuggestion[] {
  return matched
    .map(({ tag, rank }) => ({ ...tag, count: counts.get(tag.id) ?? 0, rank }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        b.count - a.count ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    )
    .slice(0, Math.max(0, limit))
    .map(({ rank: _, ...suggestion }) => suggestion)
}
