import type { RecordType } from '@nomie/client-web/src/shell/record-types.ts'
import {
  defaultScreen,
  findRecordScreen,
  registerUiPlugins,
  uiPlugins,
  type RecordScreen,
} from '@nomie/client-web/src/shell/ui-plugins.ts'
import type { UiPlugin } from '@nomie/client-web/src/ui/define-ui.ts'
import { describe, expect, test } from 'vitest'

function plugin(name: string): UiPlugin {
  return { name, plugins: {}, components: {} }
}

describe('UI プラグインの登録', () => {
  test('名前で引く登録を作る', () => {
    const a = plugin('a')
    const b = plugin('b')
    const registry = registerUiPlugins([a, b])
    expect(registry.get('a')).toBe(a)
    expect(registry.get('b')).toBe(b)
    expect(registry.get('c')).toBeUndefined()
  })

  test('名前が空・予約語 (r)・重なりなら例外', () => {
    expect(() => registerUiPlugins([plugin('')])).toThrow(
      'the name of a UI plugin is empty'
    )
    expect(() => registerUiPlugins([plugin('r')])).toThrow(
      'the name of a UI plugin is reserved: r'
    )
    expect(() => registerUiPlugins([plugin('a'), plugin('a')])).toThrow(
      'the name of a UI plugin is duplicated: a'
    )
  })

  test('外枠は chat と note の UI プラグインを登録し、既定の画面は chat/timeline?q=@type:messages', () => {
    expect([...uiPlugins.keys()]).toEqual(['chat', 'note'])
    expect(Object.keys(uiPlugins.get('chat')!.components)).toEqual(['timeline'])
    expect(Object.keys(uiPlugins.get('note')!.components)).toEqual(['view'])
    expect(defaultScreen).toEqual({
      ui: 'chat',
      screen: 'timeline',
      query: { q: '@type:messages' },
    })
  })

  test('1 件の表は、message を note の画面で開き、知らない type は持たない。表が一覧の type を欠くと型エラー', () => {
    expect(findRecordScreen('messages')?.('m1')).toEqual({
      ui: 'note',
      screen: 'view',
      query: { id: 'm1' },
    })
    expect(findRecordScreen('nope')).toBeUndefined()
    expect(findRecordScreen('constructor')).toBeUndefined()
    // @ts-expect-error messages の行き先が無い
    const missing: { readonly [type in RecordType]: RecordScreen } = {}
    expect(missing).toEqual({})
  })
})
