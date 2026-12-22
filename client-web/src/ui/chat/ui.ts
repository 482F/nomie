import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { defineUi } from '../define-ui.ts'

/**
 * chat の UI プラグインの宣言 (使う core のプラグインと画面)。
 * 画面 timeline の `q` は一覧の検索、`at` はその件の位置で開く message の ID (空ならふつうに開く)
 */
export const chatUi = defineUi()
  .name('chat')
  .plugins({ message: messagePluginDef, tag: tagPluginDef })
  .screens({ timeline: { params: ['q', 'at'] } })
  .define()

/**
 * message の一覧の q (`@type:<テーブル定義の名前>`)。timeline の判定・既定の画面・note の「会話の中で見る」が使う
 * (検索の実行器に置き換えるときに、直す箇所をここから辿れるように 1 つにする)
 */
export const messagesQuery = `@type:${messages.name}`
