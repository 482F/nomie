import { describe, expect, test } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import {
  describePluginFormat,
  isSamePluginFormat,
  type PluginFormat,
} from '@nomie/client-core/plugin-format.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { itemPluginDef, itemV2PluginDef } from '../helper/plugin.ts'

/** body が 1 つの type だけの形式 */
function formatWithBody(body: PluginFormat['bodies'][string]['body']) {
  return { bodies: { t: { version: 1, body } }, tables: {} }
}

describe('形式の比較', () => {
  test('同じ定義から求めた形式は等しく、版の違う定義の形式は等しくない', () => {
    expect(
      isSamePluginFormat(
        describePluginFormat(itemPluginDef),
        describePluginFormat(itemPluginDef)
      )
    ).toBe(true)
    expect(
      isSamePluginFormat(
        describePluginFormat(itemPluginDef),
        describePluginFormat(itemV2PluginDef)
      )
    ).toBe(false)
  })

  test('テーブル定義が違えば等しくない', () => {
    const define = (column: 'a' | 'b') =>
      definePlugin()
        .name('x')
        .table({
          rows: createTableDef('rows', ({ string }) => ({
            [column]: { type: string() },
          })),
        })
        .schema(() => ({ noop: { version: 1, body: {} } }))
        .consumer(() => ({ async noop() {} }))
        .operation(() => ({ noop: () => [{}] }))
        .define()

    expect(
      isSamePluginFormat(
        describePluginFormat(define('a')),
        describePluginFormat(define('b'))
      )
    ).toBe(false)
  })

  test('オブジェクトはキーの順によらず、配列は順も含めて比べる', () => {
    expect(
      isSamePluginFormat(
        formatWithBody({ a: 1, b: [1, 2] }),
        formatWithBody({ b: [1, 2], a: 1 })
      )
    ).toBe(true)
    expect(
      isSamePluginFormat(
        formatWithBody({ a: [1, 2] }),
        formatWithBody({ a: [2, 1] })
      )
    ).toBe(false)
  })

  test('キーの過不足・配列の長さ・配列とオブジェクトの違い・値の違いは、等しくない', () => {
    const base = formatWithBody({ a: [1], b: { c: 'x' } })
    for (const other of [
      formatWithBody({ a: [1] }),
      formatWithBody({ a: [1], b: { c: 'x' }, d: null }),
      formatWithBody({ a: [1], e: { c: 'x' } }),
      formatWithBody({ a: [1, 1], b: { c: 'x' } }),
      formatWithBody({ a: { 0: 1 }, b: { c: 'x' } }),
      formatWithBody({ a: [1], b: ['x'] }),
      formatWithBody({ a: [1], b: { c: 'y' } }),
      formatWithBody({ a: [1], b: null }),
    ]) {
      expect(isSamePluginFormat(base, other)).toBe(false)
      expect(isSamePluginFormat(other, base)).toBe(false)
    }
    // 片方だけがオブジェクト (キーの無いオブジェクトと、キーを持たない値)
    for (const value of [0, '', false]) {
      expect(
        isSamePluginFormat(
          formatWithBody({ a: {} }),
          formatWithBody({ a: value })
        )
      ).toBe(false)
      expect(
        isSamePluginFormat(
          formatWithBody({ a: value }),
          formatWithBody({ a: {} })
        )
      ).toBe(false)
    }
  })
})
