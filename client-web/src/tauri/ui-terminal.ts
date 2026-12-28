import { Channel, invoke } from '@tauri-apps/api/core'
import { connectTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  packetFromText,
  packetToText,
} from '@nomie/client-core/terminal-channel/text-packet.ts'

/*
 * Tauri 版の画面のウィンドウの端末の層 (change tauri-data-folder の design の Decision 4、change android-sync-engine の Decision 5)。
 * 本体は、PC は同じデータのフォルダの見えない本体のウィンドウ、Android は Rust の中の QuickJS にあり、通り道は Rust が中継する (送り先は Rust がウィンドウのラベルから決める)。
 * 送る順は、前の送信の決着を待ってから次を送って保つ
 */

type ToUi = { t: 'msg'; p: string } | { t: 'ended' }

/** 本体の世代が終わったときに画面に渡す、閉じた知らせ (本体の側が最後に送る知らせと同じ形) */
const endedPacket = JSON.stringify({
  kind: 'notifications',
  notifications: [{ type: 'terminalEnded' }],
})

/** 中継の通り道をつなぎ、端末の層の画面の側を返す */
export async function connectRelayTerminal() {
  let sending: Promise<unknown> = Promise.resolve()
  const port: TerminalPort = {
    onmessage: null,
    postMessage(packet: unknown) {
      const text = packetToText(packet)
      sending = sending
        .then(() => invoke('relay_send_ui', { text }))
        .catch((error: unknown) => {
          console.warn('failed to relay to the host', error)
        })
    },
  }
  const channel = new Channel<ToUi>()
  channel.onmessage = (message) => {
    const data = message.t === 'msg' ? packetFromText(message.p) : endedPacket
    port.onmessage?.({ data } as MessageEvent)
  }
  const connected = connectTerminal(port)
  await invoke('relay_connect_ui', { channel })
  return await connected
}

/** データのフォルダの、画面のウィンドウから見た状態 */
export type FolderState = {
  /** 開いたデータのフォルダの表示の名前。開いていなければ null */
  name: string | null
  /** 開く場所を選んである (起動の引数・既定のフォルダ・前に開いていたフォルダ) */
  chosen: boolean
  hasDefault: boolean
  /** 開いたフォルダの本体が、ユーザーのプラグインの写しを読まずに始めた (プラグインの画面の「写しを読まずに開き直す」) */
  safe: boolean
}

/** Rust の誤り (`code` で種類を見分ける) */
export type FolderError = { code: string; message: string }

export function isFolderError(e: unknown): e is FolderError {
  return typeof e === 'object' && e !== null && 'code' in e
}

export const folderCommands = {
  state: () => invoke<FolderState>('folder_state'),
  /** ダイアログで選ぶ。選んだ場所は返さない */
  choose: () => invoke<boolean>('folder_choose'),
  choosePath: (path: string) => invoke<void>('folder_choose_path', { path }),
  open: (passphrase: string | null) =>
    invoke<string>('folder_open', { passphrase }),
  create: (name: string, passphrase: string) =>
    invoke<string>('folder_create', { name, passphrase }),
  changePassphrase: (passphrase: string) =>
    invoke<void>('folder_change_passphrase', { passphrase }),
  /** 閉じる途中で止まった、選んだ場所のフォルダの本体を終える */
  forceEnd: () => invoke<void>('folder_force_end'),
  setDefault: (on: boolean) => invoke<void>('folder_set_default', { on }),
  openWindow: () => invoke<void>('window_open_ui'),
  /**
   * 開いたフォルダの本体を始め直す (写しを変えたのを読ませる。`safe` なら写しを読まない)。
   * 同じフォルダのほかの画面のウィンドウは、閉じた状態になる。呼んだ側は続けてページを読み直す
   */
  restartHost: (safe: boolean) =>
    invoke<void>('folder_restart_host', { safe }),
}
