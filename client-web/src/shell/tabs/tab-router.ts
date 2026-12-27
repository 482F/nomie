import {
  createMemoryHistory,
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

/** タブの router を作る (まだどこにも移っていない。`startTabRouter` で最初の位置に移す) */
export function createTabRouter(): Router {
  return createShellRouter(createMemoryHistory('#'))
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
