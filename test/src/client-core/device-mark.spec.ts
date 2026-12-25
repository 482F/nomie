import { describe, expect, test } from 'vitest'
import {
  decideDeviceMark,
  deviceMarkOfHostWorkerName,
  hostWorkerName,
  unknownDeviceMark,
} from '@nomie/client-core/device-mark.ts'

const mark = 'a'.repeat(64)

describe('ページが印を決める', () => {
  const never = () => Promise.reject(new Error('must not be called'))

  test('ブラウザでは呼ばずに unknown', async () => {
    expect(
      await decideDeviceMark({
        tauri: false,
        android: false,
        invokeDeviceMark: never,
      })
    ).toBe(unknownDeviceMark)
  })

  test('Android の Tauri では呼ばずに unknown', async () => {
    expect(
      await decideDeviceMark({
        tauri: true,
        android: true,
        invokeDeviceMark: never,
      })
    ).toBe(unknownDeviceMark)
  })

  test('PC 版の Tauri ではコマンドの結果', async () => {
    expect(
      await decideDeviceMark({
        tauri: true,
        android: false,
        invokeDeviceMark: () => Promise.resolve(mark),
      })
    ).toBe(mark)
  })

  test('PC 版の Tauri でコマンドが無いことを返せば unknown', async () => {
    expect(
      await decideDeviceMark({
        tauri: true,
        android: false,
        invokeDeviceMark: () => Promise.resolve(null),
      })
    ).toBe(unknownDeviceMark)
  })

  test('コマンドが reject すると reject する', async () => {
    await expect(
      decideDeviceMark({
        tauri: true,
        android: false,
        invokeDeviceMark: () => Promise.reject(new Error('ipc')),
      })
    ).rejects.toThrow('ipc')
  })

  test.each([['raw-machine-id'], [''], [42], [undefined], ['A'.repeat(64)]])(
    '印の形でない結果 %j は reject する',
    async (value) => {
      await expect(
        decideDeviceMark({
          tauri: true,
          android: false,
          invokeDeviceMark: () => Promise.resolve(value),
        })
      ).rejects.toThrow('unexpected value')
    }
  )
})

describe('本体の Worker の名前', () => {
  test.each([[mark], [unknownDeviceMark]])('印 %s は往復する', (value) => {
    expect(deviceMarkOfHostWorkerName(hostWorkerName(value))).toBe(value)
  })

  test.each([[''], ['nomie-host:'], [mark], ['other:x']])(
    '読めない名前 %j は例外を投げる',
    (name) => {
      expect(() => deviceMarkOfHostWorkerName(name)).toThrow('unexpected name')
    }
  )

  test('空の印では名前を作らない', () => {
    expect(() => hostWorkerName('')).toThrow()
  })
})
