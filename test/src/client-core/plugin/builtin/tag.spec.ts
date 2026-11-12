import { describe, expect, test } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import * as tagTable from '@nomie/client-core/plugin/builtin/tag/table.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

type TagId = tagTable.Tag['id']

/** 他の端末 (既定は actor Y) で生成された tag プラグインの operation。lamport は省略すると seq と同じ */
function remoteTagOperation(
  props: Pick<StampedOperation, 'type' | 'body' | 'seq'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'tag',
    actor: 'Y',
    lamport: props.seq,
    version: 1,
    user: null,
    ...props,
  }
}

/** タグを 1 つ作った端末を用意する */
async function setupWithTag(name = 'todo') {
  const context = await setupPlugins(builtinPluginDefs)
  const exposed = context.pluginRuntime.expose(context.plugins)
  await exposed.tag.operator.saveTag(name, 'red')
  const tag = await context.plugins.tag.core.getTagByName(name)
  if (!tag) {
    throw new Error('tag is not saved')
  }
  const fetchTagRecords = () =>
    context.sqlStore.table(tagTable.tagsRecords)
      .select`ORDER BY record_id, tag_id`
  return { ...context, exposed, tag, fetchTagRecords }
}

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

  test('hasTag は、tagRecords の tagId と attached を and でつないだ条件を返す', async () => {
    const { plugins, tag } = await setupWithTag()

    expect(await plugins.tag.query.hasTag('todo')).toStrictEqual([
      {
        idColumn: tagTable.tagsRecords.columns.recordId,
        condition: {
          connection: 'and',
          conditions: [
            {
              column: tagTable.tagsRecords.columns.tagId,
              operator: 'in',
              value: [tag.id],
            },
            {
              column: tagTable.tagsRecords.columns.attached,
              operator: 'equal',
              value: true,
            },
          ],
        },
      },
    ])
  })
})

describe('tag の付け外し', () => {
  test('attach と detach は、tagId と recordId だけの operation を 1 つずつ生成する', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)
    const tagId = tagTable.tags.columns.id.as('tag-1')

    expect(await plugins.tag.operation.attach(tagId, 'record-1')).toEqual([
      { plugin: 'tag', type: 'attach', body: { tagId, recordId: 'record-1' } },
    ])
    expect(await plugins.tag.operation.detach(tagId, 'record-1')).toEqual([
      { plugin: 'tag', type: 'detach', body: { tagId, recordId: 'record-1' } },
    ])
  })

  test('tagId にただの string を渡すと型エラーになる', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(() =>
      plugins.tag.operation.attach(
        // @ts-expect-error -- tags.id の型でない文字列
        'tag-1',
        'record-1'
      )
    ).toBeTypeOf('function')
    expect(() =>
      plugins.tag.operation.detach(
        // @ts-expect-error -- tags.id の型でない文字列
        'tag-1',
        'record-1'
      )
    ).toBeTypeOf('function')
  })

  test('付けると getTagsByRecordId が返し、外すと返さない (record の存在は検査しない)', async () => {
    const { plugins, exposed, tag, fetchTagRecords } = await setupWithTag()

    // record-1 はどのプラグインにも無い
    await exposed.tag.operator.attach(tag.id, 'record-1')
    const attached = await plugins.tag.core.getTagsByRecordId('record-1')
    expect(attached).toStrictEqual([tag])
    assertIsNotAny(attached).is<{ id: TagId; name: string; color: string }[]>()

    await exposed.tag.operator.detach(tag.id, 'record-1')
    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toStrictEqual(
      []
    )
    // 外した組も行を残す
    expect(await fetchTagRecords()).toMatchObject([
      { tagId: tag.id, recordId: 'record-1', attached: false },
    ])
  })

  test('複数のタグのうち、付いているものだけを名前の順に返す', async () => {
    const { plugins, exposed, tag } = await setupWithTag('b-todo')
    await exposed.tag.operator.saveTag('a-later', 'blue')
    await exposed.tag.operator.saveTag('c-done', 'green')
    const later = (await plugins.tag.core.getTagByName('a-later'))!
    const done = (await plugins.tag.core.getTagByName('c-done'))!

    await exposed.tag.operator.attach(done.id, 'record-1')
    await exposed.tag.operator.attach(tag.id, 'record-1')
    await exposed.tag.operator.attach(later.id, 'record-1')
    await exposed.tag.operator.attach(later.id, 'record-2')
    await exposed.tag.operator.detach(tag.id, 'record-1')

    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toStrictEqual([
      later,
      done,
    ])
    expect(await plugins.tag.core.getTagsByRecordId('record-3')).toStrictEqual(
      []
    )
  })

  test('手元の operator は、無いタグを指定すると reject し、ログにも tagRecords にも残さない', async () => {
    const { pluginRuntime, plugins, sqlStore } =
      await setupPlugins(builtinPluginDefs)
    const exposed = pluginRuntime.expose(plugins)
    const unknown = tagTable.tags.columns.id.as('unknown')

    await expect(
      exposed.tag.operator.attach(unknown, 'record-1')
    ).rejects.toThrow('has not arrived')
    await expect(
      exposed.tag.operator.detach(unknown, 'record-1')
    ).rejects.toThrow('has not arrived')

    expect(await sqlStore.sql`SELECT id FROM operations`.fetch()).toEqual([])
    expect(await sqlStore.table(tagTable.tagsRecords).select``).toEqual([])
  })

  test('遅れて届いた古い attach は、後の detach を覆さない (どちらも applied)', async () => {
    const { plugins, pluginRuntime, operationLog, tag, fetchTagRecords } =
      await setupWithTag()
    const body = { tagId: tag.id, recordId: 'record-1' }
    const attach = remoteTagOperation({ type: 'attach', body, seq: 1 })
    const detach = remoteTagOperation({ type: 'detach', body, seq: 2 })

    await pluginRuntime.applyReceived([detach])
    await pluginRuntime.applyReceived([attach])

    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toEqual([])
    expect(await operationLog.getStatus(attach.id)).toBe('applied')
    expect(await operationLog.getStatus(detach.id)).toBe('applied')
    expect(await fetchTagRecords()).toStrictEqual([
      {
        ...body,
        attached: false,
        lamport: detach.lamport,
        operationId: detach.id,
      },
    ])
  })

  test('付いていない組の detach も行を作り、それより前の attach が後から届いても付かない', async () => {
    const { plugins, pluginRuntime, tag, fetchTagRecords } =
      await setupWithTag()
    const body = { tagId: tag.id, recordId: 'record-1' }
    const attach = remoteTagOperation({ type: 'attach', body, seq: 1 })
    const detach = remoteTagOperation({
      type: 'detach',
      body,
      seq: 1,
      actor: 'Z',
      lamport: 5,
    })

    await pluginRuntime.applyReceived([detach])
    expect(await fetchTagRecords()).toMatchObject([
      { ...body, attached: false, operationId: detach.id },
    ])

    await pluginRuntime.applyReceived([attach])
    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toEqual([])
  })

  test('lamport が同じなら id の後の方を採用する', async () => {
    const { plugins, pluginRuntime, tag } = await setupWithTag()
    const body = { tagId: tag.id, recordId: 'record-1' }
    const [firstId, secondId] = [uuidv7(), uuidv7()].sort()
    const detach = remoteTagOperation({
      type: 'detach',
      body,
      seq: 1,
      lamport: 7,
      id: firstId,
    })
    const attach = remoteTagOperation({
      type: 'attach',
      body,
      seq: 1,
      actor: 'Z',
      lamport: 7,
      id: secondId,
    })

    await pluginRuntime.applyReceived([attach])
    await pluginRuntime.applyReceived([detach])

    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toStrictEqual([
      tag,
    ])
  })

  test('タグより先に届いた attach は waiting になり、saveTag の適用のあとで applied になる', async () => {
    const { plugins, pluginRuntime, operationLog, sqlStore } =
      await setupPlugins(builtinPluginDefs)
    const tagId = tagTable.tags.columns.id.as(crypto.randomUUID())
    const saveTag = remoteTagOperation({
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'red' },
      seq: 1,
    })
    const attach = remoteTagOperation({
      type: 'attach',
      body: { tagId, recordId: 'record-1' },
      seq: 2,
    })
    const detach = remoteTagOperation({
      type: 'detach',
      body: { tagId, recordId: 'record-2' },
      seq: 3,
    })

    await pluginRuntime.applyReceived([attach, detach])
    expect(await operationLog.getStatus(attach.id)).toBe('waiting')
    expect(await operationLog.getStatus(detach.id)).toBe('waiting')
    expect(await sqlStore.table(tagTable.tagsRecords).select``).toEqual([])

    await pluginRuntime.applyReceived([saveTag])
    expect(await operationLog.getStatus(attach.id)).toBe('applied')
    expect(await operationLog.getStatus(detach.id)).toBe('applied')
    expect(await plugins.tag.core.getTagsByRecordId('record-1')).toMatchObject([
      { id: tagId, name: 'todo' },
    ])
    expect(await plugins.tag.core.getTagsByRecordId('record-2')).toEqual([])
  })

  test('同じ組の付け外しは、届く順によらず同じ tagRecords に収束する', async () => {
    const tagId = tagTable.tags.columns.id.as(crypto.randomUUID())
    const saveTag = remoteTagOperation({
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'red' },
      seq: 1,
    })
    const body = { tagId, recordId: 'record-1' }
    const otherBody = { tagId, recordId: 'record-2' }
    // Y と Z が並行に付け外しする (lamport が同じものを含む)
    const toggles = [
      remoteTagOperation({ type: 'attach', body, seq: 2 }),
      remoteTagOperation({ type: 'detach', body, seq: 3 }),
      remoteTagOperation({ type: 'attach', body, seq: 4 }),
      remoteTagOperation({ type: 'detach', body: otherBody, seq: 5 }),
      remoteTagOperation({
        type: 'attach',
        body,
        seq: 1,
        actor: 'Z',
        lamport: 3,
      }),
      remoteTagOperation({
        type: 'detach',
        body,
        seq: 2,
        actor: 'Z',
        lamport: 4,
      }),
      remoteTagOperation({
        type: 'attach',
        body: otherBody,
        seq: 3,
        actor: 'Z',
        lamport: 5,
      }),
    ]
    const orders = [
      [saveTag, ...toggles],
      // タグが最後に届く (それまでの付け外しは waiting で待つ)
      [...toggles.toReversed(), saveTag],
      [...toggles.slice(3), saveTag, ...toggles.slice(0, 3).toReversed()],
    ]

    const results = []
    for (const order of orders) {
      const { pluginRuntime, operationLog, sqlStore } =
        await setupPlugins(builtinPluginDefs)
      // 1 件ずつ受信させる
      for (const operation of order) {
        await pluginRuntime.applyReceived([operation])
      }
      for (const operation of order) {
        expect(await operationLog.getStatus(operation.id)).toBe('applied')
      }
      results.push(
        await sqlStore.table(tagTable.tagsRecords)
          .select`ORDER BY record_id, tag_id`
      )
    }

    // 組ごとに、(lamport, id) が最も後の operation の付け外しになる
    const last = (recordId: string) =>
      toggles
        .filter((o) => (o.body as typeof body).recordId === recordId)
        .toSorted(compareOperations)
        .at(-1)!
    const expected = ['record-1', 'record-2'].map((recordId) => ({
      tagId,
      recordId,
      attached: last(recordId).type === 'attach',
      lamport: last(recordId).lamport,
      operationId: last(recordId).id,
    }))
    for (const result of results) {
      expect(result).toStrictEqual(expected)
    }
  })

  test('同じ operation をもう一度 consume しても行は変わらない', async () => {
    const { pluginManager, tag, fetchTagRecords } = await setupWithTag()
    const plugin = pluginManager.getPluginByName('tag')!
    const body = { tagId: tag.id, recordId: 'record-1' }
    const { seq: _seq, ...attach } = remoteTagOperation({
      type: 'attach',
      body,
      seq: 1,
      lamport: 100,
    })
    const { seq: _seq2, ...detach } = remoteTagOperation({
      type: 'detach',
      body,
      seq: 2,
      lamport: 101,
    })

    await plugin.consume(attach)
    await plugin.consume(detach)
    const rows = await fetchTagRecords()
    expect(rows).toMatchObject([{ attached: false, operationId: detach.id }])

    // 再試行や作り直しの replay
    await plugin.consume(attach)
    await plugin.consume(detach)
    expect(await fetchTagRecords()).toStrictEqual(rows)
  })
})
