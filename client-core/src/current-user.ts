import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'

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

/**
 * この端末でログイン中のユーザ (handle か null)。ワークスペースの DI スコープごとに 1 つ持ち、ワークスペース DB には保存しない。
 * null はログインしていないこと (ログアウト) を表す。
 * pluginRuntime は、公開面の operator と `can` を呼んだ時点のこの値を、手元で作る operation の user と許可の判定に使う。
 * 値は「null か規則に合う handle」に限る (operationLog の記録も同じ検査をする)
 */
export const currentUserI = di.defineInjectable({
  adapt({}, { initial }: { initial: string | null }) {
    let user = initial
    const events = createTypedEventTarget<{
      /** 今の値が変わった。`set` の中で同期的に出す。同じ値を設定したときは出さない */
      changed: { user: string | null; previous: string | null }
    }>()

    return {
      addEventListener: events.addEventListener,
      /** 今の値 */
      get(): string | null {
        return user
      },
      /**
       * 値を handle か null (ログアウト) に設定する。
       * 規則に合わない handle は例外を投げ、値も event も変えない。今と同じ値なら何もしない
       */
      set(next: string | null): void {
        assertValidUser(next)
        if (next === user) {
          return
        }
        const previous = user
        user = next
        events.dispatchEvent('changed', { detail: { user: next, previous } })
      },
    }
  },
})

export type CurrentUser = ExtractAnnotatedPropTypes<
  typeof currentUserI
>['instance']

/**
 * @param options.initial 初期値。省略すると null。規則に合わなければ用意が失敗する
 * (永続化した値の読み出しは端末の層の役目)
 */
export const initCurrentUser = currentUserI.register({
  createInternal({}, { initial = null }: { initial?: string | null } = {}) {
    assertValidUser(initial)
    return { initial }
  },
})
