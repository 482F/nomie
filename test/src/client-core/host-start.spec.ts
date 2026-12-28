import { describe, expect, test } from 'vitest'
import { unknownDeviceMark } from '@nomie/client-core/device-mark.ts'
import {
  decideHostStart,
  readHostStart,
} from '@nomie/client-core/host-start.ts'

/*
 * 本体の Worker の起動の引数 (spec の web-host の「本体の Worker に登録のパスワードの扱いを渡す」の「扱いを決める」と、
 * device-mark の「web 版のページが印を本体に渡す」の「名前の往復」)
 */

const mark = 'a'.repeat(64)
const never = () => Promise.reject(new Error('must not be called'))

describe('扱いを決める', () => {
  test('Tauri の外は平文で、保管庫を呼ばない', async () => {
    const start = await decideHostStart({
      tauri: false,
      android: false,
      invokeDeviceMark: never,
      invokeSecret: never,
      userPlugins: true,
    })
    expect(start).toEqual({
      kind: 'nomieHostStart',
      deviceMark: unknownDeviceMark,
      passwords: { kind: 'plain' },
      userPlugins: true,
    })
  })

  test('保管庫が長さ 32 を返せば、取り出せない鍵', async () => {
    const start = await decideHostStart({
      tauri: true,
      android: false,
      invokeDeviceMark: async () => mark,
      invokeSecret: async () => new ArrayBuffer(32),
      userPlugins: false,
    })
    expect(start.deviceMark).toBe(mark)
    expect(start.passwords.kind).toBe('sealed')
    if (start.passwords.kind === 'sealed') {
      expect(start.passwords.key.extractable).toBe(false)
    }
  })

  test.each([
    [
      'reject',
      () => Promise.reject(new TypeError('no secret service')),
      'TypeError',
    ],
    ['数の配列', async () => Array.from({ length: 32 }, () => 1), 'Error'],
    ['長さ 16', async () => new ArrayBuffer(16), 'Error'],
  ])('保管庫が %s なら使えない (理由を持つ)', async (_, invokeSecret, name) => {
    const start = await decideHostStart({
      tauri: true,
      android: true,
      invokeDeviceMark: async () => null,
      invokeSecret,
      userPlugins: false,
    })
    expect(start.passwords).toMatchObject({
      kind: 'unavailable',
      error: { name },
    })
  })
})

describe('名前の往復 (起動の引数)', () => {
  test('印と扱いは往復する', async () => {
    const sealed = await decideHostStart({
      tauri: true,
      android: false,
      invokeDeviceMark: async () => mark,
      invokeSecret: async () => new ArrayBuffer(32),
      userPlugins: false,
    })
    const message = structuredClone(sealed)
    expect(readHostStart(message)).toEqual(sealed)
    const unavailable = {
      kind: 'nomieHostStart',
      deviceMark: unknownDeviceMark,
      passwords: { kind: 'unavailable', error: { name: 'E', message: 'm' } },
      userPlugins: true,
    }
    expect(readHostStart(unavailable)).toEqual(unavailable)
  })

  test('写しを読むかが無いか true でなければ読まない', () => {
    const base = {
      kind: 'nomieHostStart',
      deviceMark: mark,
      passwords: { kind: 'plain' },
    }
    expect(readHostStart(base).userPlugins).toBe(false)
    expect(readHostStart({ ...base, userPlugins: 'yes' }).userPlugins).toBe(
      false
    )
  })

  test.each([
    [null],
    ['nomie-host:x'],
    [{ kind: 'nomieHostStart', deviceMark: '', passwords: { kind: 'plain' } }],
    [{ kind: 'nomieHostStart', deviceMark: mark }],
    [
      {
        kind: 'nomieHostStart',
        deviceMark: mark,
        passwords: { kind: 'sealed', key: 'k' },
      },
    ],
    [
      {
        kind: 'nomieHostStart',
        deviceMark: mark,
        passwords: { kind: 'unavailable' },
      },
    ],
    [{ kind: 'other', deviceMark: mark, passwords: { kind: 'plain' } }],
  ])('形の違う引数 %j は例外を投げる', (data) => {
    expect(() => readHostStart(data)).toThrow('malformed')
  })
})
