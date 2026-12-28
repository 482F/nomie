/*
 * 送り手 (sender-runtime) に渡す資格の形 (change sender の design の Decision 2)。
 * 配った資格に残るので、形を変えるときは版 (接頭辞の数) を上げる
 */

/** 送り手が送ってよい (plugin, type) */
export type SenderAllowedType = { plugin: string; type: string }

/** 資格の中身 */
export type SenderCredential = {
  /** 中継サーバの URL */
  url: string
  /** pinipi の投函者の資格 (`pinipi-dropper.1.` で始まる文字列) */
  dropper: string
  /** 送り手が作る operation の actor */
  actor: string
  /** 送り手が作る operation の user */
  handle: string
  allowed: SenderAllowedType[]
}

const prefix = 'nomie-sender.1.'

function toBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

export function encodeSenderCredential(credential: SenderCredential): string {
  return (
    prefix +
    toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          url: credential.url,
          dropper: credential.dropper,
          actor: credential.actor,
          handle: credential.handle,
          allowed: credential.allowed.map(({ plugin, type }) => ({
            plugin,
            type,
          })),
        })
      )
    )
  )
}

function invalid() {
  return new Error('The sender credential has an unknown form.')
}

/** 資格を読む。形が違えば投げる */
export function decodeSenderCredential(text: string): SenderCredential {
  if (!text.startsWith(prefix)) {
    throw invalid()
  }
  const encoded = text.slice(prefix.length)
  // base64url (詰め物の `=` なし) だけを受け付ける。atob は詰め物の無い入力も読む
  if (!/^[A-Za-z0-9_-]*$/.test(encoded) || encoded.length % 4 === 1) {
    throw invalid()
  }
  const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'))
  let value: unknown
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(binary, (char) => char.charCodeAt(0))
      )
    )
  } catch {
    throw invalid()
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid()
  }
  const v = value as { [key in string]?: unknown }
  const allowed = v['allowed']
  if (
    typeof v['url'] !== 'string' ||
    typeof v['dropper'] !== 'string' ||
    typeof v['actor'] !== 'string' ||
    typeof v['handle'] !== 'string' ||
    !Array.isArray(allowed) ||
    !allowed.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { plugin?: unknown }).plugin === 'string' &&
        typeof (entry as { type?: unknown }).type === 'string'
    )
  ) {
    throw invalid()
  }
  return {
    url: v['url'],
    dropper: v['dropper'],
    actor: v['actor'],
    handle: v['handle'],
    allowed: (allowed as SenderAllowedType[]).map(({ plugin, type }) => ({
      plugin,
      type,
    })),
  }
}
