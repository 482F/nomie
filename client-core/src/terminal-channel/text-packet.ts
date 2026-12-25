/*
 * テキストしか運べない通り道 (Tauri の PC 版で Rust が中継する通り道。change tauri-data-folder の design の Decision 4) の形。
 * message.ts の送る形 (JSON のテキストか、それにバイト列を 1 つ添えたもの) を、1 つのテキストにする:
 * - JSON のテキストだけなら `j` と JSON のテキスト
 * - バイト列を添えたものなら `b`、バイト列の base64、改行、JSON のテキスト (base64 は改行を含まない)
 */

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i)
  }
  return out
}

/** 通り道に送る形を 1 つのテキストにする */
export function packetToText(packet: unknown): string {
  if (typeof packet === 'string') {
    return `j${packet}`
  }
  const p = packet as { json?: unknown; bytes?: unknown } | null
  if (typeof p?.json === 'string' && p.bytes instanceof Uint8Array) {
    return `b${toBase64(p.bytes)}\n${p.json}`
  }
  throw new Error(
    'the packet is neither a JSON text nor a JSON text with bytes'
  )
}

/** テキストから、通り道に送る形に戻す */
export function packetFromText(
  text: string
): string | { json: string; bytes: Uint8Array } {
  if (text.startsWith('j')) {
    return text.slice(1)
  }
  if (text.startsWith('b')) {
    const newline = text.indexOf('\n')
    if (newline < 0) {
      throw new Error('the packet with bytes has no newline')
    }
    return {
      bytes: fromBase64(text.slice(1, newline)),
      json: text.slice(newline + 1),
    }
  }
  throw new Error('unknown packet text')
}
