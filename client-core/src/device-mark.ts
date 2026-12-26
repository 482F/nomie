/*
 * 端末の印 (device mark)。登録の行に写しを持ち、用意のときに今の印と違えば actorId を振り直す (terminal.ts)。
 * 端末の層は印を文字列として比べるだけで、作り方はアプリの組み立てが決める。
 * web 版のページは印を決めて、起動の引数 (`host-start.ts`) で本体に渡す
 */

/** OS の端末の ID を読めない環境 (ブラウザ版。Tauri で読めなかったとき) の印 */
export const unknownDeviceMark = 'unknown'

/** Rust のコマンド `device_mark` が返す印の形 (SHA-256 の 16 進) */
const hashedMark = /^[0-9a-f]{64}$/

/**
 * ページが印を決める。Tauri 版 (PC と Android) なら Rust のコマンド `device_mark` の結果 (無ければ `unknownDeviceMark`)、ブラウザ版は `unknownDeviceMark`。
 * コマンドの失敗と、印の形でない結果は、プログラムの誤りなので reject する (黙って `unknownDeviceMark` に落とすと、検出が止まったことに誰も気づかない)
 *
 * @param environment.tauri Tauri の中で動いているか
 * @param environment.android Android か (2026-12-26 から、Android も `ANDROID_ID` の印を Rust が返す。change tauri-data-folder)
 * @param environment.invokeDeviceMark Rust のコマンド `device_mark` を呼ぶ
 */
export async function decideDeviceMark(environment: {
  tauri: boolean
  android: boolean
  invokeDeviceMark: () => Promise<unknown>
}): Promise<string> {
  if (!environment.tauri) {
    return unknownDeviceMark
  }
  const mark = await environment.invokeDeviceMark()
  if (mark === null) {
    return unknownDeviceMark
  }
  if (typeof mark !== 'string' || !hashedMark.test(mark)) {
    throw new Error(`device_mark returned an unexpected value: ${String(mark)}`)
  }
  return mark
}
