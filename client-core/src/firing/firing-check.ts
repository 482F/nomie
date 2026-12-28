import type { Firing } from '../plugin/type.ts'

/** 1 つのプラグインが写せる予約の数 */
export const maxFiringsPerPlugin = 64

const textLength = (value: string) => [...value].length

/** 1 件の形の誤り。合えば undefined */
function mismatchOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'must be an object'
  }
  const { id, at, title, body, ring, countdown } = value as {
    [key in keyof Firing]?: unknown
  }
  if (typeof id !== 'string' || id === '' || 64 < textLength(id)) {
    return 'id must be a string of 1 to 64 characters'
  }
  if (typeof at !== 'number' || !Number.isSafeInteger(at)) {
    return `at of ${id} must be an integer (epoch milliseconds)`
  }
  if (typeof title !== 'string' || 100 < textLength(title)) {
    return `title of ${id} must be a string of at most 100 characters`
  }
  if (body !== null && (typeof body !== 'string' || 200 < textLength(body))) {
    return `body of ${id} must be null or a string of at most 200 characters`
  }
  if (ring !== 'alarm' && ring !== 'notify') {
    return `ring of ${id} must be 'alarm' or 'notify'`
  }
  if (typeof countdown !== 'boolean') {
    return `countdown of ${id} must be a boolean`
  }
  return undefined
}

/**
 * 端末の部分の `firings` の戻り値を確かめ、写す一覧にする (時刻の順)。64 件を超えたら時刻の早い 64 件にして `trimmed` を真にする。
 * 形に合わなければ理由を返す
 */
export function checkFirings(
  value: unknown
): { firings: Firing[]; trimmed: boolean } | { error: string } {
  if (!Array.isArray(value)) {
    return { error: 'firings must return an array' }
  }
  const ids = new Set<string>()
  for (const item of value) {
    const mismatch = mismatchOf(item)
    if (mismatch) {
      return { error: mismatch }
    }
    const { id } = item as Firing
    if (ids.has(id)) {
      return { error: `firings has the id ${id} twice` }
    }
    ids.add(id)
  }
  const sorted = (value as Firing[])
    .map(({ id, at, title, body, ring, countdown }) => ({
      id,
      at,
      title,
      body,
      ring,
      countdown,
    }))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    firings: sorted.slice(0, maxFiringsPerPlugin),
    trimmed: maxFiringsPerPlugin < sorted.length,
  }
}

/** 2 つの一覧が同じか (`checkFirings` で並べたもの) */
export function isSameFirings(
  a: readonly Firing[],
  b: readonly Firing[]
): boolean {
  return (
    a.length === b.length &&
    a.every((firing, i) => {
      const other = b[i]!
      return (
        firing.id === other.id &&
        firing.at === other.at &&
        firing.title === other.title &&
        firing.body === other.body &&
        firing.ring === other.ring &&
        firing.countdown === other.countdown
      )
    })
  )
}
