import type { InjectionKey } from 'vue'

/*
 * アプリを終える前の確かめ (change tab-shell の Decision 6。PC のトレイの「終了」)。
 * Tauri の入口が口を provide し、タブの外枠が確かめる関数を渡す (外枠は Tauri の API を読まない)。provide が無ければ何もしない
 */

export type QuitConfirmer = {
  /**
   * 保存していない編集のあるタブを見せて、捨ててよいかを確かめる。すべて良ければ true。
   * 確かめる前に `reveal` を呼ぶ (隠したウィンドウを出す)
   */
  confirm(reveal: () => void): boolean | Promise<boolean>
  /** 終了がやめになった (止めていた保存が戻る): 今の一覧を送り直す */
  cancelled(): void
}

export type QuitHost = {
  setConfirmer(confirmer: QuitConfirmer | null): void
}

export const quitHostKey: InjectionKey<QuitHost> = Symbol('quitHost')
