import {
  normalizeText,
  normalizeWord,
} from './plugin/builtin/text/normalize.ts'

/*
 * 本文の中で、検索の語が一致した箇所を求める (change search-leftovers の Decision 5)。画面の側だけが使う:
 * 書記素のかたまりに `Intl.Segmenter` を使い、Android の本体 (QuickJS) には `Intl` が無い。client-core のほかのモジュールからの import は lint が拒む。
 *
 * Markdown などで描く側との境: 範囲は元の本文の UTF-16 の位置。描く側は、元の本文の位置を持つ文字の並びごとに、この範囲を重ねて強調する
 */

/** 元の本文の範囲 (UTF-16 の位置。`start` 以上 `end` 未満) */
export type TextRange = { start: number; end: number }

/** そろえた文字列の 1 つの符号単位が、元の本文のどのかたまりから来たか */
type Piece = { normalized: string; start: number; end: number }

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * 本文を書記素のかたまりに分け、かたまりごとに本文と同じ規則でそろえる。空白の連なりは、本文のそろえ方と同じく 1 つの空白にする
 */
function normalizePieces(text: string): Piece[] {
  const pieces: Piece[] = []
  for (const { segment, index } of segmenter.segment(text)) {
    const normalized = normalizeText(segment)
    const previous = pieces.at(-1)
    if (normalized === ' ' && previous?.normalized === ' ') {
      // 空白の連なりは、前の空白のかたまりに含める
      previous.end = index + segment.length
      continue
    }
    pieces.push({ normalized, start: index, end: index + segment.length })
  }
  return pieces
}

/**
 * 本文 `text` のうち、語 (`contains` と同じ規則でそろえたもの) が、そろえた本文の部分に一致する箇所を、元の本文の範囲で返す。
 * 範囲は始まりの順で、重なるものと隣り合うものはつなぐ。範囲の端は書記素のかたまりの境。そろえて空になる語は一致しない
 */
export function findHighlightRanges(
  text: string,
  words: readonly string[]
): TextRange[] {
  const targets = [...new Set(words.map(normalizeWord))].filter(
    (word) => word !== ''
  )
  const pieces = normalizePieces(text)
  // そろえた文字列の符号単位ごとの、かたまりの番号
  const owners: number[] = []
  let normalized = ''
  pieces.forEach((piece, i) => {
    normalized += piece.normalized
    for (let k = 0; k < piece.normalized.length; k++) {
      owners.push(i)
    }
  })
  const found: TextRange[] = []
  for (const word of targets) {
    for (
      let at = normalized.indexOf(word);
      at >= 0;
      at = normalized.indexOf(word, at + 1)
    ) {
      const first = pieces[owners[at]!]!
      const last = pieces[owners[at + word.length - 1]!]!
      found.push({ start: first.start, end: last.end })
    }
  }
  // 始まりの順に並べる (始まりの同じ範囲の順は、つなぐ結果を変えない)
  found.sort((a, b) => a.start - b.start)
  const merged: TextRange[] = []
  for (const range of found) {
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}
