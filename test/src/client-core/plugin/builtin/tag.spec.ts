import { describe, expect, test } from 'vitest'
import { uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

describe('tag', () => {
  test('saveTag produces only the tag operation', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    const operations = await plugins.tag.operation.saveTag('todo', 'red')

    expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'tag', type: 'saveTag' },
    ])
    expect(Object.keys(operations[0]!.body).sort()).toEqual([
      'color',
      'name',
      'tagId',
    ])
  })

  test('consume saves the tag', async () => {
    const { plugins, consume } = await setupPlugins(builtinPluginDefs)

    // operation を生成しただけでは保存されない
    const operations = await plugins.tag.operation.saveTag('todo', 'red')
    expect(await plugins.tag.core.getTagByName('todo')).toBeUndefined()

    await consume(operations)

    const tag = await plugins.tag.core.getTagByName('todo')
    expect(tag).toMatchObject({ name: 'todo', color: 'red' })
    assertIsNotAny(tag?.name).is<string | undefined>()
  })

  test('consume registers the tag as a searchable record', async () => {
    const { plugins, pluginRuntime, sqlStore } =
      await setupPlugins(builtinPluginDefs)

    await pluginRuntime.expose(plugins).tag.operator.saveTag('todo', 'red')

    const [operation] = await sqlStore.sql`
      SELECT id, body FROM operations
    `.fetch<{ id: string; body: string }>()
    const tagId = (JSON.parse(operation!.body) as { tagId: string }).tagId
    expect(
      await sqlStore.table(searchableTable.records).select``
    ).toStrictEqual([
      {
        id: tagId,
        source: 'tag',
        type: 'tags',
        createdAt: uuidv7Timestamp(operation!.id),
      },
    ])
  })

  test('hasTag returns no query for an unknown tag', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(await plugins.tag.query.hasTag('unknown')).toEqual([])
  })
})
