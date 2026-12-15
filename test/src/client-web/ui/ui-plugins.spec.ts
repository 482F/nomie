import {
  defaultScreen,
  registerUiPlugins,
  uiPlugins,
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

  test('外枠は message の UI プラグインを登録し、既定の画面は message/timeline?q=@type:messages', () => {
    expect([...uiPlugins.keys()]).toEqual(['message'])
    expect(Object.keys(uiPlugins.get('message')!.components)).toEqual([
      'timeline',
    ])
    expect(defaultScreen).toEqual({
      ui: 'message',
      screen: 'timeline',
      query: { q: '@type:messages' },
    })
  })
})
