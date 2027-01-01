import { afterEach, describe, expect, test } from 'vitest'
import {
  createTableDef,
  findNonCanonicalTables,
  raw,
  fullTextIndexName,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { coreFormatVersion } from '@nomie/client-core/core-format.ts'
import {
  internalOwners,
  type DbKind,
} from '@nomie/client-core/internal-tables.ts'
import { collectDefinitions } from '@nomie/client-core/plugin-manager.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { TableDefs } from '@nomie/client-core/plugin/store.ts'
import type {
  IndexDefinition,
  PluginDefinition,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../helper/client-core.ts'
import {
  appendLogRow,
  deleteFormatRecord,
  dropTable,
  fetchFormatRecord,
  fetchLogStatuses,
  fetchRecordedOwners,
  fetchSchemaNames,
  rewriteFormatRecord,
} from '../helper/db-format.ts'
import {
  itemPluginDef,
  itemV2PluginDef,
  itemWithExtraColumnPluginDef,
  itemWithoutNotePluginDef,
} from '../helper/plugin.ts'
import {
  firstCreatedFolder,
  setupFileTerminal,
  unreachableSettings,
  type DbFileTarget,
} from '../helper/terminal.ts'

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

type FileSetup = Awaited<ReturnType<typeof setupFileTerminal>>

/** ファイルの保存先で本体の端末の層を用意する (テストの後に、本体を閉じてからディレクトリを消す) */
async function setupWithFile(
  options: Parameters<typeof setupFileTerminal>[0] = {}
) {
  const setup = await setupFileTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** DB のファイルを直接開いて `fn` に渡し、閉じる (本体の端末の層を閉じてから使う) */
async function withDbFile<T>(
  setup: FileSetup,
  target: DbFileTarget,
  fn: (store: SqlStore) => Promise<T>
): Promise<T> {
  const store = await setup.storage.openDbFile(target)
  try {
    return await fn(store)
  } finally {
    await store.close()
  }
}

/**
 * `plugins` を開けるプラグインにして用意し、`defs` で 1 つワークスペースを開いて、本体の端末の層を閉じる。
 * ワークスペースの識別子と actorId を返す
 */
async function openAndClose(
  plugins: readonly PluginDefinition<any>[],
  defs: { [key in string]: PluginDefinition<any> }
) {
  const setup = await setupWithFile({ plugins })
  const { handle } = await setup.terminal.open(unreachableSettings(), defs)
  const actorId = firstCreatedFolder(setup.storage)
  await setup.host().close()
  return { setup, id: handle.id, actorId }
}

/** テーブル 1 つの、テスト用のプラグイン。依存先・テーブル・宣言する索引の提供者を渡せる */
function defineTestPlugin<
  const Name extends string,
  const Dependencies extends { [key in string]: PluginDefinition<any> } = {},
  const Indexes extends { [key in string]: IndexDefinition<any> } = {},
  const Table extends TableDefs = {},
>(
  name: Name,
  {
    dependencies,
    indexes,
    table,
  }: { dependencies?: Dependencies; indexes?: Indexes; table?: Table } = {}
) {
  return definePlugin()
    .name(name)
    .dependencies(dependencies ?? ({} as Dependencies))
    .indexes(indexes ?? ({} as Indexes))
    .table(table ?? ({} as Table))
    .schema(() => ({ a: { version: 1, body: {} } }))
    .consumer(() => ({ async a() {} }))
    .operation(() => ({ a: () => [{}] }))
    .define()
}

/** id の列だけのテーブル */
function idTable(name: string) {
  return createTableDef(name, ({ string }) => ({
    id: { type: string(), notNull: true },
  }))
}

const hostTable = { notes: idTable('hostNotes') }
const extraTable = { notes: idTable('extraNotes') }

/** 開き直す前のプラグイン (依存先も宣言する提供者も無い) */
const hostPluginDef = defineTestPlugin('host', { table: hostTable })
/** 開き直したときに新しく依存先になるプラグイン */
const extraPluginDef = defineTestPlugin('extra', { table: extraTable })
/** extra を新しい依存先に持つように変えた host */
const hostWithExtraPluginDef = defineTestPlugin('host', {
  dependencies: { extra: extraPluginDef },
  table: hostTable,
})

const hostIndexTable = createIndexTableDef(
  'hostIndexRecords',
  ({ string }) => ({
    id: { type: string(), notNull: true },
  })
)
/** consume している operation の ID を行にする索引の提供者 */
const hostIndexDef = defineIndex()
  .name('hostIndex')
  .table({ records: hostIndexTable })
  .writer(({ store }) => ({
    async put(id: string) {
      await store
        .table(hostIndexTable)
        .saveAll([{ id: hostIndexTable.columns.id.as(id) }])
    },
  }))
  .define()
/** 新しい索引の提供者を宣言し、`a` の consume で提供者に operation の ID を書くように変えた host */
const hostWithIndexPluginDef = definePlugin()
  .name('host')
  .indexes({ hostIndex: hostIndexDef })
  .table(hostTable)
  .schema(() => ({ a: { version: 1, body: {} } }))
  .consumer(({ derived }) => ({
    async a({ id }) {
      await derived.hostIndex.put(id)
    },
  }))
  .operation(() => ({ a: () => [{}] }))
  .define()

/** repository の read と write のキーが重なるテスト用のプラグイン (読み込むと、DB に触る前に失敗する) */
const overlappedPluginDef = definePlugin()
  .name('overlapped')
  .table({ notes: idTable('overlappedNotes') })
  .repository({
    read: () => ({ same: () => 1 }),
    write: () => ({ same: () => 2 }),
  })
  .schema(() => ({ a: { version: 1, body: {} } }))
  .consumer(() => ({ async a() {} }))
  .operation(() => ({ a: () => [{}] }))
  .define()
/** overlapped を新しい依存先に持つように変えた host */
const hostWithOverlappedPluginDef = defineTestPlugin('host', {
  dependencies: { overlapped: overlappedPluginDef },
  table: hostTable,
})

/** 一覧の項目の状態と開けなかった理由 */
function statusesOf(setup: { list(): { id: string; status: string }[] }) {
  return setup.list().map((entry) => ({
    id: entry.id,
    status: entry.status,
    ...('reason' in entry ? { reason: entry.reason } : {}),
  }))
}

describe('持ち主ごとの形式の記録', () => {
  test('tag と message の定義で開いて operator を呼び、閉じて同じ保存先と同じ定義で用意し直すと、開いた状態で operator の結果を読める', async () => {
    const setup = await setupWithFile({
      plugins: Object.values(builtinPluginDefs),
    })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { tag: tagPluginDef, message: messagePluginDef }
    )
    await plugins.tag.operator.saveTag('todo', 'red')

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([{ id: handle.id, status: 'opened' }])
    const tag = await restarted
      .get(handle.id)!
      .select({ tag: tagPluginDef })!
      .plugins.tag.core.getTagByName('todo')
    expect(tag).toMatchObject({ color: 'red' })
  })

  test('テーブルと宣言する索引の提供者の、宣言の順だけを変えた定義で用意し直すと、開いた状態である', async () => {
    const firstIndexDef = defineIndex()
      .name('firstIndex')
      .table({ records: createIndexTableDef('firstIndexRecords', idColumns) })
      .writer(() => ({}))
      .define()
    const secondIndexDef = defineIndex()
      .name('secondIndex')
      .table({ records: createIndexTableDef('secondIndexRecords', idColumns) })
      .writer(() => ({}))
      .define()
    const thirdIndexDef = defineIndex()
      .name('thirdIndex')
      .table({ records: createIndexTableDef('thirdIndexRecords', idColumns) })
      .writer(() => ({}))
      .define()
    const aTable = idTable('orderedA')
    const bTable = idTable('orderedB')
    // 提供者は 3 つにし、名前の順と違う宣言の順を 2 通り使う (2 つだと、崩れた比較でも並べ替えの結果が揃いうる)
    const ordered = defineTestPlugin('ordered', {
      indexes: {
        third: thirdIndexDef,
        first: firstIndexDef,
        second: secondIndexDef,
      },
      table: { a: aTable, b: bTable },
    })
    const reordered = defineTestPlugin('ordered', {
      indexes: {
        second: secondIndexDef,
        third: thirdIndexDef,
        first: firstIndexDef,
      },
      table: { b: bTable, a: aTable },
    })
    const { setup, id } = await openAndClose([ordered], { ordered })

    const restarted = await setup.restart({ plugins: [reordered] })

    expect(statusesOf(restarted)).toEqual([{ id, status: 'opened' }])
  })
})

/** id の列だけの、索引の提供者のテーブルの列 */
function idColumns({ string }: { string: () => any }) {
  return { id: { type: string(), notNull: true } }
}

describe('内部の持ち主の形式', () => {
  test('ログの記録のコアの形式の版だけを書き換えて用意し直すと、そのワークスペースは形式の変化 (ログ) で開けない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      rewriteFormatRecord(
        store,
        { kind: 'log', name: 'operations' },
        (format) => ({ ...format, coreFormatVersion: coreFormatVersion + 1 })
      )
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'log', name: 'operations' },
        },
      },
    ])
  })

  test('ワークスペースを開いて閉じると、記録の表に識別子の表の記録があり、DB に識別子の表がある', async () => {
    const { setup, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })

    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchRecordedOwners(store)).toContainEqual({
        kind: 'identity',
        name: 'workspace_identity',
      })
      expect(await fetchSchemaNames(store)).toContain('workspace_identity')
    })
  })
})

describe('記録の無い持ち主のテーブルを作る', () => {
  test('2 つ目のテーブルの作成が SQL の誤りで失敗するプラグインを読み込むと失敗し、1 つ目のテーブルも、同じ読み込みで加わる持ち主の記録も無い', async () => {
    const broken = defineTestPlugin('broken', {
      table: {
        first: idTable('brokenFirst'),
        // 2 つの列が同じ SQL の列の名前 (snake_case) になるので、表の作成が SQL の誤りになる
        second: createTableDef('brokenSecond', ({ string }) => ({
          groupName: { type: string(), notNull: true },
          group_name: { type: string(), notNull: true },
        })),
      },
    })
    const { pluginManager, sqlStore } = await setupPlugins({})
    const ownersBefore = await fetchRecordedOwners(sqlStore)

    await expect(
      pluginManager.getPlugins({ tag: tagPluginDef, broken })
    ).rejects.toThrowError(/duplicate column name/)

    expect(await fetchSchemaNames(sqlStore)).not.toContain('broken_first')
    expect(await fetchRecordedOwners(sqlStore)).toEqual(ownersBefore)
    expect(pluginManager.getPluginByName('tag')).toBeUndefined()
  })

  test('新しい依存先を持つように変えた定義で用意し直すと開いた状態で、依存先のテーブルが作られ、その記録がある', async () => {
    const { setup, id, actorId } = await openAndClose([hostPluginDef], {
      host: hostPluginDef,
    })

    const restarted = await setup.restart({
      plugins: [hostWithExtraPluginDef],
    })

    expect(statusesOf(restarted)).toEqual([{ id, status: 'opened' }])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).toContain('extra_notes')
      expect(
        await fetchFormatRecord(store, { kind: 'plugin', name: 'extra' })
      ).toBeDefined()
    })
  })
})

describe('記録の無いプラグインの operation がログにあれば作らない', () => {
  test('まだ読み込んでいないプラグインの operation をログに書き足し、それを新しい依存先に持つ定義で用意し直すと、形式の変化 (そのプラグイン) で開けず、テーブルも記録も無い', async () => {
    const { setup, id, actorId } = await openAndClose([hostPluginDef], {
      host: hostPluginDef,
    })
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      appendLogRow(store, { plugin: 'extra', type: 'a' })
    )

    const restarted = await setup.restart({
      plugins: [hostWithExtraPluginDef],
    })

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'extra' },
        },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('extra_notes')
      expect(
        await fetchFormatRecord(store, { kind: 'plugin', name: 'extra' })
      ).toBeUndefined()
    })
  })
})

describe('DB に触らずに分かる読み込みの失敗は照合の前に検出する', () => {
  test('repository のキーが重なるプラグインを新しい依存先に持つ定義で用意し直すとその他の失敗で開けず、依存先のテーブルも記録も無く、元の定義で用意し直すと開く', async () => {
    const { setup, id, actorId } = await openAndClose([hostPluginDef], {
      host: hostPluginDef,
    })

    const failed = await setup.restart({
      plugins: [hostWithOverlappedPluginDef],
    })

    expect(statusesOf(failed)).toMatchObject([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'error',
          error: {
            message: expect.stringContaining(
              "read and write of overlapped plugin's repository have the same keys"
            ),
          },
        },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('overlapped_notes')
      expect(
        await fetchFormatRecord(store, { kind: 'plugin', name: 'overlapped' })
      ).toBeUndefined()
    })

    const reopened = await setup.restart({ plugins: [hostPluginDef] })

    expect(statusesOf(reopened)).toEqual([{ id, status: 'opened' }])
  })
})

describe('プラグインと索引の提供者の記録の違いは作り直す', () => {
  test('addItem の版が 1 の item の定義で operation を出さずに閉じたワークスペースを、addItem の版が 2 の item の定義で用意し直すと、開いた状態で、item の記録は今の形式である', async () => {
    const { setup, id, actorId } = await openAndClose([itemPluginDef], {
      item: itemPluginDef,
    })

    const restarted = await setup.restart({ plugins: [itemV2PluginDef] })

    expect(statusesOf(restarted)).toEqual([{ id, status: 'opened' }])
    // 作り直しの残りの手順は、最初の公開面の処理の前に行う
    await restarted
      .get(id)!
      .select({ item: itemV2PluginDef })!
      .plugins.item.core.getItemNames()
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      const record = await fetchFormatRecord(store, {
        kind: 'plugin',
        name: 'item',
      })
      expect(record).toMatchObject({ bodies: { addItem: { version: 2 } } })
      expect(record).not.toHaveProperty('rebuilding')
    })
  })

  test('tag と message の operator を呼んだワークスペースの searchable の記録を書き換えて用意し直すと、開いた状態で、searchable の表に tag と message の行があり、tag と message は作り直されている', async () => {
    const setup = await setupWithFile({
      plugins: Object.values(builtinPluginDefs),
    })
    const defs = { tag: tagPluginDef, message: messagePluginDef }
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      defs
    )
    await plugins.tag.operator.saveTag('todo', 'red')
    await plugins.message.operator.post('hello', [])
    const actorId = firstCreatedFolder(setup.storage)
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      rewriteFormatRecord(
        store,
        { kind: 'index', name: 'searchable' },
        (format) => ({ ...format, changed: true })
      )
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([{ id: handle.id, status: 'opened' }])
    // searchable の表は捨てて作り直すので、行があれば tag と message の operation から作り直している
    const timeline = await restarted
      .get(handle.id)!
      .select(defs)!
      .plugins.message.core.getTimeline({ limit: 10 })
    expect(timeline.map(({ text }) => text)).toEqual(['hello'])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      for (const name of ['tag', 'message']) {
        expect(
          await fetchFormatRecord(store, { kind: 'plugin', name })
        ).not.toHaveProperty('rebuilding')
      }
      expect(
        await fetchFormatRecord(store, { kind: 'index', name: 'searchable' })
      ).not.toHaveProperty('changed')
      const rows = await store.sql`
        SELECT source FROM searchable_records ORDER BY source
      `.fetch<{ source: string }>()
      expect(rows.map(({ source }) => source)).toEqual(['message', 'tag'])
    })
  })

  test('あるプラグインの定義で operator を呼んだワークスペースを、新しい索引の提供者を宣言するように変えた定義で用意し直すと開いた状態で、提供者のテーブルに operator の operation から作った行がある', async () => {
    const setup = await setupWithFile({ plugins: [hostPluginDef] })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { host: hostPluginDef }
    )
    await plugins.host.operator.a()
    const actorId = firstCreatedFolder(setup.storage)

    const restarted = await setup.restart({
      plugins: [hostWithIndexPluginDef],
    })

    expect(statusesOf(restarted)).toEqual([{ id: handle.id, status: 'opened' }])
    // 作り直しは、最初の公開面の処理 (ここでは operator) の前に行う
    await restarted
      .get(handle.id)!
      .select({ host: hostWithIndexPluginDef })!
      .plugins.host.operator.a()
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      const operations = await store.sql`
        SELECT id FROM operations WHERE plugin = 'host' ORDER BY lamport, id
      `.fetch<{ id: string }>()
      const rows = await store.sql`
        SELECT id, source FROM ${raw(sqlTableName(hostIndexTable))} ORDER BY id
      `.fetch<{ id: string; source: string }>()
      expect(operations).toHaveLength(2)
      expect(rows).toEqual(
        operations
          .map(({ id }) => ({ id, source: 'host' }))
          .toSorted((x, y) => x.id.localeCompare(y.id))
      )
      expect(
        await fetchFormatRecord(store, { kind: 'index', name: 'hostIndex' })
      ).toBeDefined()
    })
  })

  test('item の端末が、今の schema にも記録にも無い type の operation を broken にしたあとで、item のテーブル定義だけを変えた定義で用意し直すと、開いた状態で、その operation は broken のまま', async () => {
    const { setup, id, actorId } = await openAndClose([itemPluginDef], {
      item: itemPluginDef,
    })
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      appendLogRow(store, { plugin: 'item', type: 'future', status: 'broken' })
    )

    const restarted = await setup.restart({
      plugins: [itemWithExtraColumnPluginDef],
    })

    expect(statusesOf(restarted)).toEqual([{ id, status: 'opened' }])
    await restarted.get(id)!.select({ item: itemWithExtraColumnPluginDef })!
      .plugins.item.core.getItemNames!()
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchLogStatuses(store, 'item')).toEqual([
        { type: 'future', status: 'broken' },
      ])
      expect(await fetchSchemaNames(store)).toContain('items')
      const columns = await store.sql`
        SELECT name FROM pragma_table_info('items')
      `.fetch<{ name: string }>()
      expect(columns.map(({ name }) => name)).toContain('extra')
    })
  })
})

describe('形式の違う DB を開かない', () => {
  test('addItem の版が 1 の item の定義で addItem を呼んだワークスペースを、addItem の版が 2 の item の定義を開けるプラグインに入れて用意し直すと、形式の変化 (item) で開けず、ハンドルは無く、item の記録は書き換わっていない', async () => {
    const setup = await setupWithFile({ plugins: [itemPluginDef] })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { item: itemPluginDef }
    )
    await plugins.item.operator.addItem('a', false)
    const actorId = firstCreatedFolder(setup.storage)
    await setup.host().close()
    const item = { kind: 'plugin', name: 'item' } as const
    const before = await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      fetchFormatRecord(store, item)
    )

    const restarted = await setup.restart({ plugins: [itemV2PluginDef] })

    expect(statusesOf(restarted)).toEqual([
      {
        id: handle.id,
        status: 'failed',
        reason: { kind: 'formatChanged', owner: item },
      },
    ])
    expect(restarted.get(handle.id)).toBeNull()
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchFormatRecord(store, item)).toEqual(before)
    })
  })

  /** `add` の版が 1 の、body に `title` を持つか持たないかだけが違うプラグイン (版を上げずに body を変えたもの) */
  function defineBodyPlugin(withTitle: boolean) {
    const notes = createTableDef('bodyNotes', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    return definePlugin()
      .name('body')
      .table({ notes })
      .repository({
        write: ({ store }) => ({
          save: (id: string) =>
            store.table(notes).saveAll([{ id: notes.columns.id.as(id) }]),
        }),
      })
      .schema(({ string }) => ({
        add: {
          version: 1,
          body: {
            id: string(),
            ...(withTitle ? { title: string() } : {}),
          } as { id: ReturnType<typeof string> },
        },
      }))
      .consumer(({ repo }) => ({
        async add(_meta, { id }) {
          await repo.save(id)
        },
      }))
      .operation(() => ({
        add: (id: string) => (withTitle ? [{ id, title: 'title' }] : [{ id }]),
      }))
      .define()
  }

  test('版を上げずに body を変える', async () => {
    const before = defineBodyPlugin(false)
    const setup = await setupWithFile({ plugins: [before] })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { body: before }
    )
    await plugins.body.operator.add('a')
    await setup.host().close()

    const restarted = await setup.restart({ plugins: [defineBodyPlugin(true)] })

    expect(statusesOf(restarted)).toEqual([
      {
        id: handle.id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'body' },
        },
      },
    ])
  })

  test('版を上げずに body を変えても operation が無ければ作り直す', async () => {
    const before = defineBodyPlugin(false)
    const { setup, id } = await openAndClose([before], { body: before })

    const restarted = await setup.restart({ plugins: [defineBodyPlugin(true)] })

    expect(statusesOf(restarted)).toEqual([{ id, status: 'opened' }])
  })

  test('addNote を持つ item の定義で addItem と addNote を呼んだワークスペースを、addNote を持たない item の定義で用意し直すと、形式の変化 (item) で開けない', async () => {
    const setup = await setupWithFile({ plugins: [itemPluginDef] })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { item: itemPluginDef }
    )
    await plugins.item.operator.addItem('a', false)
    const itemId = (await plugins.item.core.getItemIdByName('a'))!
    await plugins.item.operator.addNote(itemId, 'note')

    const restarted = await setup.restart({
      plugins: [itemWithoutNotePluginDef],
    })

    expect(statusesOf(restarted)).toEqual([
      {
        id: handle.id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'item' },
        },
      },
    ])
  })

  test('いくつもの持ち主で止める違いがある DB を用意し直すと、違った持ち主のうち種類と名前の順で最初の持ち主の形式の変化で開けない', async () => {
    const zuluIndexDef = defineIndex()
      .name('zuluIndex')
      .table({ records: createIndexTableDef('zuluIndexRecords', idColumns) })
      .writer(() => ({}))
      .define()
    const charlie = defineTestPlugin('charlie', {
      table: { notes: idTable('charlieNotes') },
    })
    const alpha = defineTestPlugin('alpha', {
      table: { notes: idTable('alphaNotes') },
    })
    const bravoTable = { notes: idTable('bravoNotes') }
    const bravo = defineTestPlugin('bravo', {
      indexes: { zulu: zuluIndexDef },
      table: bravoTable,
    })
    // zuluIndex を宣言しないように変えた bravo (zuluIndex の記録が読み込まれず、持ち主が減る)
    const bravoWithoutIndex = defineTestPlugin('bravo', { table: bravoTable })
    // 読み込みの順 (charlie・alpha・zuluIndex・bravo) は、種類と名前の順と違う
    const { setup, id, actorId } = await openAndClose([charlie, alpha, bravo], {
      charlie,
      alpha,
      bravo,
    })
    // charlie と alpha は記録を書き換え、どのプラグインにも今の版より古い版の operation を書き足す (作り直せない違い)
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      for (const name of ['charlie', 'alpha']) {
        await rewriteFormatRecord(
          store,
          { kind: 'plugin', name },
          (format) => ({ ...format, changed: true })
        )
      }
      for (const plugin of ['charlie', 'alpha', 'bravo']) {
        await appendLogRow(store, { plugin, type: 'a', version: 0 })
      }
    })

    const restarted = await setup.restart({
      plugins: [charlie, alpha, bravoWithoutIndex],
    })

    // 種類が先 (index は plugin より前。名前は zuluIndex の方が後でも)
    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'index', name: 'zuluIndex' },
        },
      },
    ])

    await setup.host().close()
    const restoredIndex = await setup.restart({
      plugins: [charlie, alpha, bravo],
    })

    // 同じ種類の中は名前の順
    expect(statusesOf(restoredIndex)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'alpha' },
        },
      },
    ])
  })

  test('依存先を外した定義で用意し直すと、形式の変化 (外れたプラグイン) で開けない', async () => {
    const { setup, id } = await openAndClose([hostWithExtraPluginDef], {
      host: hostWithExtraPluginDef,
    })

    const restarted = await setup.restart({ plugins: [hostPluginDef] })

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'plugin', name: 'extra' },
        },
      },
    ])
  })

  test('ログの記録を今の形式と違う値に書き換えて用意し直すと、形式の変化 (ログ) で開けない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      rewriteFormatRecord(
        store,
        { kind: 'log', name: 'operations' },
        (format) => ({ ...format, names: ['operations'] })
      )
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'log', name: 'operations' },
        },
      },
    ])
  })

  test('ログの記録を消して用意し直すと、形式の変化 (ログ) で開けず、ログの記録は無いまま', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    const log = { kind: 'log', name: 'operations' } as const
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      deleteFormatRecord(store, log)
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: { kind: 'formatChanged', owner: log },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchFormatRecord(store, log)).toBeUndefined()
    })
  })

  test('識別子の表の記録の行と表を消して用意し直すと、形式の変化 (識別子の表) で開けず、識別子の表は作られていない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    const identity = { kind: 'identity', name: 'workspace_identity' } as const
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      await deleteFormatRecord(store, identity)
      await dropTable(store, 'workspace_identity')
    })

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: { kind: 'formatChanged', owner: identity },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('workspace_identity')
    })
  })

  test('記録の表を消して用意し直すと、形式の変化 (記録の表) で開けず、記録の表は作られていない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      dropTable(store, 'table_formats')
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'formats', name: 'table_formats' },
        },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { workspaceOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('table_formats')
    })
  })

  test('記録の表自身の記録を今の形式と違う値に書き換えて用意し直すと、形式の変化 (記録の表) で開けない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    const formats = { kind: 'formats', name: 'table_formats' } as const
    await withDbFile(setup, { workspaceOf: actorId }, (store) =>
      rewriteFormatRecord(store, formats, (format) => ({
        ...format,
        names: [],
      }))
    )

    const restarted = await setup.restart()

    expect(statusesOf(restarted)).toEqual([
      {
        id,
        status: 'failed',
        reason: { kind: 'formatChanged', owner: formats },
      },
    ])
  })

  test('端末固有の DB の記録の表を消して用意し直すと、そのフォルダは登録を読めない形式の変化の項目で、端末固有の DB を閉じ、記録の表は作られていない', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { localOf: actorId }, (store) =>
      dropTable(store, 'table_formats')
    )

    const restarted = await setup.restart()
    expect(restarted.list()).toEqual([
      {
        id,
        serverUrl: null,
        workspaceName: null,
        local: false,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'formats', name: 'table_formats' },
        },
      },
    ])
    await setup.host().close()
    expect(setup.storage.localOpenCount()).toBe(0)
    await withDbFile(setup, { localOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('table_formats')
    })
  })

  test('端末固有の DB の登録の表の記録を今の形式と違う値に書き換えて用意し直すと、用意は成功し、そのフォルダは形式の変化の項目', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { localOf: actorId }, (store) =>
      rewriteFormatRecord(
        store,
        { kind: 'local', name: 'registration' },
        (format) => ({ ...format, names: [] })
      )
    )

    expect((await setup.restart()).list()).toMatchObject([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'local', name: 'registration' },
        },
      },
    ])
  })
})

describe('端末固有の DB に後から足した表は開くときに作る', () => {
  const settings = { kind: 'device', name: 'device_settings' } as const

  test('端末固有の設定の表と記録の無い端末固有の DB (前の版) で用意し直すと、開いた状態で、表と記録が作られている', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { localOf: actorId }, async (store) => {
      await dropTable(store, 'device_settings')
      await deleteFormatRecord(store, settings)
    })

    expect((await setup.restart()).list()).toMatchObject([
      { id, status: 'opened' },
    ])
    await setup.host().close()
    await withDbFile(setup, { localOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).toContain('device_settings')
      expect(await fetchFormatRecord(store, settings)).toBeDefined()
    })
  })

  test.each([
    ['表だけがある (記録が無い)', 'record'],
    ['記録だけがある (表が無い)', 'table'],
  ] as const)(
    '端末固有の設定の%sと、形式の変化 (端末固有の設定の表) の項目',
    async (_, removed) => {
      const { setup, id, actorId } = await openAndClose([tagPluginDef], {
        tag: tagPluginDef,
      })
      await withDbFile(setup, { localOf: actorId }, async (store) => {
        if (removed === 'record') {
          await deleteFormatRecord(store, settings)
        } else {
          await dropTable(store, 'device_settings')
        }
      })

      expect((await setup.restart()).list()).toMatchObject([
        {
          id,
          status: 'failed',
          reason: { kind: 'formatChanged', owner: settings },
        },
      ])
    }
  )

  test('ほかの内部の表の記録が違えば、端末固有の設定の表を作らず、形式の変化 (その表) の項目', async () => {
    const { setup, id, actorId } = await openAndClose([tagPluginDef], {
      tag: tagPluginDef,
    })
    await withDbFile(setup, { localOf: actorId }, async (store) => {
      await dropTable(store, 'device_settings')
      await deleteFormatRecord(store, settings)
      await rewriteFormatRecord(
        store,
        { kind: 'local', name: 'registration' },
        (format) => ({ ...format, names: [] })
      )
    })

    expect((await setup.restart()).list()).toMatchObject([
      {
        id,
        status: 'failed',
        reason: {
          kind: 'formatChanged',
          owner: { kind: 'local', name: 'registration' },
        },
      },
    ])
    await setup.host().close()
    await withDbFile(setup, { localOf: actorId }, async (store) => {
      expect(await fetchSchemaNames(store)).not.toContain('device_settings')
    })
  })
})

describe('投函の取り込みの表も開くときに作る (change sender)', () => {
  const dropOwners = [
    { kind: 'local', name: 'drop_cursor' },
    { kind: 'local', name: 'drop_pending' },
  ] as const
  const settings = { kind: 'device', name: 'device_settings' } as const

  test.each([
    ['投函の取り込みの表の無い (この change より前の)', dropOwners],
    [
      '印のある表がどれも無い (この change と端末固有の設定より前の)',
      [...dropOwners, settings],
    ],
  ] as const)(
    '%s端末固有の DB で用意し直すと、開いた状態で、無かった表と記録が作られている',
    async (_, removed) => {
      const { setup, id, actorId } = await openAndClose([tagPluginDef], {
        tag: tagPluginDef,
      })
      await withDbFile(setup, { localOf: actorId }, async (store) => {
        for (const owner of removed) {
          await dropTable(store, owner.name)
          await deleteFormatRecord(store, owner)
        }
      })

      expect((await setup.restart()).list()).toMatchObject([
        { id, status: 'opened' },
      ])
      await setup.host().close()
      await withDbFile(setup, { localOf: actorId }, async (store) => {
        const names = await fetchSchemaNames(store)
        for (const owner of removed) {
          expect(names).toContain(owner.name)
          expect(await fetchFormatRecord(store, owner)).toBeDefined()
        }
      })
    }
  )
})

/** FTS5 の external content の仮想表の影の表の、名前の終わり */
const ftsShadowSuffixes = ['_config', '_data', '_docsize', '_idx']

describe('DB の表と索引は記録のある持ち主のもの', () => {
  /** DB の記録にある持ち主が作る表と索引の名前 (名前の順)。記録にあって定義の無い持ち主があれば例外を投げる */
  async function namesOfRecordedOwners(
    store: SqlStore,
    db: DbKind,
    plugins: readonly PluginDefinition<any>[]
  ) {
    const definitions = collectDefinitions([...plugins, userPluginDef])
    const names = (await fetchRecordedOwners(store)).flatMap((owner) => {
      if (owner.kind === 'plugin' || owner.kind === 'index') {
        const entry = definitions.get(owner.name)
        if (entry?.kind !== owner.kind) {
          throw new Error(`no definition of ${owner.kind} '${owner.name}'`)
        }
        // 表と、表の定義の索引 (名前は tsutil の `<表>(<列>,...)`。名前の形は固定した約束)
        return Object.values(entry.def.table as TableDefs).flatMap((def) => [
          sqlTableName(def),
          ...def.indexes.map(
            (columns) =>
              `${sqlTableName(def)}(${columns.map(({ name }) => name).join(',')})`
          ),
          // 全文索引の仮想表と、FTS5 が作る影の表 (external content なので _content は無い)
          ...def.fullTextIndexes.flatMap((column) => {
            const fts = fullTextIndexName(column)
            return [fts, ...ftsShadowSuffixes.map((suffix) => fts + suffix)]
          }),
        ])
      }
      const internal = internalOwners[db].find(
        ({ owner: { kind, name } }) =>
          kind === owner.kind && name === owner.name
      )
      if (internal === undefined) {
        throw new Error(`no internal owner ${owner.kind} '${owner.name}'`)
      }
      return internal.names
    })
    return [...new Set(names)].sort()
  }

  test('ビルトインとテスト用のプラグインで開いて operator を呼んでログインし、用意し直して閉じると、ワークスペース DB・端末固有の DB・中身の DB の表と索引は、記録にある持ち主が作るものに等しい', async () => {
    const plugins = [...Object.values(builtinPluginDefs), itemPluginDef]
    const setup = await setupWithFile({ plugins })
    const { handle, plugins: opened } = await setup.terminal.open(
      unreachableSettings(),
      { ...builtinPluginDefs, item: itemPluginDef }
    )
    const actorId = firstCreatedFolder(setup.storage)
    await opened.tag.operator.saveTag('todo', 'red')
    await opened.item.operator.addItem('first', false)
    await handle.login('alice', 'Alice')
    await setup.restart()
    await setup.host().close()

    for (const [db, target] of [
      ['workspace', { workspaceOf: actorId }],
      ['local', { localOf: actorId }],
      ['blob', { blobsOf: actorId }],
    ] as const) {
      await withDbFile(setup, target, async (store) => {
        expect(await fetchSchemaNames(store)).toEqual(
          await namesOfRecordedOwners(store, db, plugins)
        )
      })
    }
  })
})

describe('DB の表は正規の形', () => {
  test('ビルトインのプラグインをすべて入れて開いて operator を呼んでログインし、閉じると、ワークスペース DB・端末固有の DB・中身の DB のどの表も、findNonCanonicalTables が報告しない', async () => {
    const setup = await setupWithFile({
      plugins: Object.values(builtinPluginDefs),
    })
    const { handle, plugins: opened } = await setup.terminal.open(
      unreachableSettings(),
      builtinPluginDefs
    )
    const actorId = firstCreatedFolder(setup.storage)
    await opened.tag.operator.saveTag('todo', 'red')
    await handle.login('alice', 'Alice')
    await setup.host().close()

    for (const target of [
      { workspaceOf: actorId },
      { localOf: actorId },
      { blobsOf: actorId },
    ] as const) {
      await withDbFile(setup, target, async (store) => {
        expect(await findNonCanonicalTables(store)).toEqual([])
      })
    }
  })
})
