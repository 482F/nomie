import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  useHandleStatus,
  type HandleStatus,
} from '@nomie/client-web/src/workspace/use-workspace.ts'
import { afterEach, describe, expect, test } from 'vitest'
import {
  defineComponent,
  shallowRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'
import {
  setupTerminal,
  unreachableServerUrl,
  unreachableSettings,
} from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup() {
  const setup = await setupTerminal()
  disposes.push(setup.dispose)
  return setup
}

const tagDefs = { tag: tagPluginDef }

/** 部品で `useHandleStatus(handle)` を呼び、状態の ref を返す */
function mountStatus(handle: MaybeRefOrGetter<WorkspaceHandle | null>) {
  let status: Readonly<ShallowRef<HandleStatus>> | undefined
  const Root = defineComponent({
    setup() {
      status = useHandleStatus(handle)
      return () => null
    },
  })
  const mounted = mountComponent(Root)
  disposes.push(mounted.unmount)
  return {
    ...mounted,
    get status() {
      return status!
    },
  }
}

/** 足したリスナと外したリスナを数えるハンドル */
function countListeners(handle: WorkspaceHandle) {
  const counts = { added: 0, aborted: 0 }
  const counted: WorkspaceHandle = {
    ...handle,
    addEventListener: ((
      ...args: Parameters<typeof handle.addEventListener>
    ) => {
      counts.added++
      const listener = handle.addEventListener(...args)
      return {
        ...listener,
        abort() {
          counts.aborted++
          listener.abort()
        },
      }
      // 型引数で絞る元の関数の型には、そのままでは当てられない
    }) as unknown as typeof handle.addEventListener,
  }
  return { counted, counts }
}

/** ハンドルの userChanged を待つ */
function nextUserChanged(handle: WorkspaceHandle) {
  return new Promise<void>((resolve) => {
    const { abort } = handle.addEventListener('userChanged', () => {
      abort()
      resolve()
    })
  })
}

describe('ハンドルのユーザと接続の状態を Vue の状態にする', () => {
  test('部品を作った時点のユーザと接続の状態を持ち、ログイン・ログアウトで更新する', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const { status, errors } = mountStatus(handle)
    expect(errors).toEqual([])
    expect(status.value).toEqual({
      user: null,
      connection: handle.getConnection(),
    })

    const changed = nextUserChanged(handle)
    await handle.login('alice', 'Alice')
    await changed
    expect(status.value.user).toBe('alice')

    const loggedOut = nextUserChanged(handle)
    await handle.logout()
    await loggedOut
    expect(status.value.user).toBe(null)
  })

  test('接続の状態が変わると更新する', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const { status } = mountStatus(handle)
    const seen: (string | undefined)[] = []
    const { abort } = handle.addEventListener('connectionChanged', () => {
      seen.push(status.value.connection?.status)
    })
    disposes.push(abort)

    await terminal.remove(handle.id)

    // 外すと閉じたになる (到達できないサーバなので、それまでの状態は接続中か失敗)
    expect(seen.at(-1)).toBe('closed')
    expect(status.value.connection).toEqual({ status: 'closed' })
    expect(handle.serverUrl).toBe(unreachableServerUrl)
  })

  test('ハンドルが null なら、ユーザと接続の状態はともに null', () => {
    const { status } = mountStatus(null)
    expect(status.value).toEqual({ user: null, connection: null })
  })

  test('渡した ref のハンドルが替わると付け替え、前のハンドルの変化では更新しない', async () => {
    const { terminal } = await setup()
    const first = await terminal.open(unreachableSettings('a'), tagDefs)
    const second = await terminal.open(unreachableSettings('b'), tagDefs)
    const loggedIn = nextUserChanged(second.handle)
    await second.handle.login('bob', 'Bob')
    await loggedIn
    const { counted, counts } = countListeners(first.handle)
    const current = shallowRef<WorkspaceHandle | null>(counted)
    const { status } = mountStatus(current)
    expect(counts.added).toBeGreaterThan(0)

    current.value = second.handle
    expect(status.value.user).toBe('bob')
    expect(counts.aborted).toBe(counts.added)

    const changed = nextUserChanged(first.handle)
    await first.handle.login('alice', 'Alice')
    await changed
    expect(status.value.user).toBe('bob')

    current.value = null
    expect(status.value).toEqual({ user: null, connection: null })
  })

  test('部品が外れると、ハンドルに足したリスナを外す', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const { counted, counts } = countListeners(handle)
    const { status, unmount } = mountStatus(counted)
    expect(counts.added).toBeGreaterThan(0)
    const before = status.value

    unmount()
    const changed = nextUserChanged(handle)
    await handle.login('alice', 'Alice')
    await changed

    expect(counts.aborted).toBe(counts.added)
    expect(status.value).toBe(before)
  })
})
