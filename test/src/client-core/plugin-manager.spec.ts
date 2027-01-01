import { describe, expect, test } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import {
  createTableDef,
  sqlStoreI,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { initSqlStore } from '../helper/sql-store.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { FormatChangedError } from '@nomie/client-core/db-format.ts'
import { initOperationLog } from '@nomie/client-core/operation-log.ts'
import {
  initPluginManager,
  pluginManagerI,
} from '@nomie/client-core/plugin-manager.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { AnyTableDef, TableDefs } from '@nomie/client-core/plugin/store.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins, type PluginManager } from '../helper/client-core.ts'
import { rewriteFormatRecord } from '../helper/db-format.ts'
import {
  failingPluginDef,
  itemPluginDef,
  labelPluginDefs,
} from '../helper/plugin.ts'

/** operation を 1 つだけ持つ、テーブルと依存先を指定したプラグイン */
function defineSimplePlugin<
  const Name extends string,
  const Dependencies extends { [key in string]: PluginDefinition<any> } = {},
  const Table extends TableDefs = {},
>(
  name: Name,
  { dependencies, table }: { dependencies?: Dependencies; table?: Table } = {}
) {
  return definePlugin()
    .name(name)
    .dependencies(dependencies ?? ({} as Dependencies))
    .table(table ?? ({} as Table))
    .schema(() => ({ a: { version: 1, body: {} } }))
    .consumer(() => ({ async a() {} }))
    .operation(() => ({ a: () => [{}] }))
    .define()
}

/** DB にあるテーブルの名前 (名前の順) */
async function fetchTableNames(sqlStore: SqlStore) {
  const rows = await sqlStore.sql`
    SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name
  `.fetch<{ name: string }>()
  return rows.map(({ name }) => name)
}

describe('getPluginNames', () => {
  test('getPlugins で読み込んだプラグインの名前を返す', async () => {
    const { pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(
      assertIsNotAny(pluginManager.getPluginNames()).is<string[]>().sort()
    ).toEqual(['channel', 'file', 'message', 'tag', 'user'])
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
      'channel',
      'file',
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

  test('テーブル定義の違う同じ名前の別の定義を後から取得すると、形式の違いでなく、同じ名前の別のプラグインのエラーになる', async () => {
    const notes = createTableDef('notes', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const changedNotes = createTableDef('notes', ({ string }) => ({
      id: { type: string(), notNull: true },
      text: { type: string() },
    }))
    const { pluginManager, plugins } = await setupPlugins({
      note: defineSimplePlugin('note', { table: { notes } }),
    })

    await expect(
      pluginManager.getPlugins({
        note: defineSimplePlugin('note', { table: { notes: changedNotes } }),
      })
    ).rejects.toThrowError("another plugin named 'note' is already loaded")
    expect(pluginManager.getPluginByName('note')).toBe(plugins.note)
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

    expect(await plugins.tag.core.getTagByName('todo')).toBeNull()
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

describe('テーブル名の重なりの禁止', () => {
  test('2 つのプラグインのテーブル名が重なると、getPlugins がエラーになり、後のプラグインのテーブルは作られず、名前から引けない', async () => {
    const alpha = defineSimplePlugin('alpha', {
      table: {
        notes: createTableDef('notes', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    // SQL の名前が notes になる、別の名前の定義
    const beta = defineSimplePlugin('beta', {
      table: {
        extras: createTableDef('betaExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
        notes: createTableDef('notes', ({ string }) => ({
          id: { type: string(), notNull: true },
          text: { type: string() },
        })),
      },
    })
    const { pluginManager, plugins, sqlStore } = await setupPlugins({
      alpha,
    })
    const tablesBefore = await fetchTableNames(sqlStore)

    await expect(pluginManager.getPlugins({ beta })).rejects.toThrowError(
      "table notes of plugin 'beta' is already owned by plugin 'alpha'"
    )
    expect(pluginManager.getPluginByName('beta')).toBeUndefined()
    expect(pluginManager.getPluginByName('alpha')).toBe(plugins.alpha)
    // 重ならないテーブルも作らない
    expect(await fetchTableNames(sqlStore)).toEqual(tablesBefore)
    expect(tablesBefore).not.toContain('beta_extras')
  })

  test('プラグインと、一緒に読み込む索引の提供者のテーブル名が重なると、getPlugins がエラーになる', async () => {
    // searchable のテーブル (searchable_records) と同じ SQL の名前
    const x = defineSimplePlugin('x', {
      table: {
        extras: createTableDef('xExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
        records: createTableDef('searchableRecords', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})

    await expect(
      pluginManager.getPlugins({ tag: tagPluginDef, x })
    ).rejects.toThrowError(
      "table searchable_records of plugin 'x' is already owned by index 'searchable'"
    )
    expect(pluginManager.getPluginByName('x')).toBeUndefined()
    expect(pluginManager.getPluginByName('tag')).toBeUndefined()
    expect(await fetchTableNames(sqlStore)).not.toContain('x_extras')
  })

  test('ログの operations と重なると、getPlugins がエラーになり、ログのテーブルは変わらない', async () => {
    const x = defineSimplePlugin('x', {
      table: {
        extras: createTableDef('xExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
        operations: createTableDef('operations', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})

    await expect(pluginManager.getPlugins({ x })).rejects.toThrowError(
      "table operations of plugin 'x' is already owned by the operation log"
    )
    expect(pluginManager.getPluginByName('x')).toBeUndefined()
    expect(await fetchTableNames(sqlStore)).not.toContain('x_extras')
    // ログのテーブルは、ログの列を持ったまま
    expect(
      await sqlStore.sql`SELECT status FROM operations`.fetch()
    ).toStrictEqual([])
  })

  test('形式の記録の表 table_formats と重なると、getPlugins がエラーになり、記録は変わらない', async () => {
    const x = defineSimplePlugin('x', {
      table: {
        extras: createTableDef('xExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
        formats: createTableDef('tableFormats', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})
    const recordsBefore =
      await sqlStore.sql`SELECT kind, name FROM table_formats ORDER BY kind, name`.fetch()

    await expect(pluginManager.getPlugins({ x })).rejects.toThrowError(
      "table table_formats of plugin 'x' is already owned by the format records"
    )
    expect(pluginManager.getPluginByName('x')).toBeUndefined()
    expect(await fetchTableNames(sqlStore)).not.toContain('x_extras')
    expect(
      await sqlStore.sql`SELECT kind, name FROM table_formats ORDER BY kind, name`.fetch()
    ).toStrictEqual(recordsBefore)
  })

  test.each([
    ['blob_contents', 'blobContents', "blob 'blob_contents'"],
    ['device_values', 'deviceValues', "device 'device_values'"],
    ['registration', 'registration', "local 'registration'"],
  ])(
    'ほかの DB の内部の表 %s と重なると、getPlugins がエラーになる',
    async (sqlName, name, owner) => {
      const x = defineSimplePlugin('x', {
        table: {
          own: createTableDef(name, ({ string }) => ({
            id: { type: string(), notNull: true },
          })),
        },
      })
      const { pluginManager, sqlStore } = await setupPlugins({})

      await expect(pluginManager.getPlugins({ x })).rejects.toThrowError(
        `table ${sqlName} of plugin 'x' is already owned by ${owner}`
      )
      expect(await fetchTableNames(sqlStore)).not.toContain(sqlName)
    }
  )

  test('ログの索引 operations_unapplied と重なると、getPlugins がエラーになる', async () => {
    const x = defineSimplePlugin('x', {
      table: {
        extras: createTableDef('xExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
        unapplied: createTableDef('operationsUnapplied', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})

    await expect(pluginManager.getPlugins({ x })).rejects.toThrowError(
      "table operations_unapplied of plugin 'x' is already owned by the operation log"
    )
    expect(pluginManager.getPluginByName('x')).toBeUndefined()
    expect(await fetchTableNames(sqlStore)).not.toContain('x_extras')
  })

  test('同じ pluginManager で、決着を待たずに別の定義で getPlugins を呼ぶと、2 回目はエラーになり、1 回目は resolve する', async () => {
    const a = defineSimplePlugin('a', {
      table: {
        notes: createTableDef('aNotes', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const b = defineSimplePlugin('b', {
      table: {
        notes: createTableDef('bNotes', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})

    const first = pluginManager.getPlugins({ a })
    await expect(pluginManager.getPlugins({ b })).rejects.toThrowError(
      'getPlugins is called while another getPlugins of the same plugin manager is running'
    )
    const { a: loadedA } = await first
    expect(pluginManager.getPluginByName('a')).toBe(loadedA)
    expect(pluginManager.getPluginByName('b')).toBeUndefined()
    const tables = await fetchTableNames(sqlStore)
    expect(tables).toContain('a_notes')
    expect(tables).not.toContain('b_notes')
  })

  test('searchable を宣言した tag と message (提供者の共有) と、同じ定義の再読み込みはエラーにならない', async () => {
    const { pluginManager, plugins } = await setupPlugins(builtinPluginDefs)

    const again = await pluginManager.getPlugins(builtinPluginDefs)

    expect(again.tag).toBe(plugins.tag)
    expect(again.message).toBe(plugins.message)
  })
})

describe('getDependencies', () => {
  test('自分と推移的な依存先の名前を返す', async () => {
    const c = defineSimplePlugin('c')
    const b = defineSimplePlugin('b', { dependencies: { c } })
    const a = defineSimplePlugin('a', { dependencies: { b } })
    const { pluginManager } = await setupPlugins({
      ...builtinPluginDefs,
      ...labelPluginDefs,
      a,
    })

    expect(
      assertIsNotAny(pluginManager.getDependencies('message')).is<
        ReadonlySet<string>
      >()
    ).toStrictEqual(new Set(['message', 'tag']))
    expect(pluginManager.getDependencies('label')).toStrictEqual(
      new Set(['label', 'tag'])
    )
    expect(pluginManager.getDependencies('tag')).toStrictEqual(new Set(['tag']))
    expect(pluginManager.getDependencies('a')).toStrictEqual(
      new Set(['a', 'b', 'c'])
    )
  })

  test('読み込んでいない名前 (索引の提供者の名前を含む) は例外を投げる', async () => {
    const { pluginManager } = await setupPlugins(builtinPluginDefs)

    expect(() => pluginManager.getDependencies('unknown')).toThrowError(
      "plugin 'unknown' is not loaded"
    )
    expect(() => pluginManager.getDependencies('searchable')).toThrowError(
      "plugin 'searchable' is not loaded"
    )
  })
})

describe('読む範囲の検査', () => {
  const messageNotes = createTableDef('messageNotes', ({ string }) => ({
    id: { type: string(), notNull: true },
  }))

  /**
   * tag に依存し、searchable を宣言する、読む範囲を試すプラグイン (ビルトインの message と同じ名前の、テスト用の定義)。
   * リポジトリの読む関数は、依存先 (tag)、依存先でないプラグイン (user)、ログ、宣言した提供者 (searchable) のテーブルを読む
   */
  const scopedMessagePluginDef = definePlugin()
    .name('message')
    .dependencies({ tag: tagPluginDef })
    .indexes({ searchable: searchableIndexDef })
    .table({ notes: messageNotes })
    .repository({
      read: ({ store }) => ({
        /** 依存先 tag のテーブル */
        async fetchTagNames() {
          const rows = await store.sql`
            SELECT name FROM tags ORDER BY name
          `.fetch<{ name: string }>()
          return rows.map(({ name }) => name)
        },
        /** 依存先でない user のテーブル */
        async fetchHandles() {
          const rows = await store.sql`
            SELECT handle FROM users ORDER BY handle
          `.fetch<{ handle: string }>()
          return rows.map(({ handle }) => handle)
        },
        /** 自分のテーブルの select の断片の中で、user のテーブルを読む */
        async fetchNotesOfUsers() {
          return await store.table(messageNotes)
            .select`WHERE id IN (SELECT handle FROM users)`
        },
        /** 自分のテーブルと user のテーブルの JOIN */
        async fetchJoined() {
          return await store.sql`
            SELECT n.id FROM message_notes AS n JOIN users AS u ON n.id = u.handle
          `.fetch<{ id: string }>()
        },
        async fetchOperationIds() {
          return await store.sql`SELECT id FROM operations`.fetch<{
            id: string
          }>()
        },
        async fetchSearchableIds() {
          return await store.sql`SELECT id FROM searchable_records`.fetch<{
            id: string
          }>()
        },
      }),
      write: ({ store }) => ({
        async saveNote(id: string) {
          await store
            .table(messageNotes)
            .saveAll([{ id: messageNotes.columns.id.as(id) }])
        },
      }),
    })
    .schema(() => ({
      /** consumer が依存先のテーブルを読む */
      copyTagNames: { version: 1, body: {} },
      /** allow が依存先のテーブルを読む */
      checkedAdd: { version: 1, body: {} },
      /** operation の関数が依存先のテーブルを読む */
      addWithTagNames: { version: 1, body: {} },
    }))
    .consumer(({ repo }) => ({
      async copyTagNames({ id }) {
        await repo.fetchTagNames()
        await repo.saveNote(id)
      },
      async checkedAdd({ id }) {
        await repo.saveNote(id)
      },
      async addWithTagNames({ id }) {
        await repo.saveNote(id)
      },
    }))
    .allow(({ repo }) => ({
      checkedAdd: async () => 0 < (await repo.fetchTagNames()).length,
    }))
    .operation(({ repo }) => ({
      copyTagNames: () => [{}],
      checkedAdd: () => [{}],
      async addWithTagNames() {
        await repo.fetchTagNames()
        return [{}]
      },
    }))
    .core(({ repo }) => ({
      getTagNames: () => repo.fetchTagNames(),
      getHandles: () => repo.fetchHandles(),
      getNotesOfUsers: () => repo.fetchNotesOfUsers(),
      getJoined: () => repo.fetchJoined(),
      getOperationIds: () => repo.fetchOperationIds(),
      getSearchableIds: () => repo.fetchSearchableIds(),
    }))
    .define()

  const scopedPluginDefs = {
    message: scopedMessagePluginDef,
    tag: tagPluginDef,
    user: userPluginDef,
  }

  /** 範囲の外の user のテーブルを message の core から読んだときのエラー */
  const usersOutsideScope =
    "message plugin cannot read users (owned by plugin 'user') outside consume and allow: " +
    'it can read message_notes, tags, tag_aliases, tag_relations, tag_records'

  async function insertUser(sqlStore: SqlStore, handle: string) {
    await sqlStore.sql`
      INSERT INTO users (handle, registered_name, register_lamport, register_operation_id)
      VALUES (${handle}, ${handle}, 1, ${uuidv7()})
    `.execute()
  }

  async function setupScoped() {
    const context = await setupPlugins(scopedPluginDefs)
    await insertUser(context.sqlStore, 'alice')
    const exposed = context.pluginRuntime.expose(context.plugins)
    await exposed.tag.operator.saveTag('todo', 'red')
    return { ...context, exposed }
  }

  describe('検査の有効化', () => {
    test('検査を有効にせずに用意した pluginManager では、core が依存先でないプラグインのテーブルを読んでも行が返る', async () => {
      const { sqlStore, pluginManager } = await new Promise<{
        sqlStore: SqlStore
        pluginManager: PluginManager
      }>((resolve, reject) =>
        di
          .main(
            {
              dependencies: {
                sqlStore: sqlStoreI,
                pluginManager: pluginManagerI,
              },
              init(scope) {
                // pluginManager はログに依存する (ログの用意が DB の内部の持ち主を照合する)
                scope
                  .init(initSqlStore, ':memory:')
                  .init(initOperationLog, { actorId: uuidv7(), mode: 'create' })
                  .init(initPluginManager)
              },
            },
            resolve
          )
          .catch(reject)
      )
      const plugins = await pluginManager.getPlugins(scopedPluginDefs)
      await insertUser(sqlStore, 'alice')

      expect(await plugins.message.core.getHandles()).toEqual(['alice'])
    })

    test('テストの helper で用意したプラグインの core が、依存先でないプラグインのテーブルを読むとエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(plugins.message.core.getHandles()).rejects.toThrowError(
        usersOutsideScope
      )
    })
  })

  describe('core・query・operation の関数が読めるテーブル', () => {
    test('依存先のテーブルを core から読むと、行が返る', async () => {
      const { plugins } = await setupScoped()

      expect(await plugins.message.core.getTagNames()).toEqual(['todo'])
    })

    test('推移的な依存先のテーブルを core から読むと、行が返る', async () => {
      const cRows = createTableDef('cRows', ({ string }) => ({
        id: { type: string(), notNull: true },
      }))
      const c = defineSimplePlugin('c', { table: { rows: cRows } })
      const b = defineSimplePlugin('b', { dependencies: { c } })
      const a = definePlugin()
        .name('a')
        .dependencies({ b })
        .repository({
          read: ({ store }) => ({
            fetchCIds: () =>
              store.sql`SELECT id FROM c_rows`.fetch<{ id: string }>(),
          }),
        })
        .schema(() => ({ a: { version: 1, body: {} } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .core(({ repo }) => ({ getCIds: () => repo.fetchCIds() }))
        .define()
      const { plugins, sqlStore } = await setupPlugins({ a })
      await sqlStore.sql`INSERT INTO c_rows (id) VALUES ('c1')`.execute()

      expect(await plugins.a.core.getCIds()).toStrictEqual([{ id: 'c1' }])
    })

    test('依存先でないプラグインのテーブルを core から読むとエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(plugins.message.core.getHandles()).rejects.toThrowError(
        usersOutsideScope
      )
    })

    test('operation の関数が依存先のテーブルを読んでから operation を返す operator は成功する', async () => {
      const { exposed, sqlStore } = await setupScoped()

      await exposed.message.operator.addWithTagNames()

      expect(
        await sqlStore.sql`SELECT id FROM message_notes`.fetch()
      ).toHaveLength(1)
    })
  })

  describe('consume と allow が読めるテーブル', () => {
    test('consumer が依存先のテーブルを読む operator は reject し、ログにもテーブルにも何も残らない', async () => {
      const { exposed, sqlStore } = await setupScoped()
      const operationsBefore = await sqlStore.sql`
        SELECT id FROM operations
      `.fetch()

      await expect(
        exposed.message.operator.copyTagNames()
      ).rejects.toThrowError(
        "message plugin cannot read tags (owned by plugin 'tag') while consuming or allowing: it can read message_notes"
      )
      expect(
        await sqlStore.sql`SELECT id FROM operations`.fetch()
      ).toStrictEqual(operationsBefore)
      expect(
        await sqlStore.sql`SELECT id FROM message_notes`.fetch()
      ).toStrictEqual([])
    })

    test('consumer が依存先のテーブルを読む operation を受信すると broken になる', async () => {
      const { pluginRuntime, operationLog } = await setupScoped()
      const broken: unknown[] = []
      pluginRuntime.addEventListener('broken', ({ detail }) => {
        broken.push(detail.error)
      })
      const operation = {
        id: uuidv7(),
        plugin: 'message',
        type: 'copyTagNames',
        version: 1,
        actor: 'Y',
        seq: 1,
        lamport: 1,
        user: null,
        body: {},
      }

      await pluginRuntime.applyReceived([operation])

      expect(await operationLog.getStatus(operation.id)).toBe('broken')
      expect(broken).toEqual([
        expect.objectContaining({
          message: expect.stringContaining(
            "message plugin cannot read tags (owned by plugin 'tag') while consuming or allowing"
          ),
        }),
      ])
    })

    test('allow が依存先のテーブルを読む type の can は reject する', async () => {
      const { exposed } = await setupScoped()

      await expect(exposed.message.can.checkedAdd()).rejects.toThrowError(
        "message plugin cannot read tags (owned by plugin 'tag') while consuming or allowing"
      )
    })

    test('同じ読む関数を、core から呼ぶと行を返し、consumer から呼ぶとエラーになる', async () => {
      const { exposed, plugins } = await setupScoped()

      // どちらも fetchTagNames を呼ぶ
      expect(await plugins.message.core.getTagNames()).toEqual(['todo'])
      await expect(
        exposed.message.operator.copyTagNames()
      ).rejects.toThrowError('while consuming or allowing')
      // consume の後は、core の範囲に戻る
      expect(await plugins.message.core.getTagNames()).toEqual(['todo'])
    })
  })

  describe('索引の提供者の query が読めるテーブル', () => {
    const entries = createIndexTableDef('derivedEntries', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const sourceItems = createTableDef('sourceItems', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const seen: unknown[] = []
    const entryIndexDef = defineIndex()
      .name('entryIndex')
      .table({ entries })
      .writer(() => ({}))
      .query(({ store }) => ({
        async readOwn() {
          seen.push(
            ...(await store.sql`SELECT id FROM derived_entries`.fetch())
          )
          return []
        },
        async readSource() {
          seen.push(...(await store.sql`SELECT id FROM source_items`.fetch()))
          return []
        },
      }))
      .define()
    const sourcePluginDef = definePlugin()
      .name('source')
      .indexes({ entry: entryIndexDef })
      .table({ items: sourceItems })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()

    async function setupIndex() {
      seen.length = 0
      const { pluginManager, sqlStore } = await setupPlugins({
        source: sourcePluginDef,
      })
      await sqlStore.sql`
        INSERT INTO derived_entries (source, id) VALUES ('source', 'e1')
      `.execute()
      await sqlStore.sql`INSERT INTO source_items (id) VALUES ('s1')`.execute()
      const index = pluginManager.getIndexByName('entryIndex')!
      return index.query as {
        readOwn: () => Promise<[]>
        readSource: () => Promise<[]>
      }
    }

    test('提供者の query が、その提供者を宣言したプラグインのテーブルを読むとエラーになる', async () => {
      const query = await setupIndex()

      await expect(query.readSource()).rejects.toThrowError(
        "entryIndex index cannot read source_items (owned by plugin 'source'): it can read derived_entries"
      )
      expect(seen).toEqual([])
    })

    test('提供者の query が、その提供者のテーブルを読むと行が返る', async () => {
      const query = await setupIndex()

      await query.readOwn()

      expect(seen).toStrictEqual([{ id: 'e1' }])
    })
  })

  describe('プラグインの文脈から読めないテーブル', () => {
    test('core が生 SQL でログの operations を読むとエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(plugins.message.core.getOperationIds()).rejects.toThrowError(
        'message plugin cannot read operations (owned by the operation log) outside consume and allow'
      )
    })

    test('searchable を宣言したプラグインの core が、searchable のテーブルを読むとエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(
        plugins.message.core.getSearchableIds()
      ).rejects.toThrowError(
        "message plugin cannot read searchable_records (owned by index 'searchable') outside consume and allow"
      )
    })
  })

  describe('調べる文', () => {
    test('自分のテーブルの select の断片の中で、範囲の外のテーブルを読むサブクエリはエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(plugins.message.core.getNotesOfUsers()).rejects.toThrowError(
        usersOutsideScope
      )
    })

    test('自分のテーブルと範囲の外のテーブルを JOIN する生 SQL はエラーになる', async () => {
      const { plugins } = await setupScoped()

      await expect(plugins.message.core.getJoined()).rejects.toThrowError(
        usersOutsideScope
      )
    })

    test('範囲の外のテーブルを読む同じ文を 2 回実行すると、2 回ともエラーになる', async () => {
      const { plugins } = await setupScoped()

      for (let i = 0; i < 2; i++) {
        await expect(plugins.message.core.getHandles()).rejects.toThrowError(
          usersOutsideScope
        )
      }
    })
  })

  describe('違反のエラー', () => {
    test('メッセージは、読んだプラグイン、範囲の外のテーブルと持ち主、文脈を含む', async () => {
      const { plugins } = await setupScoped()

      const error = await plugins.message.core.getHandles().then(
        () => undefined,
        (e: unknown) => e
      )

      expect(error).toBeInstanceOf(Error)
      const { message } = error as Error
      expect(message).toContain('message plugin')
      expect(message).toContain('users')
      expect(message).toContain("owned by plugin 'user'")
      expect(message).toContain('outside consume and allow')
    })
  })
})

describe('形式の記録の照合', () => {
  test('ログの用意の後で記録の表自身の記録が変わると、getPlugins は形式の変化 (記録の表) で失敗し、プラグインのテーブルも記録も作らない', async () => {
    const x = defineSimplePlugin('x', {
      table: {
        extras: createTableDef('xExtras', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})
    await rewriteFormatRecord(
      sqlStore,
      { kind: 'formats', name: 'table_formats' },
      (format) => ({ ...format, changed: true })
    )

    const error: unknown = await pluginManager
      .getPlugins({ x })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(FormatChangedError)
    expect(error).toMatchObject({
      owner: { kind: 'formats', name: 'table_formats' },
    })
    expect(pluginManager.getPluginByName('x')).toBeUndefined()
    expect(await fetchTableNames(sqlStore)).not.toContain('x_extras')
    expect(
      await sqlStore.sql`SELECT kind, name FROM table_formats WHERE kind = 'plugin'`.fetch()
    ).toStrictEqual([])
  })
})
