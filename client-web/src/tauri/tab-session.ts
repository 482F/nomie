import { invoke } from '@tauri-apps/api/core'
import type { TabSessionStore } from '../shell/tabs/session.ts'

/*
 * タブを次の起動に残す口の Tauri 版 (change tab-shell の Decision 6)。Rust がウィンドウのラベルごとに、暗号化してアプリのデータに置く。
 * 読み込みで受けた token と、ページの中で増やす番号を付けて、待たずに送る (Rust は今の token の最大の番号だけを採る)
 */

type Loaded = { token: number; state: string | null }

export function createTabSessionStore(): TabSessionStore {
  let token: number | null = null
  let seq = 0
  return {
    async load() {
      const loaded = await invoke<Loaded>('ui_session_load')
      token = loaded.token
      return loaded.state
    },
    save(state) {
      if (token === null) {
        return
      }
      seq += 1
      invoke('ui_session_save', { token, seq, state }).catch(
        (error: unknown) => {
          console.warn('failed to save the tabs', error)
        }
      )
    },
  }
}
