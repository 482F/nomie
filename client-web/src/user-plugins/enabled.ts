import { isTauri } from '@tauri-apps/api/core'

/*
 * ページと本体がユーザーのプラグインの写しを読むか (change user-plugins の design の Decision 5)。
 * Tauri 版は写しの置き場所を持たないので読まない (nomie の窓は incognito で、OPFS に置いても残らない)。
 * URL の query に `safe` があれば読まない (止まり続ける・大域を壊す写しを、プラグインの画面で消すため)
 */

/** URL の query の名前 */
export const safeModeParam = 'safe'

/** この起動でユーザーのプラグインの写しを読むか */
export function userPluginsEnabled(): boolean {
  return !isTauri() && !new URLSearchParams(location.search).has(safeModeParam)
}

/** 写しの置き場所を持つ環境か (Tauri 版でない) */
export function userPluginsAvailable(): boolean {
  return !isTauri()
}
