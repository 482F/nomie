import {
  createMemoryHistory,
  type RouterHistory,
  routeLocationKey,
  routerKey,
  routerViewLocationKey,
  START_LOCATION,
  viewDepthKey,
  type Router,
} from 'vue-router'
import { provide, shallowReactive } from 'vue'
import { createShellRouter } from '../router.ts'

/*
 * タブごとの router (試作 tab-ui)。外枠の部品は useRoute・useRouter・RouterLink・RouterView を inject で使うので、
 * タブの部品の setup でアプリに入れた router の代わりを provide すれば、部品を変えずにタブごとの位置を持てる。
 * 履歴はメモリに持ち、link の href は hash の形 (`#/w/...`) にする (アプリの router の href と同じ形で、新しいタブで開く口が拾えるように)
 */

/** メモリの履歴を包み、今の位置の番号 (戻れるか) を読めるようにしたもの */
export type TabHistory = RouterHistory & { canGoBack(): boolean }

export function createTabHistory(): TabHistory {
  const inner = createMemoryHistory('#')
  let index = 0
  let length = 1
  return {
    get location() {
      return inner.location
    },
    get state() {
      return inner.state
    },
    get base() {
      return inner.base
    },
    push(to, state) {
      inner.push(to, state)
      index += 1
      length = index + 1
    },
    replace(to, state) {
      inner.replace(to, state)
    },
    go(delta, triggerListeners) {
      index = Math.max(0, Math.min(index + delta, length - 1))
      inner.go(delta, triggerListeners)
    },
    listen: (callback) => inner.listen(callback),
    createHref: (location) => inner.createHref(location),
    destroy: () => inner.destroy(),
    canGoBack: () => index > 0,
  }
}

/** タブの router を作る (まだどこにも移っていない) */
export function createTabRouter(history: TabHistory): Router {
  return createShellRouter(history)
}

/**
 * タブの router を、この部品より下の木に渡す (部品の setup で呼ぶ)。
 * アプリに入れた router の `install` が渡すものと同じ 3 つと、RouterView の深さ (タブの中の最初の RouterView を一番外にする)
 */
export function provideTabRouter(router: Router) {
  const reactiveRoute = {} as Record<string, unknown>
  for (const key of Object.keys(START_LOCATION)) {
    Object.defineProperty(reactiveRoute, key, {
      get: () =>
        (router.currentRoute.value as unknown as Record<string, unknown>)[key],
      enumerable: true,
    })
  }
  provide(routerKey, router)
  provide(routeLocationKey, shallowReactive(reactiveRoute) as never)
  provide(routerViewLocationKey, router.currentRoute)
  provide(viewDepthKey, 0)
}
