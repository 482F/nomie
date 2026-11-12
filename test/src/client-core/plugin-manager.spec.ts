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
    // tag は searchable に依存する。searchable は登録するが、getPlugins に渡さない
    const { pluginManager } = await setupPlugins({})
    await pluginManager.registerPlugin(tagPluginDef)
    await pluginManager.registerPlugin(searchablePluginDef)
    await pluginManager.getPlugins({ tag: tagPluginDef })

    expect(pluginManager.getPluginNames().sort()).toEqual(['searchable', 'tag'])
  })

  test('getPlugins の前は空', async () => {
    const { pluginManager } = await setupPlugins({})
    await pluginManager.registerPlugin(searchablePluginDef)

    expect(pluginManager.getPluginNames()).toEqual([])
  })
})

describe('同じ名前のプラグイン', () => {
  // ビルトインの tag と同じ名前の、別の定義
  const anotherTagPluginDef = definePlugin({
    definer: (createDefiner) =>
      createDefiner()
        .name('tag')
        .schema(() => ({ other: { version: 1, body: {} } }))
        .consumer({ async other() {} })
        .operation({ other: () => [{}] })
        .define(),
  })

  test('既に取得したプラグインと同じ名前の別のプラグインを取得すると、エラーになり、名前から引けるプラグインは置き換わらない', async () => {
    const { pluginManager, plugins } = await setupPlugins(builtinPluginDefs)
    await pluginManager.registerPlugin(anotherTagPluginDef)

    await expect(
      pluginManager.getPlugins({ another: anotherTagPluginDef })
    ).rejects.toThrowError("another plugin named 'tag' is already loaded")

    expect(pluginManager.getPluginByName('tag')).toBe(plugins.tag)
    expect(pluginManager.getPluginNames().sort()).toEqual(['searchable', 'tag'])
  })

  test('同じ getPlugins で同じ名前の別のプラグインを取得すると、エラーになり、どちらも名前から引けない', async () => {
    const { pluginManager } = await setupPlugins({})
    await pluginManager.registerPlugin(tagPluginDef)
    await pluginManager.registerPlugin(searchablePluginDef)
    await pluginManager.registerPlugin(anotherTagPluginDef)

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
    await pluginManager.registerPlugin(tagPluginDef)
    await pluginManager.registerPlugin(searchablePluginDef)
    const { tag } = await pluginManager.getPlugins({ tag: tagPluginDef })
    const searchableAsDependency = pluginManager.getPluginByName('searchable')

    const { searchable } = await pluginManager.getPlugins({
      searchable: searchablePluginDef,
    })

    expect(searchable).toBe(searchableAsDependency)
    expect(pluginManager.getPluginByName('tag')).toBe(tag)
  })
})
