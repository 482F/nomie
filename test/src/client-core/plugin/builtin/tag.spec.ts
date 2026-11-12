import { describe, expect, test } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

describe('tag', () => {
  test('saveTag produces tag and searchable operations', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    const operations = await plugins.tag.operation.saveTag('todo', 'red')

    expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'tag', type: 'saveTag' },
      { plugin: 'searchable', type: 'saveRecord' },
    ])
    const [tagOperation, searchableOperation] = operations
    // tag の ID と searchable の recordId は同じレコードを指す
    expect(searchableOperation?.body.recordId).toBe(tagOperation?.body.tagId)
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

  test('hasTag returns no query for an unknown tag', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(await plugins.tag.query.hasTag('unknown')).toEqual([])
  })
})
