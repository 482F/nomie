import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import {
  importRegistrationPasswordKey,
  openPassword,
  passwordColumns,
  sealedPasswordPrefix,
} from '@nomie/client-core/registration-password.ts'
import { SecretStoreUnavailableError } from '@nomie/client-core/errors.ts'

/*
 * 登録のパスワードの暗号文の形式 (spec の terminal の「登録のパスワードを暗号化する」の「形式の固定」、change `os-secret-store` の design の Decision 3)。
 * 期待する形式は、design の文から node:crypto (WebCrypto でない別の道具) で作る
 */

const secret = Buffer.alloc(32, 7)
const additionalData = Buffer.from('nomie registration password v1', 'utf8')

/** design の Decision 3 の文のとおりに暗号文の文字列を作る (node:crypto) */
function sealByDesign(plain: string, iv: Buffer = randomBytes(12)): string {
  const cipher = createCipheriv('aes-256-gcm', secret, iv, {
    authTagLength: 16,
  })
  cipher.setAAD(additionalData)
  const body = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return `nomie-secret:v1:${Buffer.concat([iv, body]).toString('base64url')}`
}

/** design の Decision 3 の文のとおりに暗号文の文字列を読む (node:crypto) */
function openByDesign(stored: string): string {
  expect(stored.startsWith('nomie-secret:v1:')).toBe(true)
  const joined = Buffer.from(
    stored.slice('nomie-secret:v1:'.length),
    'base64url'
  )
  // 詰め物の無い base64url であること
  expect(stored).not.toMatch(/[=+/]/)
  const iv = joined.subarray(0, 12)
  const tag = joined.subarray(joined.length - 16)
  const body = joined.subarray(12, joined.length - 16)
  const decipher = createDecipheriv('aes-256-gcm', secret, iv, {
    authTagLength: 16,
  })
  decipher.setAAD(additionalData)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString(
    'utf8'
  )
}

async function sealed() {
  return {
    kind: 'sealed' as const,
    key: await importRegistrationPasswordKey(
      secret.buffer.slice(secret.byteOffset, secret.byteOffset + 32)
    ),
  }
}

describe('形式の固定', () => {
  test.each([['pass'], [''], ['日本語のパスワード 😀'], ['nomie-secret:v1:x']])(
    'design の文で作った暗号文を読め、書いた暗号文を design の文で読める (%j)',
    async (plain) => {
      const passwords = await sealed()
      expect(await openPassword(passwords, sealByDesign(plain))).toEqual({
        password: plain,
        plain: false,
      })
      const columns = await passwordColumns(passwords, {
        serverPass: plain,
        workspacePass: 'other',
      })
      expect(openByDesign(columns.serverPass)).toBe(plain)
      expect(openByDesign(columns.workspacePass)).toBe('other')
    }
  )

  test('IV は毎回違う', async () => {
    const passwords = await sealed()
    const a = await passwordColumns(passwords, {
      serverPass: 'same',
      workspacePass: 'same',
    })
    expect(a.serverPass).not.toBe(a.workspacePass)
    expect(a.serverPass.startsWith(sealedPasswordPrefix)).toBe(true)
  })

  test('別の秘密・壊れた暗号文・追加の認証データの違う暗号文は読めない', async () => {
    const passwords = await sealed()
    const otherKey = {
      kind: 'sealed' as const,
      key: await importRegistrationPasswordKey(new ArrayBuffer(32)),
    }
    const stored = sealByDesign('pass')
    expect(await openPassword(otherKey, stored)).toEqual({
      password: null,
      plain: false,
    })
    expect(await openPassword(passwords, `${stored.slice(0, -2)}AA`)).toEqual({
      password: null,
      plain: false,
    })
    expect(await openPassword(passwords, 'nomie-secret:v1:!!')).toEqual({
      password: null,
      plain: false,
    })
    const cipher = createCipheriv('aes-256-gcm', secret, Buffer.alloc(12), {
      authTagLength: 16,
    })
    cipher.setAAD(Buffer.from('other', 'utf8'))
    const body = Buffer.concat([
      cipher.update('pass', 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ])
    expect(
      await openPassword(
        passwords,
        `nomie-secret:v1:${Buffer.concat([Buffer.alloc(12), body]).toString('base64url')}`
      )
    ).toEqual({ password: null, plain: false })
  })
})

describe('扱いごとの読み書き', () => {
  test('平文の扱いは平文で書き、平文の列はどの扱いでもそのまま読む', async () => {
    const columns = await passwordColumns(
      { kind: 'plain' },
      { serverPass: 's', workspacePass: 'w' }
    )
    expect(columns).toEqual({ serverPass: 's', workspacePass: 'w' })
    for (const passwords of [
      { kind: 'plain' } as const,
      await sealed(),
      { kind: 'unavailable', error: { name: 'E', message: 'm' } } as const,
    ]) {
      expect(await openPassword(passwords, 'w')).toEqual({
        password: 'w',
        plain: true,
      })
    }
  })

  test('暗号文は、鍵でなければ読めない', async () => {
    for (const passwords of [
      { kind: 'plain' } as const,
      { kind: 'unavailable', error: { name: 'E', message: 'm' } } as const,
    ]) {
      expect(await openPassword(passwords, sealByDesign('pass'))).toEqual({
        password: null,
        plain: false,
      })
    }
  })

  test('使えない扱いでは書かない', async () => {
    await expect(
      passwordColumns(
        { kind: 'unavailable', error: { name: 'E', message: 'm' } },
        { serverPass: 's', workspacePass: 'w' }
      )
    ).rejects.toThrow(SecretStoreUnavailableError)
  })

  test('秘密は 32 バイトでなければ鍵にしない', async () => {
    await expect(
      importRegistrationPasswordKey(new ArrayBuffer(16))
    ).rejects.toThrow('32 bytes')
  })

  test('鍵は取り出せない', async () => {
    const { key } = await sealed()
    expect(key.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow()
  })
})
