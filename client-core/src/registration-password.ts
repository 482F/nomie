import {
  raw,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { SecretStoreUnavailableError } from './errors.ts'
import { registrationTableDef } from './internal-tables.ts'

/*
 * 登録のパスワードの 2 列 (サーバのパスワードとワークスペースのパスワード) の書式と読み書き (change `os-secret-store` の design の Decision 3・4)。
 * 鍵があれば暗号文、無ければ平文で書く。暗号文の書式はここの 1 か所にだけ書く (戻せない)。
 *
 * 守る不変条件: 鍵があるとき、端末固有の DB に書くパスワードは暗号文だけ。
 * - 2 列の型は印の付いた `StoredPassword` で、作れるのは `passwordColumns` だけ (登録の作成の `saveAll` に平文を渡すと型検査で落ちる)
 * - UPDATE で 2 列を書くのは `writePasswords` だけ (`registrationColumns.serverPass` などをほかのファイルで参照することを lint が禁じる)
 * - 守れない: 列名を文字列で書いた UPDATE (`store.sql` の値は `unknown` なので、印も lint も効かない)
 */

declare const storedPasswordBrand: unique symbol
/** 登録の行のパスワードの列に書く値 (暗号文か平文)。`passwordColumns` だけが作る */
export type StoredPassword = string & { readonly [storedPasswordBrand]: true }

/**
 * 登録のパスワードの扱い。平文 (ブラウザ版)・鍵 (保管庫の秘密から作った取り出せない AES-GCM の鍵)・使えない (保管庫を読めなかった理由)
 */
export type RegistrationPasswords =
  | { kind: 'plain' }
  | { kind: 'sealed'; key: CryptoKey }
  | { kind: 'unavailable'; error: { name: string; message: string } }

/** 暗号文の接頭辞。版を上げると、今の暗号文は読めない (パスワードを入れ直す) */
export const sealedPasswordPrefix = 'nomie-secret:v1:'
/** 追加の認証データ (接頭辞の版と一緒に変える) */
const additionalData = new TextEncoder().encode(
  'nomie registration password v1'
)
const ivBytes = 12
/** 保管庫の秘密の長さ (AES-256 の鍵) */
export const registrationSecretBytes = 32

/** 保管庫の秘密 32 バイトを、取り出せない AES-GCM の鍵にする。長さが違えば例外を投げる */
export async function importRegistrationPasswordKey(
  secret: ArrayBuffer
): Promise<CryptoKey> {
  if (secret.byteLength !== registrationSecretBytes) {
    throw new Error(
      `the secret must be ${registrationSecretBytes} bytes, but it is ${secret.byteLength} bytes`
    )
  }
  return await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

/** base64url (詰め物なし) を読む。書式が違えば null */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
    return null
  }
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

/** 平文を暗号文の文字列にする (IV は毎回の乱数。外から渡す口は持たない) */
async function seal(key: CryptoKey, plain: string): Promise<StoredPassword> {
  const iv = crypto.getRandomValues(new Uint8Array(ivBytes))
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData, tagLength: 128 },
      key,
      new TextEncoder().encode(plain)
    )
  )
  const joined = new Uint8Array(iv.length + cipher.length)
  joined.set(iv)
  joined.set(cipher, iv.length)
  return (sealedPasswordPrefix + toBase64Url(joined)) as StoredPassword
}

/** 暗号文の文字列 (接頭辞の後) を復号する。読めなければ null */
async function unseal(key: CryptoKey, body: string): Promise<string | null> {
  const joined = fromBase64Url(body)
  if (joined === null || joined.length < ivBytes + 16) {
    return null
  }
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: joined.subarray(0, ivBytes),
        additionalData,
        tagLength: 128,
      },
      key,
      joined.subarray(ivBytes)
    )
    return new TextDecoder('utf-8', { fatal: true }).decode(plain)
  } catch {
    return null
  }
}

/** 登録の行のパスワードの列を読んだ結果。`password` が null なら読めない。`plain` は列が平文だったか (鍵があれば書き直す) */
export type OpenedPassword = { password: string | null; plain: boolean }

/** 登録の行のパスワードの列を読む。暗号文は鍵で復号し (読めなければ null)、鍵が無ければ null。平文はそのまま */
export async function openPassword(
  passwords: RegistrationPasswords,
  stored: string
): Promise<OpenedPassword> {
  if (!stored.startsWith(sealedPasswordPrefix)) {
    return { password: stored, plain: true }
  }
  if (passwords.kind !== 'sealed') {
    return { password: null, plain: false }
  }
  return {
    password: await unseal(
      passwords.key,
      stored.slice(sealedPasswordPrefix.length)
    ),
    plain: false,
  }
}

/** 登録の行の 2 列 */
export type PasswordColumns = {
  serverPass: StoredPassword
  workspacePass: StoredPassword
}

/**
 * 2 つのパスワードを、登録の行に書く値にする。鍵なら暗号文、平文なら平文。
 * 使えないなら `SecretStoreUnavailableError` を投げる (平文では書かない)
 */
export async function passwordColumns(
  passwords: RegistrationPasswords,
  plain: { serverPass: string; workspacePass: string }
): Promise<PasswordColumns> {
  switch (passwords.kind) {
    case 'plain':
      return {
        serverPass: plain.serverPass as StoredPassword,
        workspacePass: plain.workspacePass as StoredPassword,
      }
    case 'sealed':
      return {
        serverPass: await seal(passwords.key, plain.serverPass),
        workspacePass: await seal(passwords.key, plain.workspacePass),
      }
    case 'unavailable':
      throw new SecretStoreUnavailableError()
    default: {
      const never: never = passwords
      throw new Error(`invalid passwords: ${JSON.stringify(never)}`)
    }
  }
}

/**
 * サーバにつながない登録 (change user-plugins) の 2 列に書く、パスワードの無い印。パスワードではないので、暗号文にも平文にもしない
 * (つながない登録は保管庫を使えなくても作れ、用意で 2 列を読まない)
 */
export function noPasswordColumns(): PasswordColumns {
  return {
    serverPass: '' as StoredPassword,
    workspacePass: '' as StoredPassword,
  }
}

const registrationTable = raw(sqlTableName(registrationTableDef))
const { serverUrl, serverPass, workspacePass } = registrationTableDef.columns

/**
 * 登録の行 (1 行) の 2 列を 1 文で書き換える。サーバの URL を渡すと、同じ文で URL も書き換える (`changeConnection`)
 */
export async function writePasswords(
  store: SqlStore,
  columns: PasswordColumns,
  url?: string
): Promise<void> {
  if (url === undefined) {
    await store.sql`
      UPDATE ${registrationTable}
      SET ${raw(serverPass.name)} = ${columns.serverPass},
        ${raw(workspacePass.name)} = ${columns.workspacePass}
    `.execute()
    return
  }
  await store.sql`
    UPDATE ${registrationTable}
    SET ${raw(serverUrl.name)} = ${url},
      ${raw(serverPass.name)} = ${columns.serverPass},
      ${raw(workspacePass.name)} = ${columns.workspacePass}
  `.execute()
}
