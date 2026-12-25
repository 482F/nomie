/** ランダムな合言葉 (4 文字の組を 5 つ。紛らわしい文字を除いた 32 文字から選ぶので、およそ 100 ビット) */
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'

export function randomPassphrase(): string {
  const groups: string[] = []
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  for (let g = 0; g < 5; g++) {
    let s = ''
    for (let i = 0; i < 4; i++) {
      // 256 は 31 で割り切れないが、偏りは 1% に満たない
      s += alphabet[bytes[g * 4 + i]! % alphabet.length]
    }
    groups.push(s)
  }
  return groups.join('-')
}

/** 合言葉の最短の長さ (Rust の側も同じ値で断る) */
export const minPassphraseLength = 12
