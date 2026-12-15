import { describe, expect, test } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  currentUserI,
  initCurrentUser,
  type CurrentUser,
} from '@nomie/client-core/current-user.ts'
import { handlePattern, isValidHandle } from '@nomie/client-core/handle.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from '../helper/client-core.ts'

/** ログイン中のユーザの部品だけを持つ scope を用意する */
function createCurrentUser(options?: { initial?: string | null }) {
  return new Promise<CurrentUser>((resolve, reject) =>
    di
      .main(
        {
          dependencies: { currentUser: currentUserI },
          init(scope) {
            scope.init(initCurrentUser, options)
          },
        },
        ({ currentUser }) => resolve(currentUser)
      )
      .catch(reject)
  )
}

/** 変化の event を記録する */
function recordChanges(currentUser: CurrentUser) {
  const changes: { user: string | null; previous: string | null }[] = []
  const listener = currentUser.addEventListener('changed', ({ detail }) => {
    changes.push(detail)
  })
  return { changes, abort: listener.abort }
}

describe('handle の規則', () => {
  test('規則に合う handle', () => {
    for (const handle of ['alice', 'a', 'bob_2', 'x-y', '0', 'a'.repeat(32)]) {
      expect(isValidHandle(handle), handle).toBe(true)
    }
    expect(handlePattern.source).toBe('^[a-z0-9][a-z0-9_-]{0,31}$')
  })

  test('規則に合わない handle', () => {
    for (const handle of [
      '',
      'Alice',
      '_alice',
      '-alice',
      'a'.repeat(33),
      'ありす',
      'a b',
      '@alice',
    ]) {
      expect(isValidHandle(handle), handle).toBe(false)
    }
  })

  test('文字列でない値は規則に合わない', () => {
    expect(
      isValidHandle(
        // @ts-expect-error -- handle は string
        0
      )
    ).toBe(false)
  })
})

describe('ログイン中のユーザの取得と設定', () => {
  test('初期値を渡さなければ null', async () => {
    const currentUser = await createCurrentUser()

    expect(assertIsNotAny(currentUser.get()).is<string | null>()).toBeNull()
  })

  test('初期値を渡す', async () => {
    const currentUser = await createCurrentUser({ initial: 'alice' })

    expect(currentUser.get()).toBe('alice')
  })

  test('切り替えとログアウト', async () => {
    const currentUser = await createCurrentUser()

    currentUser.set('alice')
    expect(currentUser.get()).toBe('alice')
    currentUser.set('bob')
    expect(currentUser.get()).toBe('bob')
    currentUser.set(null)
    expect(currentUser.get()).toBeNull()
  })

  test('スコープ (端末) ごとに別の値を持つ', async () => {
    const a = await setupPlugins(builtinPluginDefs)
    const b = await setupPlugins(builtinPluginDefs)

    a.currentUser.set('alice')

    expect(a.currentUser.get()).toBe('alice')
    expect(b.currentUser.get()).toBeNull()
  })

  test('set の引数は handle か null', async () => {
    const currentUser = await createCurrentUser()

    expect(() =>
      currentUser.set(
        // @ts-expect-error -- handle は string
        1
      )
    ).toThrowError('invalid handle: 1')
    expect(currentUser.get()).toBeNull()
  })
})

describe('規則に合わない handle の拒否', () => {
  test('規則に合わない値の設定は例外になり、値も event も変わらない', async () => {
    const currentUser = await createCurrentUser({ initial: 'alice' })
    const { changes } = recordChanges(currentUser)

    expect(() => currentUser.set('Alice')).toThrowError(
      'invalid handle: "Alice"'
    )

    expect(currentUser.get()).toBe('alice')
    expect(changes).toEqual([])
  })

  test('規則に合わない初期値を渡すと、用意が失敗する', async () => {
    await expect(createCurrentUser({ initial: 'Alice' })).rejects.toThrowError(
      expect.objectContaining({
        cause: expect.objectContaining({ message: 'invalid handle: "Alice"' }),
      })
    )
  })
})

describe('ログイン中のユーザの変化の event', () => {
  test('値が変わると、新しい値と前の値の event が 1 回だけ届く', async () => {
    const currentUser = await createCurrentUser()
    const { changes } = recordChanges(currentUser)

    currentUser.set('alice')

    expect(changes).toEqual([{ user: 'alice', previous: null }])
  })

  test('同じ値を設定しても届かない', async () => {
    const currentUser = await createCurrentUser({ initial: 'alice' })
    const { changes } = recordChanges(currentUser)

    currentUser.set('alice')

    expect(changes).toEqual([])
  })

  test('リスナを外すと届かない', async () => {
    const currentUser = await createCurrentUser()
    const { changes, abort } = recordChanges(currentUser)

    abort()
    currentUser.set('alice')

    expect(changes).toEqual([])
  })
})
