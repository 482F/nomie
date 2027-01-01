import type { RecordType } from '@nomie/client-web/src/shell/record-types.ts'
import {
  addCopyUiPlugins,
  defaultScreen,
  findRecordScreen,
  registerUiPlugins,
  uiPlugins,
  uiPluginsOf,
  type RecordScreen,
} from '@nomie/client-web/src/shell/ui-plugins.ts'
import type { UiPlugin } from '@nomie/client-web/src/ui/define-ui.ts'
import { describe, expect, test } from 'vitest'

function plugin(name: string): UiPlugin {
  return { name, plugins: {}, components: {} }
}

describe('写しの UI プラグイン', () => {
  test('ビルトインの後に加える', () => {
    const registry = new Map(registerUiPlugins([plugin('chat')]))
    const a = plugin('f482.a')
    const b = plugin('f482.b')
    addCopyUiPlugins(registry, 'f482.bookmark', [a, b])
    expect([...registry.keys()]).toStrictEqual(['chat', 'f482.a', 'f482.b'])
    expect(registry.get('f482.a')).toBe(a)
  })

  test.each([
    ['ビルトインと重なる', ['chat'], 'must be named f482.<name>'],
    ['作者が違う', ['g.a'], 'must be named f482.<name>'],
    ['空', [''], 'must be named f482.<name>'],
    ['予約語', ['r'], 'must be named f482.<name>'],
    ['登録と重なる', ['f482.a'], 'is duplicated: f482.a'],
    ['写しの中で重なる', ['f482.b', 'f482.b'], 'is duplicated: f482.b'],
  ])('%s名前なら 1 つも加えずに例外', (_, names, message) => {
    const registry = new Map(registerUiPlugins([plugin('chat')]))
    addCopyUiPlugins(registry, 'f482.other', [plugin('f482.a')])
    const before = [...registry.keys()]
    expect(() =>
      addCopyUiPlugins(registry, 'f482.bookmark', [
        plugin('f482.c'),
        ...names.map(plugin),
      ])
    ).toThrow(message)
    expect([...registry.keys()]).toStrictEqual(before)
  })

  test('入口の uiPlugins を UI プラグインの配列として読む', () => {
    const a = plugin('f482.a')
    expect(uiPluginsOf({ uiPlugins: [a] })).toStrictEqual([a])
    for (const module of [
      {},
      { uiPlugins: a },
      { uiPlugins: [null] },
      { uiPlugins: [{ name: 1, plugins: {}, components: {} }] },
      { uiPlugins: [{ name: 'f482.a', plugins: null, components: {} }] },
      { uiPlugins: [{ name: 'f482.a', plugins: {}, components: null }] },
      { uiPlugins: [{ name: 'f482.a', components: {} }] },
      { uiPlugins: [{ name: 'f482.a', plugins: {} }] },
    ]) {
      expect(() => uiPluginsOf(module)).toThrow(
        "the ui entry must export 'uiPlugins'"
      )
    }
  })
})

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
    expect(Object.keys(uiPlugins.get('chat')!.components)).toEqual([
      'timeline',
      'channels',
      'channel',
      'channelSettings',
    ])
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
