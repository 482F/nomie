/*
 * 確かめのダイアログ (はい・いいえ)。
 * Tauri の PC 版は dialog のプラグインが window.confirm を差し替え、答えの Promise を返す (web 版は boolean)。
 * Promise を boolean として読むと、答えを待たずに「はい」になるので、画面はこの関数を通して待つ (eslint で window.confirm を禁じる)。
 * 出せなかった (権限が無いなど) ときは「いいえ」にする (捨てない側)
 */
export async function askConfirm(question: string): Promise<boolean> {
  try {
    return await (window.confirm(question) as boolean | Promise<boolean>)
  } catch (error) {
    console.warn('could not show the confirmation', error)
    return false
  }
}
