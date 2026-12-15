/*
 * タグの名前と表示名の規則と、入力を規則の形に変える関数。core (operation の関数・allow) と画面 (投稿欄) が使う。規則の定義はこの 1 か所
 *
 * - 名前: 同じタグを見分ける形。タグ ID は `tag:` + 名前。大文字と小文字を区別せず、空白を含まない (入力の空白は `-` にする)
 * - 表示名: 画面に出す形。大文字・小文字と空白を保つ
 *
 * 変換 (normalize) は Unicode の版で結果が変わりうるので、受信した operation の allow は、版によらない部分 (isWellFormed) だけを検査する
 */
import { tags, type Tag } from './table.ts'

/** `toUpperCase()` してから `toLowerCase()` することを、変わらなくなるまで繰り返す (`ẞ` → `ß` → `ss` は 1 回では止まらない) */
function foldCase(input: string) {
  let current = input
  for (;;) {
    const next = current.toUpperCase().toLowerCase()
    if (next === current) {
      return current
    }
    current = next
  }
}

/** 空白を U+0020 にし、先頭に続く U+0020 と `#` を除き、U+0020 の続きを 1 つにし、後ろの U+0020 を除く */
function normalizeSpaces(input: string) {
  return input
    .replace(/\s/gu, ' ')
    .replace(/^[ #]+/u, '')
    .replace(/ +/gu, ' ')
    .replace(/ $/u, '')
}

/** 書式の文字と、空白でない制御文字 (タブや改行は空白として扱う) */
const formatOrControl = /\p{Cf}|(?!\s)\p{Cc}/gu

/**
 * 入力をタグの名前の形にする。結果は空文字列か、isValidTagName に合う。
 * 文字を除くのを NFKC より先にするのは、除いた後に結合の文字が前の文字と並んで NFKC の形でなくなるのを避けるため。
 * 空白と `#` の扱いを NFKC の後にするのは、全角の `＃`・全角の空白や NFKC が作る空白を、`#` と U+0020 にしてから扱うため
 */
export function normalizeTagName(input: string): string {
  const folded = foldCase(
    input.replace(formatOrControl, '').normalize('NFKC')
  ).normalize('NFKC')
  return normalizeSpaces(folded).replaceAll(' ', '-')
}

/**
 * 名前の規則のうち、Unicode の版によらない部分 (受信した saveTag の allow が検査する)。
 * 空でない、U+0000〜U+0020 と U+007F〜U+009F を含まない、`#` で始まらない
 */
export function isWellFormedTagName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name !== '' &&
    !/[\u0000- \u007f-\u009f]/u.test(name) &&
    !name.startsWith('#')
  )
}

/** 名前の規則に合うか。変換はしない (変換は画面の役目) */
export function isValidTagName(name: unknown): name is string {
  return (
    isWellFormedTagName(name) &&
    !/[\p{Cc}\p{Cf}\s]/u.test(name) &&
    normalizeTagName(name) === name
  )
}

/** 名前の規則に合わなければ例外を投げる */
export function assertValidTagName(name: string) {
  if (!isValidTagName(name)) {
    throw new Error(`invalid tag name: ${JSON.stringify(name)}`)
  }
}

/** タグ ID の前に付ける印。record の ID は文字列で record を指すので、人が決める ID を持つ別の record と重ならないようにする */
export const tagIdPrefix = 'tag:'

/** 名前のタグの ID (`tag:` + 名前)。名前が規則に合わなければ例外を投げる。タグ ID を作るのはこの 1 か所 */
export function tagIdOf(name: string): Tag['id'] {
  assertValidTagName(name)
  return tags.columns.id.as(`${tagIdPrefix}${name}`)
}

/** 検査をせずに、名前から引くタグ ID を組み立てる (手元にあるタグを引く口。規則の検査は Unicode の版で変わりうるので、引くときは検査しない) */
export function tagIdForLookup(name: string): Tag['id'] {
  return tags.columns.id.as(`${tagIdPrefix}${name}`)
}

/** 表示名で保つ書式の文字: ゼロ幅非接合子・ゼロ幅接合子 (組み合わせの絵文字)・タグ文字 (地域の旗) */
const keptFormat = /[‌‍\u{e0020}-\u{e007f}]/u
/** 向きを変える書式の文字 (表示をすり替えられるので表示名に入れない) */
const bidiControl = /[؜‎‏‪-‮⁦-⁩]/u

/**
 * 入力をタグの表示名の形にする。結果は空文字列か、isValidTagDisplayName に合う。
 * 大文字と小文字は変えない。全角の英数字と記号 (U+FF01〜U+FF5E) だけを半角にし、ほかは NFKC を掛けない (`㍿`・`①` などは残す)
 */
export function normalizeTagDisplayName(input: string): string {
  const cleaned = input
    .replace(/\p{Cf}/gu, (c) => (keptFormat.test(c) ? c : ''))
    .replace(/(?!\s)\p{Cc}/gu, '')
    .replace(/[！-～]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .normalize('NFC')
  return normalizeSpaces(cleaned)
}

/**
 * 表示名の規則のうち、Unicode の版によらない部分 (受信した initDisplayName と rename の allow が検査する)。
 * 空でない、U+0000〜U+001F と U+007F〜U+009F と向きを変える書式の文字を含まない、`#` と U+0020 で始まらない、U+0020 で終わらない、U+0020 が 2 つ続かない
 */
export function isWellFormedTagDisplayName(
  displayName: unknown
): displayName is string {
  return (
    typeof displayName === 'string' &&
    displayName !== '' &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(displayName) &&
    !bidiControl.test(displayName) &&
    !/^[# ]| $| {2}/u.test(displayName)
  )
}

/** 表示名の規則に合うか */
export function isValidTagDisplayName(
  displayName: unknown
): displayName is string {
  return (
    isWellFormedTagDisplayName(displayName) &&
    normalizeTagDisplayName(displayName) === displayName
  )
}

/** 表示名の規則に合わなければ例外を投げる */
export function assertValidTagDisplayName(displayName: string) {
  if (!isValidTagDisplayName(displayName)) {
    throw new Error(`invalid tag display name: ${JSON.stringify(displayName)}`)
  }
}

/** 名前でタグを付けるときの入力 (投稿欄が 1 つのタグを確定して作る形) */
export type TagInput = { name: string; displayName: string }

/** 入力の文字列を、名前と表示名の組にする。名前が空になれば null (付けない) */
export function toTagInput(input: string): TagInput | null {
  const name = normalizeTagName(input)
  if (name === '') {
    return null
  }
  const displayName = normalizeTagDisplayName(input)
  // 名前が空でなければ表示名も空でないが、念のため名前で補う
  return { name, displayName: displayName === '' ? name : displayName }
}
