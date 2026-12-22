/*
 * `contains` (部分一致) の値の長さの境。実行器 (search.ts) と、画面の「時間がかかりうる」の判定 (query-language.ts) が同じ境を使う。
 * 画面に実行器を持ち込まないために、独立したファイルに置く
 */

/** 全文索引 (trigram) が `MATCH` で引ける、語の符号位置の数の下限 */
const minIndexedContainsLength = 3

/**
 * `contains` の値を、列の全文索引で引けるか (全文索引のある列で、値が 3 符号位置以上)。3 文字の境はここだけで決める
 * (実行器の文の形と、画面の「時間がかかりうる」の判定が同じ境を使う)
 */
export function isIndexedContainsValue(value: string): boolean {
  return minIndexedContainsLength <= [...value].length
}
