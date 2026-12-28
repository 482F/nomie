import { describe, expect, test } from 'vitest'
import {
  authorOf,
  InvalidPluginError,
  parseManifest,
  tablePrefixOf,
} from '@nomie/client-core/user-plugin/manifest.ts'
import {
  builtinIndexDefs,
  builtinPluginDefs,
} from '@nomie/client-core/plugin/builtin/index.ts'
import { sqlTableName, type TableDef } from '@my/util/sql-store/interface.ts'

const valid = {
  name: 'f482.bookmark',
  version: '0.1.0',
  apiVersion: 2,
  core: 'core.js',
  ui: 'ui.js',
  style: null,
  builtWith: { vue: '3.5.47' },
}

describe('プラグインの形', () => {
  test('形に合う manifest を読む', () => {
    expect(parseManifest(valid)).toStrictEqual(valid)
  })

  test('builtWith を省いたら空', () => {
    const { builtWith: _, ...rest } = valid
    expect(parseManifest(rest).builtWith).toStrictEqual({})
  })

  test('builtWith の知らない名前と書き方は、読むときには確かめない', () => {
    const builtWith = { '@nomie/ui-api': 'any', 'vue': '^3' }
    expect(parseManifest({ ...valid, builtWith }).builtWith).toStrictEqual(
      builtWith
    )
  })

  test('style を省いたら null', () => {
    const { style: _, ...rest } = valid
    expect(parseManifest(rest).style).toBeNull()
  })

  test.each([
    ['apiVersion が違う (前の版)', { ...valid, apiVersion: 1 }],
    ['入口の名前に .. を含む', { ...valid, core: '../core.js' }],
    ['入口の名前に / を含む', { ...valid, ui: 'dist/ui.js' }],
    ['入口が無い', { ...valid, core: null, ui: null }],
    ['版が無い', { ...valid, version: '' }],
    ['配列', [valid]],
    ['builtWith の版が文字列でない', { ...valid, builtWith: { vue: 3 } }],
    ['builtWith が配列', { ...valid, builtWith: ['3.5.47'] }],
  ])('%s', (_, value) => {
    expect(() => parseManifest(value)).toThrow(InvalidPluginError)
  })
})

describe('名前の規則', () => {
  test.each([
    ['bookmark', null],
    ['f482.bookmark', 'f482'],
    ['482f.bookmark', null],
    ['my-name.list-view', 'my-name'],
    ['A.b', null],
    ['a.b.c', null],
  ])('%s の作者', (name, author) => {
    expect(authorOf(name)).toBe(author)
  })

  test('作者の無い名前', () => {
    expect(() => parseManifest({ ...valid, name: 'bookmark' })).toThrow(
      InvalidPluginError
    )
  })

  test('テーブル名の接頭辞は作者どうしで重ならない', () => {
    expect(tablePrefixOf('a')).toBe('a__')
    expect(tablePrefixOf('a-b')).toBe('a_b__')
    expect('a_b__x'.startsWith(tablePrefixOf('a'))).toBe(false)
  })

  test('ビルトインの名前は . を含まず、テーブルの SQL の名前は __ を含まない', () => {
    for (const def of [
      ...Object.values(builtinPluginDefs),
      ...Object.values(builtinIndexDefs),
    ]) {
      expect(def.name).not.toContain('.')
      for (const table of Object.values(
        def.table as { [key in string]: TableDef<string, any> }
      )) {
        expect(sqlTableName(table)).not.toContain('__')
      }
    }
  })
})
