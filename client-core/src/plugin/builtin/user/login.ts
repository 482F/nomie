import { isValidHandle, type CurrentUser } from '../../../current-user.ts'
import type { ExposedFace, LoadedPluginOf } from '../../type.ts'
import type { userPluginDef } from './index.ts'

/** ログインに要る user プラグインの公開面 */
export type LoginUserFace = Pick<
  ExposedFace<LoadedPluginOf<typeof userPluginDef>>,
  'operator' | 'core'
>

/**
 * handle でログインする。handle が規則に合わなければ、何も変えずに reject する。
 * ログイン中のユーザを handle にし、一覧に無ければ `register(handle, displayName)` を出す
 * (`register` の allow はログイン中のユーザと handle を比べるので、先に設定する)。
 * 登録済みなら表示名は変えない。`register` が失敗したら、ログイン中のユーザを前の値に戻して reject する
 * (`changed` は handle へ・前の値への 2 回出る)。
 *
 * ログイン中のユーザの部品は operationLog より先に用意するので、部品のメソッドにせず、部品と公開面を受け取る関数にする。
 * ログアウトは `currentUser.set(null)`
 *
 * @param displayName 新しく登録するときの表示名
 * @returns 新しく登録したか
 */
export async function login(
  { currentUser, user }: { currentUser: CurrentUser; user: LoginUserFace },
  handle: string,
  displayName = ''
): Promise<{ registered: boolean }> {
  if (!isValidHandle(handle)) {
    throw new Error(`invalid handle: ${JSON.stringify(handle)}`)
  }
  const previous = currentUser.get()
  currentUser.set(handle)
  try {
    // 別の端末で登録済みでも、一覧が届く前なら register を出す。先勝ちで同じユーザに併合される
    if (await user.core.getUser(handle)) {
      return { registered: false }
    }
    await user.operator.register(handle, displayName)
    return { registered: true }
  } catch (error) {
    currentUser.set(previous)
    throw error
  }
}
