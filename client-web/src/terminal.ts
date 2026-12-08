import { connectTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { connectHost } from './host.ts'

/**
 * 画面の側の端末の層。同じページの MessageChannel の片方を本体につなぎ、もう片方の向こうから使う。
 * 画面はこれだけを使う (本体の側の部品を直接使わない)
 */
export const terminal = (() => {
  const { port1, port2 } = new MessageChannel()
  connectHost(port1)
  return connectTerminal(port2)
})()
