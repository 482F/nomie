import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { defineUi } from '../define-ui.ts'

/** note の UI プラグインの宣言 (1 件の message を読み書きする画面。`id` は message の ID) */
export const noteUi = defineUi()
  .name('note')
  .plugins({ message: messagePluginDef, tag: tagPluginDef })
  .screens({ view: { params: ['id'] } })
  .define()
