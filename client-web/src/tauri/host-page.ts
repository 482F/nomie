import { Channel, invoke } from '@tauri-apps/api/core'
import {
  decideHostStart,
  registrationSecretName,
} from '@nomie/client-core/host-start.ts'

/*
 * Tauri の PC 版の、データのフォルダの見えない本体のウィンドウのページ (change tauri-data-folder の design の Decision 3・4)。
 * 本体の Worker (`host-side/tauri-host.ts`) を作り、Worker の頼む Rust のコマンドに世代を足して呼び、画面の通り道を取り次ぐ。
 * ページの main thread は隠したウィンドウでは間引かれる (Linux の WebKitGTK で 2 秒の間隔に) ので、ここは取り次ぐだけにして、重い処理は Worker に置く
 */

type ToHost =
  | { t: 'open'; ui: string }
  | { t: 'msg'; ui: string; p: string }
  | { t: 'closed'; ui: string }
  | { t: 'close' }

type FromWorker =
  | 'started'
  | { kind: 'call'; id: number; cmd: string; args: object }
  | { kind: 'send'; to: string; text: string }
  | { kind: 'closed' }

async function main() {
  // 世代を受け取る (前の世代があれば Rust が終える)
  const hello = await invoke<{ generation: number; reassign: string[] }>(
    'host_hello'
  )
  const generation = hello.generation
  const start = await decideHostStart({
    tauri: true,
    android: false,
    invokeDeviceMark: () => invoke('device_mark'),
    invokeSecret: () =>
      invoke('secret_get_or_create', { name: registrationSecretName }),
  })
  const worker = new Worker(
    new URL('../host-side/tauri-host.ts', import.meta.url),
    { type: 'module' }
  )
  worker.postMessage(start)
  worker.postMessage({ kind: 'reassign', folders: hello.reassign })
  worker.addEventListener('error', (event) => {
    console.error(
      'error in the host worker',
      event instanceof ErrorEvent ? event.message : event
    )
  })
  /** 画面への送信は、前の送信の決着を待ってから送る (Rust の非同期のコマンドは、続けて呼ぶと着く順が入れ替わる) */
  let sending: Promise<unknown> = Promise.resolve()
  worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
    if (data === 'started') {
      return
    }
    switch (data.kind) {
      case 'call':
        invoke(data.cmd, { generation, ...data.args }).then(
          (ok) => worker.postMessage({ kind: 'reply', id: data.id, ok }),
          (error: unknown) =>
            worker.postMessage({
              kind: 'reply',
              id: data.id,
              error:
                typeof error === 'object' && error !== null && 'code' in error
                  ? error
                  : { code: 'internal', message: String(error) },
            })
        )
        return
      case 'send':
        sending = sending
          .then(() =>
            invoke('relay_send_host', {
              generation,
              to: data.to,
              text: data.text,
            })
          )
          .catch((error: unknown) => {
            console.warn('failed to relay to a window', error)
          })
        return
      case 'closed':
        void sending.then(() => invoke('host_closed', { generation }))
        return
    }
  })
  const channel = new Channel<ToHost>()
  channel.onmessage = (message) => {
    if (message.t === 'close') {
      worker.postMessage({ kind: 'close' })
    } else {
      worker.postMessage({ kind: 'relay', ...message })
    }
  }
  await invoke('relay_connect_host', { generation, channel })
}

main().catch((error: unknown) => {
  console.error('failed to start the host page', error)
})
