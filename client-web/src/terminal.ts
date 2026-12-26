import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  decideHostStart,
  registrationSecretName,
  type HostStart,
} from '@nomie/client-core/host-start.ts'
import { TerminalSetupFailedError } from '@nomie/client-core/errors.ts'
import { connectTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { userPluginsEnabled } from './user-plugins/enabled.ts'

/*
 * 画面の側の端末の層。本体の Worker (`host.ts`) を作り、MessageChannel の片方を渡してつなぐ。
 *
 * 本体の Worker との約束 (本体の側は `host.ts`):
 * - 通り道 (MessagePort) をそのまま message として渡す (transfer する)
 * - 本体の Worker は、一番外のコードの最後の文で `'started'` を送る
 * - Worker を作った直後に、通り道より前の最初のメッセージで起動の引数 (`host-start.ts`。端末の印と登録のパスワードの扱い) を送る
 */

/** 保存領域の持続化を求め、結果をコンソールに出す。結果を待たず、結果によって何も変えない。呼べない環境では呼ばない */
function requestPersistentStorage() {
  if (typeof navigator.storage?.persist !== 'function') {
    return
  }
  navigator.storage.persist().then(
    (persisted) => console.info('persistent storage requested:', persisted),
    // ブラウザでの確認がページの失敗として落ちないよう、console.error にしない
    (e: unknown) => console.warn('failed to request persistent storage', e)
  )
}

/**
 * 本体の Worker を作ってつなぐ。つなぐ処理は、本体の用意の失敗 (境の知らせ) か、
 * 「起動した」の前の Worker の `error` (module の読み込みや評価の失敗) で `TerminalSetupFailedError` になる
 */
async function startHost() {
  requestPersistentStorage()
  let start: HostStart
  try {
    // 端末の印: Tauri の PC 版なら OS の端末の ID のハッシュ。Android とブラウザは呼ばずに固定の値。
    // 登録のパスワード: Tauri なら保管庫の秘密から作った鍵 (読めなければ「使えない」で、アプリは起動する)。ブラウザは平文
    start = await decideHostStart({
      tauri: isTauri(),
      android: /Android/.test(navigator.userAgent),
      invokeDeviceMark: () => invoke('device_mark'),
      invokeSecret: () =>
        invoke('secret_get_or_create', { name: registrationSecretName }),
      userPlugins: userPluginsEnabled(),
    })
  } catch (error) {
    throw new TerminalSetupFailedError({
      reason: {
        kind: 'error',
        error: {
          name: 'DeviceMarkError',
          message: error instanceof Error ? error.message : String(error),
        },
      },
    })
  }
  const worker = new Worker(new URL('./host.ts', import.meta.url), {
    type: 'module',
  })
  // 起動の引数は通り道より前に送る (本体は受けるまで端末の層を用意しない)
  worker.postMessage(start)
  let started = false
  let settled = false
  worker.addEventListener('message', ({ data }: MessageEvent) => {
    if (data === 'started') {
      started = true
    }
  })
  const loadFailed = new Promise<never>((_resolve, reject) => {
    worker.addEventListener('error', (event) => {
      if (!started && !settled) {
        // 読み込みの失敗は message の無い Event、評価の途中の失敗は ErrorEvent。種類によらず用意の失敗にする
        worker.terminate()
        reject(
          new TerminalSetupFailedError({
            reason: {
              kind: 'error',
              error: {
                name: 'WorkerLoadError',
                message:
                  (event instanceof ErrorEvent && event.message) ||
                  'failed to start the host worker',
              },
            },
          })
        )
        return
      }
      // 動いている Worker の中の捕捉されない失敗は Worker を止めないので、用意の失敗にせずコンソールに出すだけ
      console.error(
        'uncaught error in the host worker',
        event instanceof ErrorEvent ? event.message : event
      )
    })
  })
  const { port1, port2 } = new MessageChannel()
  worker.postMessage(port1, [port1])
  const connected = Promise.race([connectTerminal(port2), loadFailed])
  connected.then(
    () => (settled = true),
    () => (settled = true)
  )
  return await connected
}

/** 本体の Worker を作ってつなぐ (ブラウザ版と Android 版。Tauri の PC 版は tauri/ui-terminal.ts) */
export function startTerminal() {
  return startHost()
}

/**
 * 登録のパスワードの保管庫の秘密を作り直し、成功したらページを読み込み直す (Tauri の中だけ。新しい秘密で本体を用意し直す)。
 * 失敗したら読み込み直さずに reject する (前の秘密は消えていることがある)
 */
export async function resetRegistrationSecret(): Promise<void> {
  await invoke('secret_reset', { name: registrationSecretName })
  location.reload()
}
