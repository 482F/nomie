import { createRouter, type RouterHistory } from 'vue-router'
import HomePage from './HomePage.vue'
import NotFoundPage from './NotFoundPage.vue'
import PluginsPage from './PluginsPage.vue'
import WorkspacePage from './WorkspacePage.vue'
import { defaultScreen, findRecordScreen } from './ui-plugins.ts'
import { routeNames, screenLocation } from './url.ts'

/**
 * 外枠の router (architecture.md の「ルーティングと URL」)。アプリは hash history で作る (テストも同じ)。
 * `/w/:server/:ws` は既定の画面に、`/w/:server/:ws/r/:type/:id` は type の 1 件の画面に置き換える (履歴の項目を増やさない)
 */
export function createShellRouter(history: RouterHistory) {
  return createRouter({
    history,
    routes: [
      { path: '/', name: routeNames.home, component: HomePage },
      { path: '/plugins', name: routeNames.plugins, component: PluginsPage },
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
        // 1 件へのリンク。type ごとの画面の表の行き先に置き換え、表に無い type は「この画面はありません」
        path: '/w/:server/:ws/r/:type/:id',
        name: routeNames.record,
        redirect: (to) => {
          const screen = findRecordScreen(String(to.params.type))
          if (!screen) {
            return {
              name: routeNames.notFound,
              params: { pathMatch: to.path.split('/').slice(1) },
            }
          }
          return screenLocation(
            String(to.params.server),
            String(to.params.ws),
            screen(String(to.params.id))
          )
        },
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
