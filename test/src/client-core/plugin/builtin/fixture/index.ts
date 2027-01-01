import type { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { Fixture } from '../../../../helper/convergence.ts'
import { channelFixture } from './channel.ts'
import { fileFixture } from './file.ts'
import { messageFixture } from './message.ts'
import { tagFixture } from './tag.ts'
import { userFixture } from './user.ts'

/**
 * ビルトインのプラグインの、収束のテストの fixture。キーはプラグインの名前で、`builtinPluginDefs` のキーと過不足なく揃える
 * (足りない名前も余分な名前も型エラーになる)。索引の提供者は operation を持たないので fixture を持たない
 */
export const builtinFixtures = {
  tag: tagFixture,
  message: messageFixture,
  user: userFixture,
  file: fileFixture,
  channel: channelFixture,
} satisfies { [name in keyof typeof builtinPluginDefs]: Fixture<any> }
