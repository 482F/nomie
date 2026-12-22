import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  builtinIndexDefs,
  builtinPluginDefs,
} from '@nomie/client-core/plugin/builtin/index.ts'
import * as messageTable from '@nomie/client-core/plugin/builtin/message/table.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

describe('ビルトインのプラグインの一覧', () => {
  test('プラグインの一覧には message・tag・user が、索引の提供者の一覧には searchable と text があり、キーはそれぞれの名前と等しい', async () => {
    const { plugins, pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(Object.keys(plugins).sort()).toEqual(['message', 'tag', 'user'])
    for (const [key, plugin] of Object.entries(plugins)) {
      expect(plugin.name).toBe(key)
    }
    expect(Object.keys(builtinIndexDefs).sort()).toEqual(['searchable', 'text'])
    for (const [key, indexDef] of Object.entries(builtinIndexDefs)) {
      expect(indexDef.name).toBe(key)
      // ビルトインのプラグインが宣言して読み込まれる
      expect(pluginManager.getIndexByName(key)?.name).toBe(key)
    }
  })
})

describe('ビルトインの 1 件の読み取り', () => {
  test('message の getMessage、user の getUser、tag の getTagByName は、無い ID・handle・名前で null を返す', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(
      await plugins.message.core.getMessage(
        messageTable.messages.columns.id.as(uuidv7())
      )
    ).toBeNull()
    expect(await plugins.user.core.getUser('nobody')).toBeNull()
    expect(await plugins.tag.core.getTagByName('nothing')).toBeNull()
  })
})
