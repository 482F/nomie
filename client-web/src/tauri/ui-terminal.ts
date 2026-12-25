import { Channel, invoke } from '@tauri-apps/api/core'
import { connectTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  packetFromText,
  packetToText,
} from '@nomie/client-core/terminal-channel/text-packet.ts'
import { MOBILE_LABEL, startHost } from './host-runner.ts'

/*
 * Tauri の PC 版の画面のウィンドウの端末の層 (change tauri-data-folder の design の Decision 4)。
 * 本体は同じデータのフォルダの見えない本体のウィンドウにあり、通り道は Rust が中継する (送り先は Rust がウィンドウのラベルから決める)。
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

/**
 * Android 版の端末の層 (design の Decision 8): 1 つのウィンドウが画面と本体を兼ねる。
 * このページで本体の Worker を作り、通り道は Rust を通さずにこのページの中で取り次ぐ (送る形は PC の中継と同じテキスト)
 */
export async function connectLocalTerminal() {
  const port: TerminalPort = {
    onmessage: null,
    postMessage(packet: unknown) {
      host.deliver({ t: 'msg', ui: MOBILE_LABEL, p: packetToText(packet) })
    },
  }
  const host = await startHost({
    send: (_generation, _to, text) => {
      port.onmessage?.({ data: packetFromText(text) } as MessageEvent)
      return Promise.resolve()
    },
  })
  host.deliver({ t: 'open', ui: MOBILE_LABEL })
  return await connectTerminal(port)
}

/** データのフォルダの、画面のウィンドウから見た状態 */
export type FolderState = {
  /** 開いたデータのフォルダの表示の名前。開いていなければ null */
  name: string | null
  /** 開く場所を選んである (起動の引数・既定のフォルダ・前に開いていたフォルダ) */
  chosen: boolean
  hasDefault: boolean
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
}
