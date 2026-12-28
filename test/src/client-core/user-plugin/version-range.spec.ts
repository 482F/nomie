import { describe, expect, test } from 'vitest'
import {
  isCompatibleVersion,
  parseVersion,
} from '@nomie/client-core/user-plugin/version-range.ts'

/*
 * 写しをビルドした版と nomie の版の比べ (spec の user-plugin の「共有のモジュールの版の照らし合わせ」)
 */

describe('版を読む', () => {
  test.each([
    ['3.5.47', [3, 5, 47]],
    ['0.0.1', [0, 0, 1]],
    ['3.6.0-beta.1', [3, 6, 0]],
    ['3.5.47+build.5', [3, 5, 47]],
  ])('%s', (text, expected) => {
    expect(parseVersion(text)).toStrictEqual(expected)
  })

  test.each(['^3.5.0', '3.5', '03.5.0', 'v3.5.0', '3.5.0 ', ''])(
    '%s は読めない',
    (text) => {
      expect(parseVersion(text)).toBeNull()
    }
  )
})

describe('比べる', () => {
  test.each([
    ['3.5.47', '3.5.47', true],
    ['3.5.47', '3.5.48', true],
    ['3.6.0', '3.5.48', true],
    ['3.5.47', '3.6.0', false],
    ['4.0.0', '3.5.47', false],
    ['3.5.47', '4.0.0', false],
    ['0.3.1', '0.3.9', true],
    ['0.4.0', '0.3.0', false],
    ['0.3.0', '0.4.0', false],
  ])('nomie %s・ビルド %s', (running, built, expected) => {
    expect(
      isCompatibleVersion(parseVersion(running)!, parseVersion(built)!)
    ).toBe(expected)
  })
})
