import type { BlobWant } from '../plugin/type.ts'

/**
 * プラグインごとの一覧を、先頭から交互に並べた 1 つの一覧にする (番号 → 従量制でも取るか)。
 * 同じ中身は先に現れた位置に置き、どれか 1 つでも従量制でも取るとしていれば、そうする
 */
export function mergeWants(
  lists: readonly (readonly BlobWant[])[]
): Map<string, boolean> {
  const merged = new Map<string, boolean>()
  const longest = Math.max(0, ...lists.map(({ length }) => length))
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const want = list[i]
      if (want) {
        merged.set(
          want.blob,
          want.allowMetered || merged.get(want.blob) === true
        )
      }
    }
  }
  return merged
}
