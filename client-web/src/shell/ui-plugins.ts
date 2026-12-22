import type { UiPlugin } from '../ui/define-ui.ts'
import { chatUiPlugin } from '../ui/chat/index.ts'
import { chatUi, messagesQuery } from '../ui/chat/ui.ts'
import { noteUiPlugin } from '../ui/note/index.ts'
import { noteUi } from '../ui/note/ui.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { RecordType } from './record-types.ts'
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
export const uiPlugins = registerUiPlugins([chatUiPlugin, noteUiPlugin])

/** 既定の画面 (`#/w/<server>/<ws>` はここに置き換える。一覧の項目の link もここに移る) */
export const defaultScreen: ScreenTarget = chatUi.target('timeline', {
  q: messagesQuery,
  at: '',
})

/** record の ID から、その 1 件を開く画面の行き先を作る関数 */
export type RecordScreen = (id: string) => ScreenTarget

/**
 * 1 件へのリンク `r/<type>/<id>` の置き換え先の表。type は record-types.ts の一覧のテーブル定義の名前で、一覧をちょうど覆う (足りない・余る type は型エラー)
 */
export const recordScreens: { readonly [type in RecordType]: RecordScreen } = {
  [messages.name]: (id) => noteUi.target('view', { id }),
}

/** type の 1 件の画面の行き先を作る関数 (表に無い type なら undefined。type は URL から来るので、Object の prototype の名前を拾わない) */
export function findRecordScreen(type: string): RecordScreen | undefined {
  return recordScreenMap.get(type)
}
const recordScreenMap: ReadonlyMap<string, RecordScreen> = new Map(
  Object.entries(recordScreens)
)
