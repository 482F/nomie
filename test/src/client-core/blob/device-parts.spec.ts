import { expect, test } from 'vitest'
import {
  refreshWants,
  type DevicePartEntry,
} from '@nomie/client-core/blob/device-parts.ts'

/** 一覧として `wants` を返す端末の部分。最後に成功した一覧は `last` */
const last = [{ blob: 'last', allowMetered: false }]
const entryOf = (wants: unknown): DevicePartEntry => ({
  plugin: 'broken',
  part: { wants: async () => wants as typeof last, actions: {} },
  wants: last,
})

test.each([
  ['配列でない', {}],
  ['要素が null', [null]],
  ['要素が文字列', ['blob']],
  ['番号が無い', [{ allowMetered: true }]],
  ['従量制でも取るかが無い', [{ blob: 'a' }]],
])('一覧の形が違えば、前の一覧のままにして失敗する: %s', async (_, wants) => {
  const entry = entryOf(wants)
  await expect(refreshWants(entry)).rejects.toThrow('wants must return')
  expect(entry.wants).toBe(last)
})

test('正しい形の一覧に置き換える', async () => {
  const wants = [{ blob: 'a', allowMetered: true }]
  const entry = entryOf(wants)
  await refreshWants(entry)
  expect(entry.wants).toEqual(wants)
})
