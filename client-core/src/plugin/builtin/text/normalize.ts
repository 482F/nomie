/**
 * 本文と語のそろえ方 (builtin-text の spec。変えると、そろえた本文を持つワークスペースの作り直しが要る)。
 * NFKC にし、小文字にし、`ς` を `σ` にし、空白の連なり (改行・タブ・全角の空白を含む) を 1 つの半角の空白にする
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('ς', 'σ')
    .replace(/\s+/gu, ' ')
}

/** 検索の語のそろえ方。本文と同じ規則でそろえ、前後の空白を除く */
export function normalizeWord(word: string): string {
  return normalizeText(word).trim()
}
