import {
  authorOf,
  InvalidPluginError,
} from '@nomie/client-core/user-plugin/manifest.ts'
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

/** 値が UI プラグイン (名前・組・画面の部品) の形か */
function isUiPlugin(value: unknown): value is UiPlugin {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { name, plugins, components } = value as { [key in string]?: unknown }
  return (
    typeof name === 'string' &&
    typeof plugins === 'object' &&
    plugins !== null &&
    typeof components === 'object' &&
    components !== null
  )
}

/**
 * 写しの ui の入口の `uiPlugins` を、UI プラグインの配列として読む。形が違えば InvalidPluginError
 */
export function uiPluginsOf(module: {
  [name in string]?: unknown
}): UiPlugin[] {
  const plugins = module['uiPlugins']
  if (!Array.isArray(plugins) || !plugins.every(isUiPlugin)) {
    throw new InvalidPluginError(
      "the ui entry must export 'uiPlugins', an array of UI plugins made by defineUi of @nomie/ui-api"
    )
  }
  return plugins
}

/**
 * 写し (`copyName` は `<作者>.<名前>`) の UI プラグインを登録に加える (change user-plugins の spec の ui-plugin の「登録」)。
 * どれかの名前が写しの作者の `<作者>.<名前>` でないか (空と予約語もこれで断る)、登録か写しの中で重なれば、1 つも加えずに InvalidPluginError
 */
export function addCopyUiPlugins(
  registry: Map<string, UiPlugin>,
  copyName: string,
  plugins: readonly UiPlugin[]
): void {
  const author = authorOf(copyName)
  const names = new Set<string>()
  for (const plugin of plugins) {
    if (authorOf(plugin.name) !== author) {
      throw new InvalidPluginError(
        `the UI plugin ${JSON.stringify(plugin.name)} of ${copyName} must be named ${author}.<name>`
      )
    }
    if (registry.has(plugin.name) || names.has(plugin.name)) {
      throw new InvalidPluginError(
        `the name of a UI plugin is duplicated: ${plugin.name}`
      )
    }
    names.add(plugin.name)
  }
  for (const plugin of plugins) {
    registry.set(plugin.name, plugin)
  }
}

const registry = new Map(registerUiPlugins([chatUiPlugin, noteUiPlugin]))

/** 外枠の UI プラグインの登録 (ビルトインと、mount の前に `addUserUiPlugins` で加えた写しのもの) */
export const uiPlugins: ReadonlyMap<string, UiPlugin> = registry

/** 写しの UI プラグインを外枠の登録に加える。mount の前にだけ呼ぶ (main.ts。登録は reactive でない) */
export function addUserUiPlugins(
  copyName: string,
  plugins: readonly UiPlugin[]
): void {
  addCopyUiPlugins(registry, copyName, plugins)
}

/** 既定の画面 (`#/w/<server>/<ws>` はここに置き換える。一覧の項目の link もここに移る) */
export const defaultScreen: ScreenTarget = chatUi.target('timeline', {
  q: messagesQuery,
  at: '',
})

/** チャンネルの一覧の画面 (外枠の画面の link に出す。change channels) */
export const channelsScreen: ScreenTarget = chatUi.target('channels', {})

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
