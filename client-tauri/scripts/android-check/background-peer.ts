// android-background.mjs の相手 (node)。中継サーバのワークスペースに入って投稿し、止められるまでつないだままにする
// (中継サーバは保存しないので、Android の本体が同期する間、相手がつながっている必要がある)。
// test/ を cwd にして `node --input-type=module-typescript -e` で流す (client-core と test の helper を解決するため)
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { setupFileTerminal } from './src/helper/terminal.ts'

const settings = JSON.parse(process.env.PEER_SETTINGS ?? '')
const text = process.env.PEER_TEXT ?? ''
const peer = await setupFileTerminal({})
const { plugins } = await peer.terminal.open(settings, {
  message: messagePluginDef,
})
await plugins.message.operator.post(text, [], null)
console.log('peer posted')
setInterval(() => {}, 1 << 30)
