import { describe, expect, test } from 'vitest'
import { uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { createTableDef, type SqlStore } from '@my/util/sql-store/interface.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { AnyTableDef } from '@nomie/client-core/plugin/store.ts'
import { setupPlugins } from '../helper/client-core.ts'
import { failingPluginDef, itemPluginDef } from '../helper/plugin.ts'

describe('getPluginNames', () => {
  test('getPlugins で読み込んだプラグインの名前を返す', async () => {
    const { pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(
      assertIsNotAny(pluginManager.getPluginNames()).is<string[]>().sort()
    ).toEqual(['message', 'tag', 'user'])
  })

  test('他のプラグインの依存として読み込んだプラグインも含む', async () => {
    // item は failing に依存する。failing は getPlugins に渡さない
    const { pluginManager } = await setupPlugins({})
    await pluginManager.getPlugins({ item: itemPluginDef })

    expect(pluginManager.getPluginNames().sort()).toEqual(['failing', 'item'])
  })

  test('宣言した索引の提供者は含まず、提供者のテーブルは作られる', async () => {
    // tag は searchable を .indexes で宣言する
    const { pluginManager, sqlStore } = await setupPlugins({
      tag: tagPluginDef,
    })

    expect(pluginManager.getPluginNames()).toEqual(['tag'])
    expect(pluginManager.getPluginByName('searchable')).toBeUndefined()
    expect(pluginManager.getIndexByName('searchable')?.name).toBe('searchable')
    expect(
      await sqlStore.table(searchableTable.records).select``
    ).toStrictEqual([])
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
    expect(pluginManager.getPluginNames().sort()).toEqual([
      'message',
      'tag',
      'user',
    ])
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
    const { pluginManager, plugins } = await setupPlugins({
      item: itemPluginDef,
      failing: failingPluginDef,
    })

    const again = await pluginManager.getPlugins({
      item: itemPluginDef,
      failing: failingPluginDef,
    })

    expect(again.item).toBe(plugins.item)
    expect(again.failing).toBe(plugins.failing)
    expect(pluginManager.getPluginByName('item')).toBe(plugins.item)
  })

  test('他のプラグインの依存として取得した定義を、あとで直接取得してもエラーにならない', async () => {
    // item は failing に依存する
    const { pluginManager } = await setupPlugins({})
    const { item } = await pluginManager.getPlugins({ item: itemPluginDef })
    const failingAsDependency = pluginManager.getPluginByName('failing')

    const { failing } = await pluginManager.getPlugins({
      failing: failingPluginDef,
    })

    expect(failing).toBe(failingAsDependency)
    expect(pluginManager.getPluginByName('item')).toBe(item)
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

    await pluginManager.getPlugins({ item: itemPluginDef })

    expect(pluginManager.getPluginByName('failing')).toBeDefined()
  })

  test('依存先面の operation を使えるように、依存先を先に読み込む', async () => {
    const { plugins } = await setupPlugins({ item: itemPluginDef })

    // item の addItem(name, true) は failing の依存先面の operation を呼ぶ
    const operations = await plugins.item.operation.addItem('a', true)

    expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'item', type: 'addItem' },
      { plugin: 'failing', type: 'fail' },
    ])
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

  test('allow は repository の read の関数を受け取り、読み込んだプラグインの allow から呼べる', async () => {
    const blocked = createTableDef('blockedUsers', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const pluginDef = definePlugin()
      .name('guard')
      .table({ blocked })
      .repository({
        read: ({ store }) => ({
          async isBlocked(user: string | null) {
            const rows = await store.table(blocked).select`WHERE id = ${user}`
            return 0 < rows.length
          },
        }),
      })
      .schema(() => ({ run: { version: 1, body: {} } }))
      .consumer(() => ({ async run() {} }))
      .allow(({ repo }) => ({
        run: async ({ user }) => !(await repo.isBlocked(user)),
      }))
      .operation(() => ({ run: () => [{}] }))
      .define()
    const { plugins, sqlStore } = await setupPlugins({ guard: pluginDef })
    await sqlStore.sql`INSERT INTO blocked_users (id) VALUES ('mallory')`.execute()

    const operation = { type: 'run', version: 1, body: {} }
    expect(await plugins.guard.allow(operation, 'alice')).toBe(true)
    expect(await plugins.guard.allow(operation, 'mallory')).toBe(false)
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

describe('索引の提供者', () => {
  const indexRecords = createIndexTableDef(
    'derivedRecords',
    ({ string, integer }) => ({
      id: { type: string(), notNull: true },
      type: { type: string(), notNull: true },
      time: { type: integer(), notNull: true },
    })
  )
  const testIndexDef = defineIndex()
    .name('testIndex')
    .table({ records: indexRecords })
    .writer(({ store, source, meta }) => ({
      async put(tableDef: AnyTableDef, recordId: string) {
        await store.table(indexRecords).saveAll([
          {
            id: indexRecords.columns.id.as(recordId),
            type: source.typeOf(tableDef),
            time: meta.time,
          },
        ])
      },
    }))
    .define()

  /** 書き口で行を保存し、書き口を持ち出せるプラグイン */
  function createWriterPluginDef(
    name: string,
    { failAfterPut = false }: { failAfterPut?: boolean } = {}
  ) {
    const notes = createTableDef(`${name}Notes`, ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const leaked: { put?: (id: string) => Promise<void> } = {}
    const pluginDef = definePlugin()
      .name(name)
      .indexes({ test: testIndexDef })
      .table({ notes })
      .schema(({ string }) => ({ add: { version: 1, body: { id: string() } } }))
      .consumer(({ derived }) => ({
        async add(_meta, { id }) {
          await derived.test.put(notes, id)
          leaked.put = (id) => derived.test.put(notes, id)
          if (failAfterPut) {
            throw new Error('consume failed after put')
          }
        },
      }))
      .operation(() => ({ add: (id: string) => [{ id }] }))
      .define()
    return { pluginDef, leaked }
  }

  async function selectRecords(sqlStore: SqlStore) {
    return await sqlStore.table(indexRecords).select`ORDER BY source`
  }

  test('提供者は同期に現れず、テーブルが作られ、getIndexByName で引ける', async () => {
    const { pluginDef } = createWriterPluginDef('note')
    const { pluginManager, sqlStore } = await setupPlugins({ note: pluginDef })

    expect(await selectRecords(sqlStore)).toStrictEqual([])
    expect(pluginManager.getPluginByName('testIndex')).toBeUndefined()
    expect(pluginManager.getPluginNames()).toEqual(['note'])
    const index = pluginManager.getIndexByName('testIndex')
    expect(index?.name).toBe('testIndex')
    expect(index?.table.records).toBe(indexRecords)
  })

  test('2 つのプラグインが提供者を共有し、行の source がそれぞれの名前になり、時刻は consume した operation から導く', async () => {
    const a = createWriterPluginDef('alpha')
    const b = createWriterPluginDef('beta')
    const { plugins, pluginRuntime, pluginManager, sqlStore } =
      await setupPlugins({ alpha: a.pluginDef, beta: b.pluginDef })
    const exposed = pluginRuntime.expose(plugins)

    await exposed.alpha.operator.add('r1')
    await exposed.beta.operator.add('r1')

    const operations = await sqlStore.sql`
      SELECT plugin, id FROM operations
    `.fetch<{ plugin: string; id: string }>()
    const timeOf = (plugin: string) =>
      uuidv7Timestamp(operations.find((o) => o.plugin === plugin)!.id)
    expect(await selectRecords(sqlStore)).toStrictEqual([
      { id: 'r1', source: 'alpha', type: 'alphaNotes', time: timeOf('alpha') },
      { id: 'r1', source: 'beta', type: 'betaNotes', time: timeOf('beta') },
    ])
    // 同じ定義の提供者は 1 つのインスタンス (あとで別のプラグインが宣言しても、名前の重なりにならない)
    const index = pluginManager.getIndexByName('testIndex')
    expect(index).toBeDefined()
    await pluginManager.getPlugins({
      gamma: createWriterPluginDef('gamma').pluginDef,
    })
    expect(pluginManager.getIndexByName('testIndex')).toBe(index)
  })

  test('プラグインと同じ名前の提供者は、getPlugins がエラーになり、何も加えない', async () => {
    const sameNameIndexDef = defineIndex()
      .name('tag')
      .writer(() => ({}))
      .define()
    const pluginDef = definePlugin()
      .name('x')
      .indexes({ tag: sameNameIndexDef })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()
    const { pluginManager } = await setupPlugins({})

    await expect(
      pluginManager.getPlugins({ tag: tagPluginDef, x: pluginDef })
    ).rejects.toThrowError(
      "another plugin or index named 'tag' is already loaded"
    )
    expect(pluginManager.getPluginNames()).toEqual([])
    expect(pluginManager.getIndexByName('tag')).toBeUndefined()
  })

  test('同じ名前の別の提供者は、getPlugins がエラーになる', async () => {
    const anotherIndexDef = defineIndex()
      .name('testIndex')
      .writer(() => ({}))
      .define()
    const pluginDef = definePlugin()
      .name('x')
      .indexes({ another: anotherIndexDef })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()
    const { pluginManager } = await setupPlugins({
      note: createWriterPluginDef('note').pluginDef,
    })

    await expect(
      pluginManager.getPlugins({ x: pluginDef })
    ).rejects.toThrowError(
      "another plugin or index named 'testIndex' is already loaded"
    )
  })

  test('consume の外で書き口を呼ぶとエラーになり、テーブルは変わらない', async () => {
    const { pluginDef, leaked } = createWriterPluginDef('note')
    const { plugins, consume, sqlStore } = await setupPlugins({
      note: pluginDef,
    })
    await consume(await plugins.note.operation.add('r1'))

    expect(() => leaked.put!('r2')).toThrowError(
      'note plugin can use derived.test only while consuming'
    )
    expect((await selectRecords(sqlStore)).map(({ id }) => id)).toEqual(['r1'])
  })

  test('consume が失敗すると、書き口で保存した行も残らない', async () => {
    const { pluginDef } = createWriterPluginDef('note', { failAfterPut: true })
    const { plugins, pluginRuntime, sqlStore } = await setupPlugins({
      note: pluginDef,
    })

    await expect(
      pluginRuntime.expose(plugins).note.operator.add('r1')
    ).rejects.toThrowError('consume failed after put')
    expect(await selectRecords(sqlStore)).toStrictEqual([])
  })

  test('元のプラグインの table に無いテーブル定義から type を導くと、consume がエラーになる', async () => {
    const pluginDef = definePlugin()
      .name('x')
      .indexes({ test: testIndexDef })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(({ derived }) => ({
        async a() {
          await derived.test.put(tagPluginDef.table.tags, 'r1')
        },
      }))
      .operation(() => ({ a: () => [{}] }))
      .define()
    const { plugins, consume, sqlStore } = await setupPlugins({ x: pluginDef })

    await expect(consume(await plugins.x.operation.a())).rejects.toThrowError(
      'tags is not a table declared in x plugin'
    )
    expect(await selectRecords(sqlStore)).toStrictEqual([])
  })
})
