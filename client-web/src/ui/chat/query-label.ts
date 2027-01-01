import {
  formatQuery,
  type QueryError,
  type QueryErrorReason,
  type QueryTerm,
} from '@nomie/client-core/query-language.ts'

/* 検索の画面が出す文言のうち、検索の文字列から決まるもの */

const reasonLabels: { [reason in QueryErrorReason]: string } = {
  unclosedQuote: '閉じる引用符 (" か \') がありません',
  unpairedParenthesis: '括弧の組がそろっていません',
  missingCondition: '条件がありません',
  emptyValue: '# や : の後に名前がありません',
  needsQuote: 'この文字を含む名前や言葉は " か \' で囲んでください',
  needsSpace: '条件の間を空白で区切ってください',
  invalidEscape: '\\ の後に書けるのは、囲んだ引用符と \\ だけです',
  invalidPrefix: '@ の条件は @名前:値 の形で書いてください',
  reserved:
    '除外の - の直後の - と or、and・not、先頭の ー、記号だけの言葉はまだ使えません。言葉として探すなら " か \' で囲んでください',
  tooComplex: '条件が多すぎます',
}

/** 読めない理由と、読めない所の文字 (文字列の終わりなら文字は無い) */
export function queryErrorLabel(text: string, error: QueryError): string {
  const part = text.slice(error.start, error.end)
  return `${reasonLabels[error.reason]}${part === '' ? '' : ` (「${part}」)`}`
}

/** まだ使えない条件の知らせ */
export function unusableLabel(terms: readonly QueryTerm[]): string {
  return `${terms.map((term) => `「${formatQuery(term)}」`).join('')}での検索はまだ使えません`
}

/** 3 文字に満たない語が多い (`shortQueryWordWarningThreshold` 以上) ときの知らせ。検索は止めない */
export const slowQueryLabel =
  '短い言葉が多いので、検索に時間がかかることがあります'
