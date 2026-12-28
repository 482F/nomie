import { describe, expect, test } from 'vitest'
import {
  decodeSenderCredential,
  encodeSenderCredential,
  type SenderCredential,
} from '@nomie/client-core/sender-credential.ts'

const prefix = 'nomie-sender.1.'
const unknownForm = 'The sender credential has an unknown form.'

/** handle の長さを変えると、JSON の長さが変わり、base64url の末尾 (詰め物の数) が変わる */
function credential(handle: string): SenderCredential {
  return {
    // `>` と `?` を並べると、標準の base64 の `+` と `/` (base64url の `-` と `_`) が出る
    url: 'wss://example.invalid/?a=>>>???~~~',
    dropper: 'pinipi-dropper.1.x',
    actor: 'actor',
    handle,
    allowed: [
      { plugin: 'item', type: 'addItem' },
      { plugin: 'tag', type: 'saveTag' },
    ],
  }
}

/** JSON の値を、資格の形 (接頭辞 + base64url) にする */
function encodeValue(value: unknown) {
  return prefix + Buffer.from(JSON.stringify(value)).toString('base64url')
}

describe('送り手の資格の形', () => {
  test.each(['r', 'rs', 'rss'])(
    '接頭辞に JSON の base64url (詰め物なし) を続け、読むと同じ中身になる (handle %s)',
    (handle) => {
      const value = credential(handle)
      const text = encodeSenderCredential(value)
      expect(text).toBe(encodeValue(value))
      expect(text).toMatch(/[-_]/)
      expect(decodeSenderCredential(text)).toStrictEqual(value)
    }
  )

  test('資格に無いキーは書かず、読んでも捨てる', () => {
    const value = credential('rss')
    expect(
      encodeSenderCredential({
        ...value,
        extra: 1,
        allowed: [{ plugin: 'item', type: 'addItem', extra: 2 }],
      } as unknown as SenderCredential)
    ).toBe(
      encodeValue({ ...value, allowed: [{ plugin: 'item', type: 'addItem' }] })
    )
    expect(
      decodeSenderCredential(
        encodeValue({
          ...value,
          extra: 1,
          allowed: [{ plugin: 'item', type: 'addItem', extra: 2 }],
        })
      )
    ).toStrictEqual({
      ...value,
      allowed: [{ plugin: 'item', type: 'addItem' }],
    })
  })

  test.each([
    ['接頭辞の版が違う', encodeValue(credential('rss')).replace('.1.', '.2.')],
    ['接頭辞が無い', encodeValue(credential('rss')).slice(prefix.length)],
    [
      '標準の base64 (`+`・`/`)',
      prefix +
        Buffer.from(JSON.stringify(credential('rss'))).toString('base64'),
    ],
    ['base64url の文字でない', `${prefix}!!!!`],
    ['長さを 4 で割って 1 余る', `${prefix}AAAAA`],
    ['JSON でない', prefix + Buffer.from('not json').toString('base64url')],
    ['UTF-8 でない', prefix + Buffer.from([0xff, 0xfe]).toString('base64url')],
    ['null', encodeValue(null)],
    ['配列', encodeValue([credential('rss')])],
    ['数', encodeValue(1)],
    ['url が無い', encodeValue({ ...credential('rss'), url: undefined })],
    [
      'dropper が文字列でない',
      encodeValue({ ...credential('rss'), dropper: 1 }),
    ],
    ['actor が無い', encodeValue({ ...credential('rss'), actor: null })],
    ['handle が無い', encodeValue({ ...credential('rss'), handle: undefined })],
    [
      'allowed が配列でない',
      encodeValue({ ...credential('rss'), allowed: {} }),
    ],
    ['allowed に null', encodeValue({ ...credential('rss'), allowed: [null] })],
    ['allowed に数', encodeValue({ ...credential('rss'), allowed: [1] })],
    [
      'allowed の plugin が無い',
      encodeValue({ ...credential('rss'), allowed: [{ type: 'addItem' }] }),
    ],
    [
      'allowed の type が文字列でない',
      encodeValue({
        ...credential('rss'),
        allowed: [{ plugin: 'item', type: 1 }],
      }),
    ],
  ])('%s資格は、形が違うとして投げる', (_, text) => {
    let thrown: unknown
    try {
      decodeSenderCredential(text)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe(unknownForm)
  })
})
