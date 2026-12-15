import { createRouter, type RouterHistory } from 'vue-router'
import HomePage from './HomePage.vue'
import NotFoundPage from './NotFoundPage.vue'
import WorkspacePage from './WorkspacePage.vue'
import { defaultScreen } from './ui-plugins.ts'
import { routeNames, screenLocation } from './url.ts'

/**
 * 外枠の router (architecture.md の「ルーティングと URL」)。アプリは hash history で作る (テストも同じ)。
 * `/w/:server/:ws` は既定の画面に置き換える (履歴の項目を増やさない)
 */
export function createShellRouter(history: RouterHistory) {
  return createRouter({
    history,
    routes: [
      { path: '/', name: routeNames.home, component: HomePage },
      {
        path: '/w/:server/:ws',
        redirect: (to) =>
          screenLocation(
            String(to.params.server),
            String(to.params.ws),
            defaultScreen
          ),
      },
      {
        path: '/w/:server/:ws/:ui/:screen',
        name: routeNames.screen,
        component: WorkspacePage,
      },
      {
        path: '/:pathMatch(.*)*',
        name: routeNames.notFound,
        component: NotFoundPage,
      },
    ],
  })
}
