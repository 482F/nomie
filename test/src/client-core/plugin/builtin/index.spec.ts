import { describe, expect, test } from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

describe('ビルトインのプラグインの一覧', () => {
  test('tag と searchable があり、キーはそれぞれのプラグインの名前と等しい', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(Object.keys(plugins).sort()).toEqual(['searchable', 'tag'])
    for (const [key, plugin] of Object.entries(plugins)) {
      expect(plugin.name).toBe(key)
    }
  })
})
