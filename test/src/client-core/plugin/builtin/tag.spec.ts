import { describe, expect, test } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  addTagByName,
  attachTagByName,
} from '@nomie/client-core/plugin/builtin/tag/attach-by-name.ts'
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
    expect(operations[0]!.body).toStrictEqual({
      tagId: 'tag:todo',
      name: 'todo',
      color: 'red',
    })
  })

  test('consume saves the tag', async () => {
    const { plugins, consume } = await setupPlugins(builtinPluginDefs)

    // operation を生成しただけでは保存されない
    const operations = await plugins.tag.operation.saveTag('todo', 'red')
    expect(await plugins.tag.core.getTagByName('todo')).toBeNull()

    await consume(operations)

    const tag = await plugins.tag.core.getTagByName('todo')
    expect(tag).toStrictEqual({
      id: 'tag:todo',
      name: 'todo',
      displayName: 'todo',
      color: 'red',
    })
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
    assertIsNotAny(attached).is<
      { id: TagId; name: string; displayName: string; color: string }[]
    >()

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
    const tagId = tagTable.tags.columns.id.as('tag:todo')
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

describe('タグ ID と名前', () => {
  test('規則に合わない名前の saveTag は reject し、ログにも tags にも残さない', async () => {
    const { plugins, pluginRuntime, sqlStore } =
      await setupPlugins(builtinPluginDefs)
    const exposed = pluginRuntime.expose(plugins)

    for (const name of ['Todo', '', '#todo', 'a b', 'to​do']) {
      await expect(exposed.tag.operator.saveTag(name, 'red')).rejects.toThrow()
    }
    expect(await sqlStore.sql`SELECT id FROM operations`.fetch()).toEqual([])
    expect(await sqlStore.table(tagTable.tags).select``).toEqual([])
  })

  test('1,000 文字の名前のタグも作れ、ID は tag: + 名前', async () => {
    const name = 'a'.repeat(1000)
    const { tag } = await setupWithTag(name)

    expect(tag).toMatchObject({ id: `tag:${name}`, name, displayName: name })
  })

  test('同じ名前の 2 つの saveTag をログの順と逆の順に受信すると、色と検索対象の作成時刻はログの順で前のもの', async () => {
    const { plugins, pluginRuntime, sqlStore } =
      await setupPlugins(builtinPluginDefs)
    const tagId = tagTable.tags.columns.id.as('tag:todo')
    const [firstId, secondId] = [uuidv7(), uuidv7()].sort()
    const first = remoteTagOperation({
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'red' },
      seq: 1,
      lamport: 3,
      id: firstId,
    })
    const second = remoteTagOperation({
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'blue' },
      seq: 1,
      actor: 'Z',
      lamport: 3,
      id: secondId,
    })

    await pluginRuntime.applyReceived([second])
    await pluginRuntime.applyReceived([first])

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      color: 'red',
    })
    expect(
      await sqlStore.table(searchableTable.records).select``
    ).toStrictEqual([
      {
        id: tagId,
        source: 'tag',
        type: 'tags',
        createdAt: uuidv7Timestamp(firstId!),
      },
    ])
  })

  test('ID と名前の合わない saveTag、ランダムな ID の saveTag、名前が空の saveTag の受信は ignored', async () => {
    const { pluginRuntime, operationLog, sqlStore } =
      await setupPlugins(builtinPluginDefs)
    const operations = [
      { tagId: 'tag:todo', name: 'forged' },
      { tagId: crypto.randomUUID(), name: 'todo' },
      { tagId: 'tag:', name: '' },
      { tagId: 'tag:#todo', name: '#todo' },
      { tagId: 'tag:a b', name: 'a b' },
    ].map(({ tagId, name }, i) =>
      remoteTagOperation({
        type: 'saveTag',
        body: { tagId: tagTable.tags.columns.id.as(tagId), name, color: '' },
        seq: i + 1,
      })
    )

    await pluginRuntime.applyReceived(operations)

    for (const { id } of operations) {
      expect(await operationLog.getStatus(id)).toBe('ignored')
    }
    expect(await sqlStore.table(tagTable.tags).select``).toEqual([])
  })

  test('consumer は、同じ名前で別の ID の行があると throw し (broken)、既にある行は変えない', async () => {
    const { pluginManager, sqlStore } = await setupPlugins(builtinPluginDefs)
    const plugin = pluginManager.getPluginByName('tag')!
    // allow を通らない形の行 (ID が tag: + 名前でない) を表に直接書く
    await sqlStore.table(tagTable.tags).saveAll([
      {
        id: tagTable.tags.columns.id.as('other'),
        name: 'todo',
        color: 'blue',
        operationId: uuidv7(),
        lamport: 1,
        initialDisplayName: null,
        initialLamport: null,
        initialOperationId: null,
        renamedName: null,
        renameLamport: null,
        renameOperationId: null,
      },
    ])
    const before = await sqlStore.table(tagTable.tags).select``
    const { seq: _seq, ...saveTag } = remoteTagOperation({
      type: 'saveTag',
      body: {
        tagId: tagTable.tags.columns.id.as('tag:todo'),
        name: 'todo',
        color: 'red',
      },
      seq: 1,
    })

    await expect(plugin.consume(saveTag)).rejects.toThrow('already used')
    expect(await sqlStore.table(tagTable.tags).select``).toStrictEqual(before)
  })

  test('getTagByName と hasTag は、名前の規則を検査せずに tag: + 名前で引く', async () => {
    const { plugins, pluginManager } = await setupPlugins(builtinPluginDefs)
    const plugin = pluginManager.getPluginByName('tag')!
    // 手元の規則には合わないが、他の端末 (Unicode の版の違うもの) が作りうる名前
    const name = 'Todo'
    const { seq: _seq, ...saveTag } = remoteTagOperation({
      type: 'saveTag',
      body: {
        tagId: tagTable.tags.columns.id.as(`tag:${name}`),
        name,
        color: '',
      },
      seq: 1,
    })
    await plugin.consume(saveTag)

    expect(await plugins.tag.core.getTagByName(name)).toMatchObject({
      id: `tag:${name}`,
    })
    expect(await plugins.tag.query.hasTag(name)).toHaveLength(1)
  })
})

describe('名前でタグを付ける', () => {
  test('手元に無いタグは、色が空の saveTag と attach をこの順に返す', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(
      await attachTagByName(
        plugins.tag,
        { name: 'todo', displayName: 'todo' },
        'record-1'
      )
    ).toStrictEqual([
      {
        plugin: 'tag',
        type: 'saveTag',
        body: { tagId: 'tag:todo', name: 'todo', color: '' },
      },
      {
        plugin: 'tag',
        type: 'attach',
        body: { tagId: 'tag:todo', recordId: 'record-1' },
      },
    ])
  })

  test('表示名が名前と違えば、saveTag・initDisplayName・attach をこの順に返す', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(
      await attachTagByName(
        plugins.tag,
        { name: 'iphone', displayName: 'iPhone' },
        'record-1'
      )
    ).toStrictEqual([
      {
        plugin: 'tag',
        type: 'saveTag',
        body: { tagId: 'tag:iphone', name: 'iphone', color: '' },
      },
      {
        plugin: 'tag',
        type: 'initDisplayName',
        body: { tagId: 'tag:iphone', displayName: 'iPhone' },
      },
      {
        plugin: 'tag',
        type: 'attach',
        body: { tagId: 'tag:iphone', recordId: 'record-1' },
      },
    ])
  })

  test('手元にあるタグは attach だけを返す', async () => {
    const { plugins } = await setupWithTag()

    expect(
      await attachTagByName(
        plugins.tag,
        { name: 'todo', displayName: 'ToDo' },
        'record-1'
      )
    ).toStrictEqual([
      {
        plugin: 'tag',
        type: 'attach',
        body: { tagId: 'tag:todo', recordId: 'record-1' },
      },
    ])
  })

  test('名前か表示名が規則に合わなければ throw する', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    for (const input of [
      { name: 'ToDo', displayName: 'ToDo' },
      { name: 'todo', displayName: '#todo' },
      { name: 'todo', displayName: '' },
    ]) {
      await expect(
        attachTagByName(plugins.tag, input, 'record-1')
      ).rejects.toThrow()
    }
  })

  test('手元に同じ名前のタグがあっても、名前か表示名が規則に合わなければ throw する', async () => {
    const { plugins, pluginRuntime, operationLog } = await setupWithTag()
    // 大文字・小文字の規則は Unicode の版に寄るので allow では見ない。別の版の端末が作った大文字の名前のタグは手元に入る
    const upper = remoteTagOperation({
      type: 'saveTag',
      body: {
        tagId: tagTable.tags.columns.id.as('tag:TODO'),
        name: 'TODO',
        color: '',
      },
      seq: 1,
    })
    await pluginRuntime.applyReceived([upper])
    expect(await operationLog.getStatus(upper.id)).toBe('applied')

    for (const input of [
      { name: 'TODO', displayName: 'TODO' },
      { name: 'todo', displayName: '' },
    ]) {
      await expect(
        attachTagByName(plugins.tag, input, 'record-1')
      ).rejects.toThrow()
    }
  })
})

describe('公開面から名前でタグを付ける', () => {
  /** ログにある tag の operation の type (記録した順) */
  async function loggedTypes(
    context: Awaited<ReturnType<typeof setupPlugins>>
  ) {
    return (
      await context.sqlStore.sql`
        SELECT type FROM operations WHERE plugin = 'tag' ORDER BY lamport, id
      `.fetch<{ type: string }>()
    ).map(({ type }) => type)
  }

  test('手元に無いタグは、作って最初の表示名を付けてから record に付ける', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    const exposed = context.pluginRuntime.expose(context.plugins)

    await addTagByName(
      exposed.tag,
      { name: 'iphone', displayName: 'iPhone' },
      'record-1'
    )

    expect(await loggedTypes(context)).toStrictEqual([
      'saveTag',
      'initDisplayName',
      'attach',
    ])
    expect(
      await context.plugins.tag.core.getTagsByRecordId('record-1')
    ).toMatchObject([{ name: 'iphone', displayName: 'iPhone', color: '' }])
  })

  test('表示名が名前と同じなら、最初の表示名を出さない', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    const exposed = context.pluginRuntime.expose(context.plugins)

    await addTagByName(exposed.tag, { name: 'b', displayName: 'b' }, 'record-1')

    expect(await loggedTypes(context)).toStrictEqual(['saveTag', 'attach'])
  })

  test('手元にあるタグは付けるだけで、表示名を変えない', async () => {
    const context = await setupWithTag()

    await addTagByName(
      context.exposed.tag,
      { name: 'todo', displayName: 'ToDo' },
      'record-1'
    )

    expect(await loggedTypes(context)).toStrictEqual(['saveTag', 'attach'])
    expect(
      await context.plugins.tag.core.getTagsByRecordId('record-1')
    ).toMatchObject([{ name: 'todo', displayName: 'todo', color: 'red' }])
  })

  test('作るか最初の表示名を出すのに失敗したら、そこで reject し、付けない', async () => {
    for (const failing of ['saveTag', 'initDisplayName'] as const) {
      const called: string[] = []
      const record = (name: string) => async () => {
        called.push(name)
        if (name === failing) {
          throw new Error(`${name} failed`)
        }
      }
      const tag = {
        core: { getTagByName: async () => null },
        operator: {
          saveTag: record('saveTag'),
          initDisplayName: record('initDisplayName'),
          attach: record('attach'),
        },
      }
      await expect(
        addTagByName(
          tag as unknown as Parameters<typeof addTagByName>[0],
          { name: 'b', displayName: 'B' },
          'record-1'
        )
      ).rejects.toThrow(`${failing} failed`)
      expect(called).not.toContain('attach')
    }
  })

  test('名前か表示名が規則に合わなければ、何も記録せずに throw する', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    const exposed = context.pluginRuntime.expose(context.plugins)

    for (const input of [
      { name: 'A B', displayName: 'A B' },
      { name: 'todo', displayName: '' },
    ]) {
      await expect(
        addTagByName(exposed.tag, input, 'record-1')
      ).rejects.toThrow()
    }
    expect(await loggedTypes(context)).toStrictEqual([])
  })
})

describe('複数の record に付いたタグの取得', () => {
  test('付いている (record, タグ) の組だけを、record の ID とタグの名前の順に返す', async () => {
    const { plugins, exposed, tag: b } = await setupWithTag('b')
    await exposed.tag.operator.saveTag('a', 'red')
    await exposed.tag.operator.rename(tagTable.tags.columns.id.as('tag:a'), 'A')
    await exposed.tag.operator.attach(b.id, 'record-1')
    await exposed.tag.operator.attach(
      tagTable.tags.columns.id.as('tag:a'),
      'record-1'
    )
    await exposed.tag.operator.attach(
      tagTable.tags.columns.id.as('tag:a'),
      'record-2'
    )
    await exposed.tag.operator.detach(b.id, 'record-1')

    expect(
      await plugins.tag.core.getTagsByRecordIds([
        'record-2',
        'record-1',
        'record-3',
      ])
    ).toStrictEqual([
      {
        recordId: 'record-1',
        id: 'tag:a',
        name: 'a',
        displayName: 'A',
        color: 'red',
      },
      {
        recordId: 'record-2',
        id: 'tag:a',
        name: 'a',
        displayName: 'A',
        color: 'red',
      },
    ])
  })

  test('空の配列には空の配列を返す', async () => {
    const { plugins } = await setupWithTag()

    expect(await plugins.tag.core.getTagsByRecordIds([])).toEqual([])
  })
})

describe('タグの表示名', () => {
  const tagId = tagTable.tags.columns.id.as('tag:todo')
  const saveTagBody = { tagId, name: 'todo', color: 'red' }

  /** 表示名の operation (actor Y、seq は lamport と同じ) */
  function displayNameOperation(
    type: 'initDisplayName' | 'rename',
    displayName: string,
    lamport: number,
    actor = 'Y'
  ) {
    return remoteTagOperation({
      type,
      body: { tagId, displayName },
      seq: lamport,
      lamport,
      actor,
    })
  }

  test('rename で表示名を変えると、名前はそのままで表示名が変わる', async () => {
    const { plugins, exposed } = await setupWithTag()

    await exposed.tag.operator.rename(tagId, 'ToDo')

    expect(await plugins.tag.core.getTagByName('todo')).toStrictEqual({
      id: 'tag:todo',
      name: 'todo',
      displayName: 'ToDo',
      color: 'red',
    })
  })

  test('initDisplayName と rename は、tagId と displayName だけの operation を 1 つずつ生成する', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)

    expect(
      await plugins.tag.operation.initDisplayName(tagId, 'ToDo')
    ).toStrictEqual([
      {
        plugin: 'tag',
        type: 'initDisplayName',
        body: { tagId, displayName: 'ToDo' },
      },
    ])
    expect(await plugins.tag.operation.rename(tagId, 'ToDo')).toStrictEqual([
      { plugin: 'tag', type: 'rename', body: { tagId, displayName: 'ToDo' } },
    ])
  })

  test('規則に合わない表示名の rename は reject し、ログに残さない', async () => {
    const { exposed, sqlStore } = await setupWithTag()
    const fetchOperationIds = () =>
      sqlStore.sql`SELECT id FROM operations ORDER BY id`.fetch()
    const before = await fetchOperationIds()

    for (const displayName of ['#todo', '', ' todo', 'a‮b']) {
      await expect(
        exposed.tag.operator.rename(tagId, displayName)
      ).rejects.toThrow()
    }
    expect(await fetchOperationIds()).toStrictEqual(before)
  })

  test('規則に合わない表示名では、initDisplayName と rename の operation の関数が throw する', async () => {
    const { plugins } = await setupWithTag()

    for (const displayName of ['#todo', '', ' todo', 'a‮b']) {
      await expect(
        plugins.tag.operation.initDisplayName(tagId, displayName)
      ).rejects.toThrow()
      await expect(
        plugins.tag.operation.rename(tagId, displayName)
      ).rejects.toThrow()
    }
  })

  test('2 つの initDisplayName をログの順と逆に受信すると、ログの順で前のものが残る (先勝ち)', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(builtinPluginDefs)
    await pluginRuntime.applyReceived([
      remoteTagOperation({ type: 'saveTag', body: saveTagBody, seq: 1 }),
    ])

    await pluginRuntime.applyReceived([
      displayNameOperation('initDisplayName', 'TODO', 5, 'Z'),
    ])
    await pluginRuntime.applyReceived([
      displayNameOperation('initDisplayName', 'ToDo', 4),
    ])

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      displayName: 'ToDo',
    })
  })

  test('2 つの rename とどちらより後の initDisplayName を、どの順に受信しても、ログの順で後の rename が表示名になる', async () => {
    const operations = [
      displayNameOperation('rename', 'ToDo', 2),
      displayNameOperation('rename', 'TODO', 3, 'Z'),
      displayNameOperation('initDisplayName', 'Todo', 9, 'W'),
    ]
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]
    for (const order of orders) {
      const { plugins, pluginRuntime } = await setupPlugins(builtinPluginDefs)
      await pluginRuntime.applyReceived([
        remoteTagOperation({ type: 'saveTag', body: saveTagBody, seq: 1 }),
      ])
      for (const i of order) {
        await pluginRuntime.applyReceived([operations[i]!])
      }
      expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
        displayName: 'TODO',
      })
    }
  })

  test('タグより先に届いた initDisplayName と rename は waiting になり、saveTag の後で applied になる', async () => {
    const { plugins, pluginRuntime, operationLog } =
      await setupPlugins(builtinPluginDefs)
    const init = displayNameOperation('initDisplayName', 'ToDo', 2)
    const rename = displayNameOperation('rename', 'TODO', 3)

    await pluginRuntime.applyReceived([init, rename])
    expect(await operationLog.getStatus(init.id)).toBe('waiting')
    expect(await operationLog.getStatus(rename.id)).toBe('waiting')

    await pluginRuntime.applyReceived([
      remoteTagOperation({
        type: 'saveTag',
        body: saveTagBody,
        seq: 1,
        actor: 'Z',
      }),
    ])
    expect(await operationLog.getStatus(init.id)).toBe('applied')
    expect(await operationLog.getStatus(rename.id)).toBe('applied')
    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      displayName: 'TODO',
    })
  })

  test('rename の後で、ログの順で前の saveTag を受信すると、色は前のものになり、表示名は rename のまま', async () => {
    const { plugins, pluginRuntime } = await setupPlugins(builtinPluginDefs)
    await pluginRuntime.applyReceived([
      remoteTagOperation({
        type: 'saveTag',
        body: saveTagBody,
        seq: 1,
        lamport: 5,
      }),
      displayNameOperation('rename', 'ToDo', 6),
    ])

    await pluginRuntime.applyReceived([
      remoteTagOperation({
        type: 'saveTag',
        body: { ...saveTagBody, color: 'blue' },
        seq: 1,
        actor: 'Z',
        lamport: 1,
      }),
    ])

    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      color: 'blue',
      displayName: 'ToDo',
    })
  })

  test('規則に合わない表示名の initDisplayName と rename の受信は ignored で、表示名は変わらない', async () => {
    const { plugins, pluginRuntime, operationLog } =
      await setupPlugins(builtinPluginDefs)
    await pluginRuntime.applyReceived([
      remoteTagOperation({ type: 'saveTag', body: saveTagBody, seq: 1 }),
    ])
    const forged = ['', 'a\u0007b', 'a‮b', '#todo'].flatMap(
      (displayName, i) => [
        displayNameOperation('initDisplayName', displayName, 10 + i, 'Z'),
        displayNameOperation('rename', displayName, 20 + i, 'W'),
      ]
    )

    await pluginRuntime.applyReceived(forged)

    for (const { id } of forged) {
      expect(await operationLog.getStatus(id)).toBe('ignored')
    }
    expect(await plugins.tag.core.getTagByName('todo')).toMatchObject({
      displayName: 'todo',
    })
  })
})
