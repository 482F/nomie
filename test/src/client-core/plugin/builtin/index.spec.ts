import { describe, expect, test } from 'vitest'
import {
  builtinIndexDefs,
  builtinPluginDefs,
} from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

describe('ビルトインのプラグインの一覧', () => {
  test('プラグインの一覧には message・tag・user が、索引の提供者の一覧には searchable があり、キーはそれぞれの名前と等しい', async () => {
    const { plugins, pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(Object.keys(plugins).sort()).toEqual(['message', 'tag', 'user'])
    for (const [key, plugin] of Object.entries(plugins)) {
      expect(plugin.name).toBe(key)
    }
    expect(Object.keys(builtinIndexDefs).sort()).toEqual(['searchable'])
    for (const [key, indexDef] of Object.entries(builtinIndexDefs)) {
      expect(indexDef.name).toBe(key)
      // ビルトインのプラグインが宣言して読み込まれる
      expect(pluginManager.getIndexByName(key)?.name).toBe(key)
    }
  })
})
