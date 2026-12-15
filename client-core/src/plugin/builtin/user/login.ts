import { isValidHandle } from '../../../handle.ts'
import type { CurrentUser } from '../../../current-user.ts'
import type { UserView } from './index.ts'

/** ログインに要るもの */
export type LoginContext = {
  /** ワークスペースのログイン中のユーザ */
  currentUser: CurrentUser
  /** user の core の `getUser` */
  getUser: (handle: string) => Promise<UserView | null>
  /** handle を user にして、user の `register(handle, displayName)` を記録する (plugin-runtime の `operateAs`) */
  registerAs: (handle: string, displayName: string) => Promise<void>
}

/**
 * handle でログインする。handle が規則に合わなければ、何も変えずに reject する。
 * 一覧に無ければ、handle を user にした `register(handle, displayName)` を記録してから、ログイン中のユーザを handle にする
 * (`register` の allow は operation の user と handle を比べる)。登録済みなら、すぐにログイン中のユーザを handle にし、表示名は変えない。
 * `register` が失敗したら、ログイン中のユーザを変えずに reject する (`changed` は出ない)。
 * 登録の途中に他の画面で呼んだ operator は、前のユーザで記録される (ログインが終わるまでは前のユーザのため)。
 *
 * ログイン中のユーザの部品は operationLog より先に用意するので、部品のメソッドにせず、部品と読み書きの口を受け取る関数にする。
 * 呼び出しを 1 つずつ行うのは呼ぶ側 (ハンドル) の役目。ログアウトは `currentUser.set(null)`
 *
 * @param displayName 新しく登録するときの表示名
 * @returns 新しく登録したか
 */
export async function login(
  { currentUser, getUser, registerAs }: LoginContext,
  handle: string,
  displayName: string
): Promise<{ registered: boolean }> {
  if (!isValidHandle(handle)) {
    throw new Error(`invalid handle: ${JSON.stringify(handle)}`)
  }
  // 別の端末で登録済みでも、一覧が届く前なら register を出す。先勝ちで同じユーザに併合される
  const registered = (await getUser(handle)) === null
  if (registered) {
    await registerAs(handle, displayName)
  }
  currentUser.set(handle)
  return { registered }
}
