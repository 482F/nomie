/*
 * ユーザの handle の規則。本体 (ログイン中のユーザ・operation のログ) と画面 (ログインのダイアログ) が使うので、
 * 画面の側が import できる module (eslint.config.ts の uiCoreModules) として、本体の側の module から分けて置く
 */

/**
 * ユーザの handle の規則。ASCII の小文字・数字で始まり、小文字・数字・`_`・`-` が続く、1 文字以上 32 文字以下。
 * 日本語の本文の中のメンション (`@alice`) の終わりを決められるよう、ASCII に限る
 */
export const handlePattern = /^[a-z0-9][a-z0-9_-]{0,31}$/

/** handle の規則に合うか。大文字を小文字に変えるなどの正規化はしない (変換は画面の役目) */
export function isValidHandle(handle: string): boolean {
  return typeof handle === 'string' && handlePattern.test(handle)
}

/**
 * handle か null が規則に合わなければ例外を投げる。
 * ログイン中のユーザの設定と、operationLog の手元の operation の記録が使う (どちらも「null か規則に合う handle」を守る)
 */
export function assertValidUser(user: string | null) {
  if (user !== null && !isValidHandle(user)) {
    throw new Error(`invalid handle: ${JSON.stringify(user)}`)
  }
}
