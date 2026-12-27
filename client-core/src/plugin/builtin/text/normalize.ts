/**
 * 本文と語のそろえ方 (builtin-text の spec。変えると、そろえた本文を持つワークスペースの作り直しが要る)。
 * NFKC にし、小文字にし、`ς` を `σ` にし、ひらがなをカタカナにし (`foldKana`)、
 * 空白の連なり (改行・タブ・全角の空白を含む) を 1 つの半角の空白にする
 */
export function normalizeText(text: string): string {
  return foldKana(
    text.normalize('NFKC').toLowerCase().replaceAll('ς', 'σ')
  ).replace(/\s+/gu, ' ')
}

/** 検索の語のそろえ方。本文と同じ規則でそろえ、前後の空白を除く */
export function normalizeWord(word: string): string {
  return normalizeText(word).trim()
}

/** 対になるカタカナのあるひらがな (`ぁ`〜`ゖ` と踊り字 `ゝ` `ゞ`)。対のカタカナとの符号位置の差は 0x60 */
const hiragana = /[\u3041-\u3096\u309d\u309e]/gu

/** カタカナの `ワ` `ヰ` `ヱ` `ヲ` と、結合文字の濁点。1 文字の `ヷ`〜`ヺ` との符号位置の差は 8 */
const voicedWa = /([\u30ef-\u30f2])\u3099/gu

/**
 * ひらがなを対のカタカナにする。カタカナにそろえるのは、カタカナにだけある文字 (`ヷ`〜`ヺ`・`ㇰ`〜`ㇿ`) があり、
 * ひらがなにそろえても、それらはひらがなの綴りと一致しないため。
 * `わ゙` (`わ` と結合文字の濁点。1 文字のひらがなは無い) は、NFKC が `ﾜﾞ` や `ヷ` をまとめた 1 文字の `ヷ` にそろえる。
 * 長音符 `ー`・中点 `・` はひらがなとカタカナで共通なので、そのまま。`ゟ` は先の NFKC が `より` にする
 */
function foldKana(text: string): string {
  return text
    .replace(hiragana, (c) => String.fromCodePoint(c.codePointAt(0)! + 0x60))
    .replace(voicedWa, (_, c: string) =>
      String.fromCodePoint(c.codePointAt(0)! + 8)
    )
}
