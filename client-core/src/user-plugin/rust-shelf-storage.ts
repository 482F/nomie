import type { ShelfStorage } from './shelf.ts'

/*
 * Tauri 版の写しの置き場所の保存先 (change tauri-user-plugins)。置き場所はデータのフォルダの暗号化した DB にあり、Rust が持つ。
 * 本体 (PC の本体のウィンドウの Worker・Android の QuickJS) と画面のウィンドウが、同じ形の Rust のコマンドを呼ぶ。
 * 中身は JSON で運ぶので base64 にする (QuickJS には atob・btoa が無いので、ここで変換する)
 */

/** 置き場所の操作を Rust に頼む口 (`op` は list・read・write・remove。`data` は書く中身の base64) */
export type ShelfCall = (
  op: 'list' | 'read' | 'write' | 'remove',
  path: readonly string[],
  data: string | null
) => Promise<unknown>

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const lookup = new Map([...alphabet].map((c, i) => [c, i]))

/** バイト列を base64 (パディングあり) にする */
export function toBase64(data: Uint8Array): string {
  let out = ''
  for (let i = 0; i < data.length; i += 3) {
    const a = data[i] ?? 0
    const b = data[i + 1]
    const c = data[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += alphabet[(n >> 18) & 63]
    out += alphabet[(n >> 12) & 63]
    out += b === undefined ? '=' : alphabet[(n >> 6) & 63]
    out += c === undefined ? '=' : alphabet[n & 63]
  }
  return out
}

/** base64 (パディングあり) をバイト列にする。形が違えば例外 */
export function fromBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0) {
    throw new Error('the base64 text has a bad length')
  }
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  const out = new Uint8Array((text.length / 4) * 3 - padding)
  let o = 0
  for (let i = 0; i < text.length; i += 4) {
    let n = 0
    for (let j = 0; j < 4; j++) {
      const c = text[i + j] ?? ''
      const v = c === '=' && i + j >= text.length - padding ? 0 : lookup.get(c)
      if (v === undefined) {
        throw new Error('the base64 text has a bad character')
      }
      n = (n << 6) | v
    }
    for (const shift of [16, 8, 0]) {
      if (o < out.length) {
        out[o++] = (n >> shift) & 255
      }
    }
  }
  return out
}

/** Rust の置き場所の保存先 */
export function createRustShelfStorage(call: ShelfCall): ShelfStorage {
  return {
    async list(path) {
      return (await call('list', path, null)) as string[]
    },
    async read(path) {
      const data = (await call('read', path, null)) as string | null
      return data === null ? null : fromBase64(data)
    },
    async write(path, data) {
      await call('write', path, toBase64(data))
    },
    async remove(path) {
      await call('remove', path, null)
    },
  }
}
