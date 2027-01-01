import { describe, expect, test } from 'vitest'
import { findHighlightRanges } from '@nomie/client-core/text-highlight.ts'

/** 範囲の元の本文の文字 */
function partsOf(text: string, words: string[]): string[] {
  return findHighlightRanges(text, words).map(({ start, end }) =>
    text.slice(start, end)
  )
}

describe('spec: 一致した箇所', () => {
  test('全角と半角・大文字と小文字・半角カナ・空白の連なりをそろえて一致し、濁点を途中で切らない', () => {
    const text = 'ＡＢＣのｶﾞｲﾄﾞと\n\n議事録'
    expect(partsOf(text, ['abc'])).toStrictEqual(['ＡＢＣ'])
    expect(partsOf(text, ['ガイド'])).toStrictEqual(['ｶﾞｲﾄﾞ'])
    expect(partsOf(text, ['が'])).toStrictEqual(['ｶﾞ'])
    expect(partsOf(text, ['と 議'])).toStrictEqual(['と\n\n議'])
  })

  test('ひらがなとカタカナをそろえる', () => {
    expect(partsOf('ラーメンを食べた', ['らーめん'])).toStrictEqual([
      'ラーメン',
    ])
    expect(partsOf('わ\u3099いん', ['ヷイ'])).toStrictEqual(['わ\u3099い'])
  })

  test('重なりと隣り合いはつなぎ、始まりの順に返す', () => {
    expect(partsOf('会議の資料', ['資料', '会議', '議の'])).toStrictEqual([
      '会議の資料',
    ])
    expect(partsOf('会議の資料と会議', ['会議'])).toStrictEqual([
      '会議',
      '会議',
    ])
    expect(partsOf('aaaa', ['aa'])).toStrictEqual(['aaaa'])
  })

  test('絵文字の前後の位置は UTF-16 の位置', () => {
    expect(findHighlightRanges('😀会議😀', ['会議'])).toStrictEqual([
      { start: 2, end: 4 },
    ])
  })

  test('ハングルの字母の並び (NFD) は 1 つのかたまりにする', () => {
    const text = '가각'.normalize('NFD')
    expect(findHighlightRanges(text, ['각'])).toStrictEqual([
      { start: 2, end: 5 },
    ])
  })

  test('そろえて空の語と、一致しない語は、範囲を返さない', () => {
    expect(findHighlightRanges('会議', [' ', '', '資料'])).toStrictEqual([])
    expect(findHighlightRanges('', ['a'])).toStrictEqual([])
    // 語の前後の空白は除く
    expect(partsOf('定例会議', [' 会議 '])).toStrictEqual(['会議'])
  })
})
