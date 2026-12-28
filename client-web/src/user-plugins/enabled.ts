import { isTauri } from '@tauri-apps/api/core'

/*
 * ページと本体がユーザーのプラグインの写しを読むか (change user-plugins の design の Decision 5、change tauri-user-plugins)。
 * web 版は、URL の query に `safe` があれば読まない (止まり続ける・大域を壊す写しを、プラグインの画面で消すため)。
 * Tauri 版は、データのフォルダを開いた画面が Rust の印 (プラグインの画面の「写しを読まずに開き直す」) を受けて決める
 */

/** URL の query の名前 */
export const safeModeParam = 'safe'

/** Tauri 版で、開いたデータのフォルダの本体が写しを読まない印 (開くまでは null) */
let tauriSafe: boolean | null = null

/** Tauri 版の画面が、開いたデータのフォルダの印を置く */
export function setTauriSafeMode(safe: boolean) {
  tauriSafe = safe
}

/** この起動でユーザーのプラグインの写しを読むか */
export function userPluginsEnabled(): boolean {
  return isTauri()
    ? tauriSafe === false
    : !new URLSearchParams(location.search).has(safeModeParam)
}
