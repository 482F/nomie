import {
  createRustShelfStorage,
  fromBase64,
  toBase64,
  type ShelfCall,
} from '@nomie/client-core/user-plugin/rust-shelf-storage.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { describe, expect, test, vi } from 'vitest'

/* Tauri 版の写しの置き場所の保存先 (change tauri-user-plugins)。中身は base64 で Rust のコマンドに運ぶ */

describe('base64', () => {
  test('Node の base64 と同じ文字列になり、元に戻る', () => {
    for (let length = 0; length < 70; length++) {
      const data = Uint8Array.from(
        { length },
        (_, i) => (i * 37 + length) % 256
      )
      const text = toBase64(data)
      expect(text).toBe(Buffer.from(data).toString('base64'))
      expect(assertIsNotAny(fromBase64(text)).is<Uint8Array>()).toEqual(data)
    }
  })

  test('長さか文字が違えば例外', () => {
    expect(() => fromBase64('abc')).toThrow('bad length')
    expect(() => fromBase64('ab!=')).toThrow('bad character')
    expect(() => fromBase64('a=bc')).toThrow('bad character')
  })
})

describe('createRustShelfStorage', () => {
  test('操作とパスと base64 の中身を Rust に渡し、答えを写す', async () => {
    const call = vi.fn<ShelfCall>(async (op) => {
      switch (op) {
        case 'list':
          return ['a', 'b']
        case 'read':
          return toBase64(new Uint8Array([1, 2, 3]))
        default:
          return null
      }
    })
    const storage = createRustShelfStorage(call)
    expect(await storage.list(['x'])).toEqual(['a', 'b'])
    expect(await storage.read(['x', 'y'])).toEqual(new Uint8Array([1, 2, 3]))
    await storage.write(['x', 'z'], new Uint8Array([255, 0]))
    await storage.remove(['x'])
    expect(call.mock.calls).toEqual([
      ['list', ['x'], null],
      ['read', ['x', 'y'], null],
      ['write', ['x', 'z'], '/wA='],
      ['remove', ['x'], null],
    ])
  })

  test('Rust の誤りは、書く・消すの失敗になる', async () => {
    const storage = createRustShelfStorage(async (op) => {
      throw new Error(`${op} failed`)
    })
    await expect(storage.write(['x'], new Uint8Array([1]))).rejects.toThrow(
      'write failed'
    )
    await expect(storage.remove(['x'])).rejects.toThrow('remove failed')
  })

  test('無いファイルは null', async () => {
    const storage = createRustShelfStorage(async () => null)
    expect(await storage.read(['none'])).toBeNull()
  })
})
