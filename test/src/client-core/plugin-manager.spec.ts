import { describe, expect, test } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { searchablePluginDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { setupPlugins } from '../helper/client-core.ts'

describe('getPluginNames', () => {
  test('getPlugins で読み込んだプラグインの名前を返す', async () => {
    const { pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(
      assertIsNotAny(pluginManager.getPluginNames()).is<string[]>().sort()
    ).toEqual(['searchable', 'tag'])
  })

  test('他のプラグインの依存として読み込んだプラグインも含む', async () => {
    // tag は searchable に依存する。searchable は getPlugins に渡さない
    const { pluginManager } = await setupPlugins({})
    await pluginManager.getPlugins({ tag: tagPluginDef })

    expect(pluginManager.getPluginNames().sort()).toEqual(['searchable', 'tag'])
  })

  test('getPlugins の前は空', async () => {
    const { pluginManager } = await setupPlugins({})

    expect(pluginManager.getPluginNames()).toEqual([])
  })
})

describe('同じ名前のプラグイン', () => {
  // ビルトインの tag と同じ名前の、別の定義
  const anotherTagPluginDef = definePlugin()
    .name('tag')
    .schema(() => ({ other: { version: 1, body: {} } }))
    .consumer(() => ({ async other() {} }))
    .operation(() => ({ other: () => [{}] }))
    .define()

  test('既に取得したプラグインと同じ名前の別のプラグインを取得すると、エラーになり、名前から引けるプラグインは置き換わらない', async () => {
    const { pluginManager, plugins } = await setupPlugins(builtinPluginDefs)

    await expect(
      pluginManager.getPlugins({ another: anotherTagPluginDef })
    ).rejects.toThrowError("another plugin named 'tag' is already loaded")

    expect(pluginManager.getPluginByName('tag')).toBe(plugins.tag)
    expect(pluginManager.getPluginNames().sort()).toEqual(['searchable', 'tag'])
  })

  test('同じ getPlugins で同じ名前の別のプラグインを取得すると、エラーになり、どちらも名前から引けない', async () => {
    const { pluginManager } = await setupPlugins({})

    await expect(
      pluginManager.getPlugins({
        another: anotherTagPluginDef,
        tag: tagPluginDef,
      })
    ).rejects.toThrowError("another plugin named 'tag' is already loaded")

    expect(pluginManager.getPluginByName('tag')).toBeUndefined()
  })

  test('同じ定義を再び取得しても、エラーにならず、同じインスタンスが返る', async () => {
    const { pluginManager, plugins } = await setupPlugins(builtinPluginDefs)

    const again = await pluginManager.getPlugins({
      tag: tagPluginDef,
      searchable: searchablePluginDef,
    })

    expect(again.tag).toBe(plugins.tag)
    expect(again.searchable).toBe(plugins.searchable)
    expect(pluginManager.getPluginByName('tag')).toBe(plugins.tag)
  })

  test('他のプラグインの依存として取得した定義を、あとで直接取得してもエラーにならない', async () => {
    // tag は searchable に依存する
    const { pluginManager } = await setupPlugins({})
    const { tag } = await pluginManager.getPlugins({ tag: tagPluginDef })
    const searchableAsDependency = pluginManager.getPluginByName('searchable')

    const { searchable } = await pluginManager.getPlugins({
      searchable: searchablePluginDef,
    })

    expect(searchable).toBe(searchableAsDependency)
    expect(pluginManager.getPluginByName('tag')).toBe(tag)
  })
})

describe('読み込み', () => {
  test('getPluginByName は getPlugins が返したものと同じインスタンスを返し、読み込んでいない名前は undefined', async () => {
    const { pluginManager, plugins } = await setupPlugins(builtinPluginDefs)

    expect(pluginManager.getPluginByName('tag')).toBe(plugins.tag)
    expect(pluginManager.getPluginByName('unknown')).toBeUndefined()
  })

  test('依存先の定義だけを渡さなくても、依存先を定義からたどって読み込む', async () => {
    const { pluginManager } = await setupPlugins({})

    await pluginManager.getPlugins({ tag: tagPluginDef })

    expect(pluginManager.getPluginByName('searchable')).toBeDefined()
  })

  test('依存先面の operation を使えるように、依存先を先に読み込む', async () => {
    const { plugins, consume } = await setupPlugins({ tag: tagPluginDef })

    // tag の operation は searchable の依存先面の operation を呼ぶ
    await consume(await plugins.tag.operation.saveTag('todo', 'red'))

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
    })
  })

  test('table に宣言したテーブルを作るので、読み込み直後に core で読むと空の結果が返る', async () => {
    const { plugins } = await setupPlugins({ tag: tagPluginDef })

    expect(await plugins.tag.core.getTagByName('todo')).toBeUndefined()
    expect(await plugins.tag.query.hasTag('todo')).toEqual([])
  })

  test('repository の read と write のキーが重なると、読み込みがエラーになる', async () => {
    const overlappedPluginDef = definePlugin()
      .name('overlapped')
      .repository({
        read: () => ({ same: () => 1 }),
        write: () => ({ same: () => 2 }),
      })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()

    await expect(
      setupPlugins({ overlapped: overlappedPluginDef })
    ).rejects.toThrowError(
      "read and write of overlapped plugin's repository have the same keys: [same]"
    )
  })

  test('依存の循環は、読み込みがエラーになる', async () => {
    const a = definePlugin()
      .name('a')
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()
    // 素のデータなので、依存を後から書き換えて循環を作る
    const b = { ...a, name: 'b', dependencies: { a } }
    Object.assign(a, { dependencies: { b } })

    await expect(setupPlugins({ a })).rejects.toThrowError(
      'circular dependency of plugins: a -> b -> a'
    )
  })
})
