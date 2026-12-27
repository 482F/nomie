import type { InjectionKey } from 'vue'

/*
 * 戻るキー (試作 tab-ui。Android)。タブの外枠は、選んでいるタブが戻れるかを知らせ、戻るキーが押されたらそのタブで戻る。
 * キーを受け取る口は Tauri の入口が provide する (外枠は Tauri の API を読まない)。provide が無ければ何もしない
 */

export type BackKeyHost = {
  /** 選んでいるタブが戻れるか。戻れる間だけ、押されたら `back` を呼ぶ */
  setCanGoBack(canGoBack: boolean, back: () => void): void
  dispose(): void
}

export const backKeyHostKey: InjectionKey<BackKeyHost> = Symbol('backKeyHost')
