import { channelPluginDef } from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { isValidTagName } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { formatQuery } from '@nomie/client-core/query-language.ts'
import { defineUi } from '../define-ui.ts'

/**
 * chat の UI プラグインの宣言 (使う core のプラグインと画面)。
 * 画面 timeline の `q` は一覧の検索の文字列 (client-core の query-language)、`at` はその件の位置で開く件 (`<type>/<id>`。空ならふつうに開く)。
 * チャンネルの画面 (change channels): `channels` は一覧、`channel` の `id` はチャンネルの ID (`at` は timeline と同じ)、
 * `channelSettings` の `id` は変えるチャンネルの ID (空なら作る)、`q` は作るときの query の初期値
 */
export const chatUi = defineUi()
  .name('chat')
  .plugins({
    message: messagePluginDef,
    tag: tagPluginDef,
    channel: channelPluginDef,
  })
  .screens({
    timeline: { params: ['q', 'at'] },
    channels: { params: [] },
    channel: { params: ['id', 'at'] },
    channelSettings: { params: ['id', 'q'] },
  })
  .define()

/** message の一覧の q (`@type:<テーブル定義の名前>`)。既定の画面・投稿欄を出すかの判定・note の「会話の中で見る」が使う */
export const messagesQuery = formatQuery({
  kind: 'prefix',
  prefix: 'type',
  value: messages.name,
})

/**
 * そのタグだけを探す q。名前が今の規則に合わないタグ (Unicode の版の違う端末や、規則を守らない端末から受信したもの) は null
 * (文字列で指すと別の名前になる。`formatQuery` は例外を投げるので、描画の中で呼ぶ前にここで分ける)
 */
export function tagQuery(name: string): string | null {
  return isValidTagName(name) ? formatQuery({ kind: 'tag', name }) : null
}
