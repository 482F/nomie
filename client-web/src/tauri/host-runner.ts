import { invoke } from '@tauri-apps/api/core'
import {
  decideHostStart,
  registrationSecretName,
} from '@nomie/client-core/host-start.ts'

/*
 * Tauri 版の本体の Worker (`host-side/tauri-host.ts`) を作り、Worker の頼む Rust のコマンドに世代を足して呼ぶ
 * (change tauri-data-folder の design の Decision 3・4・8)。
 * PC 版は見えない本体のウィンドウのページ (`host-page.ts`) が、Android 版は 1 つのウィンドウのページ (`ui-terminal.ts`) が使う。
 * 画面への送り方は呼ぶ側が決める (PC は Rust の中継、Android は同じページの中)
 */

/** Android の 1 つのウィンドウのラベル (Rust の `MOBILE_LABEL`) */
export const MOBILE_LABEL = 'main'

/** 本体に届く、画面の通り道の知らせ */
export type ToHost =
  | { t: 'open'; ui: string }
  | { t: 'msg'; ui: string; p: string }
  | { t: 'closed'; ui: string }
  | { t: 'close' }

type FromWorker =
  | 'started'
  | { kind: 'call'; id: number; cmd: string; args: object }
  | { kind: 'send'; to: string; text: string }
  | { kind: 'closed' }

/** 画面への送り方 */
export type HostRelay = {
  /** 画面 `to` に送る。前の送信の決着を待ってから呼ぶ */
  send(generation: number, to: string, text: string): Promise<unknown>
}

/** 世代を受け取って本体の Worker を作る。返す `deliver` で画面の通り道の知らせを Worker に渡す */
export async function startHost(relay: HostRelay) {
  // 世代を受け取る (前の世代があれば Rust が終える)
  const hello = await invoke<{ generation: number; reassign: string[] }>(
    'host_hello'
  )
  const generation = hello.generation
  const start = await decideHostStart({
    tauri: true,
    android: /Android/.test(navigator.userAgent),
    invokeDeviceMark: () => invoke('device_mark'),
    invokeSecret: () =>
      invoke('secret_get_or_create', { name: registrationSecretName }),
    // Tauri 版はユーザーのプラグインの写しを持たない (change user-plugins)
    userPlugins: false,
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
          .then(() => relay.send(generation, data.to, data.text))
          .catch((error: unknown) => {
            console.warn('failed to relay to a window', error)
          })
        return
      case 'closed':
        void sending.then(() => invoke('host_closed', { generation }))
        return
    }
  })
  return {
    generation,
    deliver(message: ToHost) {
      if (message.t === 'close') {
        worker.postMessage({ kind: 'close' })
      } else {
        worker.postMessage({ kind: 'relay', ...message })
      }
    },
  }
}
