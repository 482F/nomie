import type { InjectionKey } from 'vue'

/*
 * タブを次の起動に残す口 (change tab-shell の Decision 6)。Tauri の入口が Rust のコマンドで実装して provide する。
 * provide が無ければ残さない (一覧のタブ 1 つで始める)
 */

export type TabSessionStore = {
  /** このウィンドウの残した state (無ければ null)。外枠を描く前に 1 回呼ぶ */
  load(): Promise<string | null>
  /** state を送る。待たない (送る順は番号で Rust が決める) */
  save(state: string): void
}

export const tabSessionStoreKey: InjectionKey<TabSessionStore> =
  Symbol('tabSessionStore')
