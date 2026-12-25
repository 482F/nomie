import { Channel, invoke } from '@tauri-apps/api/core'
import { startHost, type ToHost } from './host-runner.ts'

/*
 * Tauri の PC 版の、データのフォルダの見えない本体のウィンドウのページ (change tauri-data-folder の design の Decision 3・4)。
 * 本体の Worker を作り (`host-runner.ts`)、画面の通り道を Rust の中継で取り次ぐ。
 * ページの main thread は隠したウィンドウでは間引かれる (Linux の WebKitGTK で 2 秒の間隔に) ので、ここは取り次ぐだけにして、重い処理は Worker に置く
 */

async function main() {
  const host = await startHost({
    send: (generation, to, text) =>
      invoke('relay_send_host', { generation, to, text }),
  })
  const channel = new Channel<ToHost>()
  channel.onmessage = (message) => host.deliver(message)
  await invoke('relay_connect_host', { generation: host.generation, channel })
}

main().catch((error: unknown) => {
  console.error('failed to start the host page', error)
})
