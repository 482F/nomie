import type { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { Commands } from '../../../../helper/generated-convergence.ts'
import { channelCommands } from './channel.ts'
import { fileCommands } from './file.ts'
import { messageCommands } from './message.ts'
import { tagCommands } from './tag.ts'
import { userCommands } from './user.ts'

/**
 * ビルトインのプラグインの、操作の列の自動生成に使う commands。キーはプラグインの名前で、`builtinPluginDefs` のキーと過不足なく揃える
 * (足りない名前も余分な名前も型エラーになる)
 */
export const builtinCommands = {
  tag: tagCommands,
  message: messageCommands,
  user: userCommands,
  file: fileCommands,
  channel: channelCommands,
} satisfies { [name in keyof typeof builtinPluginDefs]: Commands<any> }
