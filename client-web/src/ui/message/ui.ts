import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { defineUi } from '../define-ui.ts'

/** message の UI プラグインの宣言 (使う core のプラグインと画面) */
export const messageUi = defineUi()
  .name('message')
  .plugins({ message: messagePluginDef, tag: tagPluginDef })
  .screens({ timeline: { params: ['q'] } })
  .define()
