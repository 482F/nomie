import type { UiPlugin } from '../ui/define-ui.ts'
import { messageUiPlugin } from '../ui/message/index.ts'
import { messageUi } from '../ui/message/ui.ts'
import type { ScreenTarget } from './url.ts'

/*
 * 外枠に登録する UI プラグインの一覧と、既定の画面 (architecture.md の「UI 側のプラグインと描画用プラグイン」)。
 * URL の `<UI プラグイン>/<画面>` は、ここの登録から部品を選ぶ (ScreenHost.vue)
 */

/** 1 件へのリンク `r/<type>/<id>` に使う、UI プラグインの名前にできない区間 */
const reservedNames: ReadonlySet<string> = new Set(['r'])

/** UI プラグインの一覧から、名前で引く登録を作る。名前が空・予約語・重なりなら例外 */
export function registerUiPlugins(
  plugins: readonly UiPlugin[]
): ReadonlyMap<string, UiPlugin> {
  const registry = new Map<string, UiPlugin>()
  for (const plugin of plugins) {
    if (plugin.name === '') {
      throw new Error('the name of a UI plugin is empty')
    }
    if (reservedNames.has(plugin.name)) {
      throw new Error(`the name of a UI plugin is reserved: ${plugin.name}`)
    }
    if (registry.has(plugin.name)) {
      throw new Error(`the name of a UI plugin is duplicated: ${plugin.name}`)
    }
    registry.set(plugin.name, plugin)
  }
  return registry
}

/** 外枠の UI プラグインの登録 */
export const uiPlugins = registerUiPlugins([messageUiPlugin])

/** 既定の画面 (`#/w/<server>/<ws>` はここに置き換える。一覧の項目の link もここに移る) */
export const defaultScreen: ScreenTarget = messageUi.target('timeline', {
  q: '@type:messages',
})
