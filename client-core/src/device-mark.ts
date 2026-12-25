/*
 * 端末の印 (device mark)。登録の行に写しを持ち、用意のときに今の印と違えば actorId を振り直す (terminal.ts)。
 * 端末の層は印を文字列として比べるだけで、作り方はアプリの組み立てが決める。
 * web 版のページは印を決めて、本体の Worker の名前で渡す。名前の作り方と読み方はここの 1 か所に置く (ページと本体が両方 import する)
 */

/** OS の端末の ID を読めない環境 (ブラウザ版・Android 版) の印 */
export const unknownDeviceMark = 'unknown'

/** Rust のコマンド `device_mark` が返す印の形 (SHA-256 の 16 進) */
const hashedMark = /^[0-9a-f]{64}$/

/**
 * ページが印を決める。Tauri の PC 版なら Rust のコマンド `device_mark` の結果 (無ければ `unknownDeviceMark`)、それ以外は `unknownDeviceMark`。
 * コマンドの失敗と、印の形でない結果は、プログラムの誤りなので reject する (黙って `unknownDeviceMark` に落とすと、検出が止まったことに誰も気づかない)
 *
 * @param environment.tauri Tauri の中で動いているか
 * @param environment.android Android か (Android では呼ばない。Rust の答えは常に無い)
 * @param environment.invokeDeviceMark Rust のコマンド `device_mark` を呼ぶ
 */
export async function decideDeviceMark(environment: {
  tauri: boolean
  android: boolean
  invokeDeviceMark: () => Promise<unknown>
}): Promise<string> {
  if (!environment.tauri || environment.android) {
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

/** 本体の Worker の名前の印 */
const namePrefix = 'nomie-host:'

/** 印から、本体の Worker の名前を作る */
export function hostWorkerName(deviceMark: string): string {
  if (deviceMark === '') {
    throw new Error('the device mark is empty')
  }
  return `${namePrefix}${deviceMark}`
}

/** 本体の Worker の名前から印を読む。読めなければ例外を投げる (ページと本体の約束が破れている) */
export function deviceMarkOfHostWorkerName(name: string): string {
  const deviceMark = name.startsWith(namePrefix)
    ? name.slice(namePrefix.length)
    : ''
  if (deviceMark === '') {
    throw new Error(`the host worker has an unexpected name: ${name}`)
  }
  return deviceMark
}
