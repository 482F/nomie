import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { createTableDef, type SqlStore } from '@my/util/sql-store/interface.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  definePlugin,
  RebuildRequiredError,
} from '@nomie/client-core/plugin/definer/index.ts'
import type {
  PluginDefinition,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins, type PluginRuntime } from '../helper/client-core.ts'
import { fetchFormatRecord, rewriteFormatRecord } from '../helper/db-format.ts'
import { itemPluginDefs, itemV2PluginDef } from '../helper/plugin.ts'

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

type PluginDefs = { [key in string]: PluginDefinition<any> }
type Setup = Awaited<ReturnType<typeof setupPlugins>>

/** 一時ディレクトリの DB ファイルで、プラグインを読み込む端末を作る。`reopen` は閉じて同じファイルを開き直す */
async function setupFile<const Defs extends PluginDefs>(defs: Defs) {
  const dir = await mkdtemp(join(tmpdir(), 'nomie-table-rebuild-'))
  const fileName = join(dir, 'workspace.sqlite')
  const actorId = crypto.randomUUID()
  const opened: SqlStore[] = []
  disposes.push(async () => {
    for (const store of opened) {
      await store.close()
    }
    await rm(dir, { recursive: true, force: true })
  })
  const open = async <const D extends PluginDefs>(
    pluginDefs: D,
    mode: 'create' | 'open'
  ) => {
    const setup = await setupPlugins(pluginDefs, { fileName, actorId, mode })
    opened.push(setup.sqlStore)
    return setup
  }
  return {
    first: await open(defs, 'create'),
    /** 前に開いたものを閉じて、同じファイルを `pluginDefs` で開き直す */
    async reopen<const D extends PluginDefs>(previous: Setup, pluginDefs: D) {
      await previous.sqlStore.close()
      return await open(pluginDefs, 'open')
    },
  }
}

/** 受信させる operation (actor は operation ごとに別、seq は 1、版は 1) */
function received(
  props: Pick<StampedOperation, 'plugin' | 'type' | 'body' | 'lamport'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    actor: crypto.randomUUID(),
    seq: 1,
    version: 1,
    user: null,
    ...props,
  }
}

function messagePost(
  messageId: string,
  text: string,
  user: string,
  lamport: number
) {
  return received({
    plugin: 'message',
    type: 'post',
    body: { messageId, text },
    user,
    lamport,
  })
}

function messageEdit(
  messageId: string,
  bases: string[],
  text: string,
  user: string,
  lamport: number
) {
  return received({
    plugin: 'message',
    type: 'edit',
    body: { messageId, bases, text },
    user,
    lamport,
  })
}

function messageDelete(messageId: string, user: string, lamport: number) {
  return received({
    plugin: 'message',
    type: 'delete',
    body: { messageId },
    user,
    lamport,
  })
}

/** plugin-runtime の通知を記録する */
function recordEvents(pluginRuntime: PluginRuntime) {
  const applied: StampedOperation[][] = []
  const changed: string[][] = []
  const broken: string[] = []
  pluginRuntime.addEventListener('applied', ({ detail }) => {
    applied.push([...detail.operations])
  })
  pluginRuntime.addEventListener('changed', ({ detail }) => {
    changed.push([...detail.plugins])
  })
  pluginRuntime.addEventListener('broken', ({ detail }) => {
    broken.push(detail.operation.id)
  })
  return { applied, changed, broken }
}

/** プラグインの operation の状態 (ログの順) */
async function statusesOf(store: SqlStore, plugin: string) {
  return await store.sql`
    SELECT id, type, status FROM operations WHERE plugin = ${plugin} ORDER BY lamport, id
  `.fetch<{ id: string; type: string; status: string }>()
}

/** message の operation の状態と、message の表の行 */
async function messageStateOf(store: SqlStore) {
  return {
    statuses: await statusesOf(store, 'message'),
    messages: await store.sql`SELECT * FROM messages ORDER BY id`.fetch(),
    versions:
      await store.sql`SELECT * FROM message_versions ORDER BY id`.fetch(),
    bases:
      await store.sql`SELECT * FROM message_version_bases ORDER BY 1, 2`.fetch(),
  }
}

/** tag の operation の状態と、tag の表の行と、searchable の表の元が tag の行 */
async function tagStateOf(store: SqlStore) {
  return {
    statuses: await statusesOf(store, 'tag'),
    tags: await store.sql`SELECT * FROM tags ORDER BY id`.fetch(),
    records: await store.sql`SELECT * FROM tag_records ORDER BY 1, 2`.fetch(),
    searchable: await store.sql`
      SELECT * FROM searchable_records WHERE source = 'tag' ORDER BY id
    `.fetch(),
  }
}

const messageDefs = { message: messagePluginDef, tag: tagPluginDef }
const messageRecord = { kind: 'plugin', name: 'message' } as const

/** message の記録を今の形式と違う値に書き換える */
async function changeMessageRecord(store: SqlStore) {
  await rewriteFormatRecord(store, messageRecord, (format) => ({
    ...format,
    changed: true,
  }))
}

/** bob と alice の投稿と、bob の message への mallory の編集 (ignored になる) */
function messageOperations() {
  const bobId = uuidv7()
  const aliceId = uuidv7()
  const bobPost = messagePost(bobId, 'from bob', 'bob', 1)
  return [
    bobPost,
    messagePost(aliceId, 'from alice', 'alice', 1),
    messageEdit(bobId, [bobPost.id], 'hijacked', 'mallory', 2),
    messageEdit(bobId, [bobPost.id], 'edited by bob', 'bob', 3),
  ]
}

describe('プラグインの作り直し', () => {
  test('ignored になる operation を含む message の operation を受信して閉じ、message の記録を書き換えて開き直すと、状態とテーブルは閉じる前と同じで、同じ operation をログの順に受信した端末と同じ', async () => {
    const operations = messageOperations()
    const { first, reopen } = await setupFile(messageDefs)
    await first.pluginRuntime.applyReceived(operations)
    const before = await messageStateOf(first.sqlStore)
    expect(before.statuses.map(({ status }) => status)).toEqual([
      'applied',
      'applied',
      'ignored',
      'applied',
    ])
    await changeMessageRecord(first.sqlStore)

    const reopened = await reopen(first, messageDefs)
    await reopened.pluginRuntime.retryUnapplied()

    const after = await messageStateOf(reopened.sqlStore)
    expect(after).toEqual(before)
    const inLogOrder = await setupPlugins(messageDefs)
    await inLogOrder.pluginRuntime.applyReceived(
      operations.toSorted(
        (x, y) => x.lamport - y.lamport || x.id.localeCompare(y.id)
      )
    )
    expect(await messageStateOf(inLogOrder.sqlStore)).toEqual(after)
    expect(
      await fetchFormatRecord(reopened.sqlStore, messageRecord)
    ).not.toHaveProperty('changed')
  })

  test('版が 1 の item の端末で版 2 の addItem を受信して broken にしたあと、版 2 の item の定義で開き直すと、item は作り直され、その operation は applied になる', async () => {
    const { first, reopen } = await setupFile(itemPluginDefs)
    const addItem = received({
      plugin: 'item',
      type: 'addItem',
      body: { id: crypto.randomUUID(), name: 'from v2' },
      version: 2,
      lamport: 1,
    })
    await first.pluginRuntime.applyReceived([addItem])
    expect(await first.operationLog.getStatus(addItem.id)).toBe('broken')

    const reopened = await reopen(first, {
      ...itemPluginDefs,
      item: itemV2PluginDef,
    })
    const exposed = reopened.pluginRuntime.expose(reopened.plugins)

    expect(await exposed.item.core.getItemNames()).toEqual(['from v2'])
    expect(await reopened.operationLog.getStatus(addItem.id)).toBe('applied')
  })
})

describe('作り直しで捨てるもの', () => {
  test('tag と message を読み込んだワークスペースで message を作り直すと、tag の表と operation の状態と、searchable の元が tag の行は変わらない', async () => {
    const { first, reopen } = await setupFile(messageDefs)
    const exposed = first.pluginRuntime.expose(first.plugins)
    await exposed.tag.operator.saveTag('todo', 'red')
    await exposed.message.operator.post(
      'hello',
      [{ name: 'todo', displayName: 'todo' }],
      null
    )
    const before = await tagStateOf(first.sqlStore)
    await changeMessageRecord(first.sqlStore)

    const reopened = await reopen(first, messageDefs)
    const timeline = await reopened.pluginRuntime
      .expose(reopened.plugins)
      .message.core.getTimeline({ limit: 10 })

    expect(timeline.map(({ text }) => text)).toEqual(['hello'])
    expect(await tagStateOf(reopened.sqlStore)).toEqual(before)
    expect(
      await reopened.sqlStore.sql`
        SELECT source FROM searchable_records ORDER BY source
      `.fetch()
    ).toEqual([{ source: 'message' }, { source: 'tag' }])
  })
})

describe('途中で止まった作り直し', () => {
  test('message の記録を作り直しの始めが書く印に書き換え、印の tables に無い表を足して加えると、開き直したときに message は作り直され、足した表は無く、記録は今の形式', async () => {
    const operations = messageOperations()
    const { first, reopen } = await setupFile(messageDefs)
    await first.pluginRuntime.applyReceived(operations)
    const before = await messageStateOf(first.sqlStore)
    const record = (await fetchFormatRecord(first.sqlStore, messageRecord))!
    await first.sqlStore.sql`CREATE TABLE stray_messages (id TEXT)`.execute()
    await rewriteFormatRecord(first.sqlStore, messageRecord, (format) => ({
      rebuilding: {
        bodies: format['bodies']!,
        tables: [...Object.keys(format['tables'] as object), 'stray_messages'],
        indexes: format['indexes']!,
      },
    }))

    const reopened = await reopen(first, messageDefs)
    await reopened.pluginRuntime.retryUnapplied()

    expect(await messageStateOf(reopened.sqlStore)).toEqual(before)
    expect(
      await reopened.sqlStore.sql`
        SELECT name FROM sqlite_schema WHERE name = 'stray_messages'
      `.fetch()
    ).toEqual([])
    expect(await fetchFormatRecord(reopened.sqlStore, messageRecord)).toEqual(
      record
    )
  })

  test('記録を書き換えて開き直し、公開面の処理を呼ばずに閉じると、記録は印のままで、次に開いたときに作り直す', async () => {
    const operations = messageOperations()
    const { first, reopen } = await setupFile(messageDefs)
    await first.pluginRuntime.applyReceived(operations)
    const before = await messageStateOf(first.sqlStore)
    await changeMessageRecord(first.sqlStore)

    const opened = await reopen(first, messageDefs)

    // 作り直しの始め (照合のトランザクション) まで済み、表は空で、記録は印
    expect(
      await fetchFormatRecord(opened.sqlStore, messageRecord)
    ).toHaveProperty('rebuilding')
    expect(await opened.sqlStore.sql`SELECT * FROM messages`.fetch()).toEqual(
      []
    )

    const reopened = await reopen(opened, messageDefs)
    await reopened.pluginRuntime.retryUnapplied()

    expect(await messageStateOf(reopened.sqlStore)).toEqual(before)
    expect(
      await fetchFormatRecord(reopened.sqlStore, messageRecord)
    ).not.toHaveProperty('rebuilding')
  })
})

describe('作り直しは公開面の処理より先に行う', () => {
  test('message の記録を書き換えた DB を開き、最初に公開面の getTimeline を呼ぶと、作り直した後の message を含む', async () => {
    const { first, reopen } = await setupFile(messageDefs)
    await first.pluginRuntime.applyReceived(messageOperations())
    await changeMessageRecord(first.sqlStore)

    const reopened = await reopen(first, messageDefs)
    const timeline = await reopened.pluginRuntime
      .expose(reopened.plugins)
      .message.core.getTimeline({ limit: 10 })

    expect(timeline.map(({ text }) => text).sort()).toEqual([
      'edited by bob',
      'from alice',
    ])
  })
})

describe('作り直しの通知', () => {
  test('message の記録を書き換えた DB を開いて retryUnapplied で作り直すと、applied は出ず、changed が message で 1 回出て、次の retryUnapplied では出ない', async () => {
    const { first, reopen } = await setupFile(messageDefs)
    await first.pluginRuntime.applyReceived(messageOperations())
    await changeMessageRecord(first.sqlStore)
    const reopened = await reopen(first, messageDefs)
    const events = recordEvents(reopened.pluginRuntime)

    await reopened.pluginRuntime.retryUnapplied()

    expect(events.applied).toEqual([])
    expect(events.changed).toEqual([['message']])

    await reopened.pluginRuntime.retryUnapplied()

    expect(events.changed).toEqual([['message']])
  })
})

/**
 * consume で常に `RebuildRequiredError` を投げる `always` と、allow で `RebuildRequiredError` を投げる `guarded` を持つテスト用のプラグイン
 */
const rebuildingPluginDef = definePlugin()
  .name('rebuilding')
  .table({
    notes: createTableDef('rebuildingNotes', ({ string }) => ({
      id: { type: string(), notNull: true },
    })),
  })
  .schema(() => ({
    always: { version: 1, body: {} },
    guarded: { version: 1, body: {} },
  }))
  .consumer(() => ({
    async always() {
      throw new RebuildRequiredError('always')
    },
    async guarded() {},
  }))
  .allow(() => ({
    async guarded() {
      throw new RebuildRequiredError('allow')
    },
  }))
  .operation(() => ({ always: () => [{}], guarded: () => [{}] }))
  .define()

describe('実行時の作り直し', () => {
  test('mallory の post と delete を applied にした端末が、同じ messageId でログの順で前の bob の post を受信すると、message は作り直され、投稿者は bob で、mallory の delete は ignored で、どちらの post も applied', async () => {
    const messageId = messages.columns.id.as(uuidv7())
    const bobPost = messagePost(messageId, 'from bob', 'bob', 2)
    const malloryPost = messagePost(messageId, 'forged', 'mallory', 5)
    const malloryDelete = messageDelete(messageId, 'mallory', 6)
    const { plugins, pluginRuntime, operationLog, pluginManager, sqlStore } =
      await setupPlugins(messageDefs)
    const exposed = pluginRuntime.expose(plugins)
    await pluginRuntime.applyReceived([malloryPost, malloryDelete])
    expect(await exposed.message.core.getMessage(messageId)).toMatchObject({
      author: 'mallory',
      deleted: true,
    })
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')

    await pluginRuntime.applyReceived([bobPost])

    expect(beginRebuild).toHaveBeenCalledTimes(1)
    expect(await exposed.message.core.getMessage(messageId)).toMatchObject({
      author: 'bob',
      text: 'from bob',
      deleted: false,
      heads: [bobPost.id],
    })
    expect(await operationLog.getStatus(bobPost.id)).toBe('applied')
    expect(await operationLog.getStatus(malloryPost.id)).toBe('applied')
    expect(await operationLog.getStatus(malloryDelete.id)).toBe('ignored')

    // ログの順に受信した端末と同じ
    const inLogOrder = await setupPlugins(messageDefs)
    await inLogOrder.pluginRuntime.applyReceived([
      bobPost,
      malloryPost,
      malloryDelete,
    ])
    const [actual, expected] = await Promise.all([
      messageStateOf(sqlStore),
      messageStateOf(inLogOrder.sqlStore),
    ])
    expect(actual).toEqual(expected)
  })

  test('作り直しを求める operation を、ほかのプラグインの operation と 1 回で受信すると、ほかのプラグインの分も applied になり、message は 1 回だけ作り直され、changed は 1 回だけ出る', async () => {
    const messageId = messages.columns.id.as(uuidv7())
    const { plugins, pluginRuntime, operationLog, pluginManager } =
      await setupPlugins(messageDefs)
    await pluginRuntime.applyReceived([
      messagePost(messageId, 'forged', 'mallory', 5),
    ])
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')
    const applied: string[] = []
    const changed: string[][] = []
    pluginRuntime.addEventListener('applied', ({ detail }) => {
      applied.push(...detail.operations.map(({ id }) => id))
    })
    pluginRuntime.addEventListener('changed', ({ detail }) => {
      changed.push(detail.plugins)
    })
    const [first] = await plugins.tag.operation.saveTag('first', 'red')
    const [second] = await plugins.tag.operation.saveTag('second', 'blue')
    const tag = (operation: typeof first, seq: number): StampedOperation => ({
      ...operation!,
      id: uuidv7(),
      actor: 'Z',
      seq,
      lamport: 10 + seq,
      version: 1,
      user: 'bob',
    })
    const operations = [
      tag(first, 1),
      messagePost(messageId, 'from bob', 'bob', 2),
      tag(second, 2),
    ]

    await pluginRuntime.applyReceived(operations)

    expect(
      await Promise.all(operations.map(({ id }) => operationLog.getStatus(id)))
    ).toEqual(['applied', 'applied', 'applied'])
    expect(applied).toEqual([operations[0]!.id, operations[2]!.id])
    expect(beginRebuild).toHaveBeenCalledTimes(1)
    expect(changed).toEqual([['tag', 'message']])
  })

  test('bob の post を受信した後で、同じ messageId でログの順で後の mallory の post を受信すると、mallory の post は applied で、投稿者は bob、版は bob の post の版だけ', async () => {
    const messageId = messages.columns.id.as(uuidv7())
    const bobPost = messagePost(messageId, 'from bob', 'bob', 1)
    const malloryPost = messagePost(messageId, 'forged', 'mallory', 2)
    const { plugins, pluginRuntime, operationLog, pluginManager } =
      await setupPlugins(messageDefs)
    const exposed = pluginRuntime.expose(plugins)
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')

    await pluginRuntime.applyReceived([bobPost])
    await pluginRuntime.applyReceived([malloryPost])

    expect(beginRebuild).not.toHaveBeenCalled()
    expect(await operationLog.getStatus(malloryPost.id)).toBe('applied')
    expect(await exposed.message.core.getMessage(messageId)).toMatchObject({
      author: 'bob',
      text: 'from bob',
      heads: [bobPost.id],
    })
    expect(
      (await exposed.message.core.getVersions(messageId)).map(({ id }) => id)
    ).toEqual([bobPost.id])
  })

  test('1 回の受信の中で作り直したら、同じ受信の残りのそのプラグインの operation は consume せず applied も出さず、changed は 1 回', async () => {
    const messageId = messages.columns.id.as(uuidv7())
    const malloryPost = messagePost(messageId, 'forged', 'mallory', 5)
    const bobPost = messagePost(messageId, 'from bob', 'bob', 2)
    const bobEdit = messageEdit(messageId, [bobPost.id], 'edited', 'bob', 7)
    // 作り直す前の表でも適用できる (consume すれば applied が出る)
    const otherPost = messagePost(
      messages.columns.id.as(uuidv7()),
      'other',
      'bob',
      8
    )
    const operations = [malloryPost, bobPost, bobEdit, otherPost]
    const { plugins, pluginRuntime, operationLog } =
      await setupPlugins(messageDefs)
    const events = recordEvents(pluginRuntime)

    await pluginRuntime.applyReceived(operations)

    expect(events.applied.map((ops) => ops.map(({ id }) => id))).toEqual([
      [malloryPost.id],
    ])
    expect(events.changed).toEqual([['message']])
    expect(events.broken).toEqual([])
    for (const { id } of operations) {
      expect(await operationLog.getStatus(id)).toBe('applied')
    }
    expect(
      await pluginRuntime.expose(plugins).message.core.getMessage(messageId)
    ).toMatchObject({ author: 'bob', text: 'edited', heads: [bobEdit.id] })
  })

  test('consume で常に RebuildRequiredError を投げるプラグインの operation を受信すると、プラグインは 1 回だけ作り直され、その operation は broken になる', async () => {
    const { pluginRuntime, operationLog, pluginManager, sqlStore } =
      await setupPlugins({ rebuilding: rebuildingPluginDef })
    const events = recordEvents(pluginRuntime)
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')
    const operation = received({
      plugin: 'rebuilding',
      type: 'always',
      body: {},
      lamport: 1,
    })

    await pluginRuntime.applyReceived([operation])

    expect(beginRebuild).toHaveBeenCalledTimes(1)
    expect(await operationLog.getStatus(operation.id)).toBe('broken')
    expect(events.broken).toEqual([operation.id])
    expect(events.applied).toEqual([])
    expect(events.changed).toEqual([['rebuilding']])
    expect(pluginManager.getPendingRebuilds()).toEqual([])
    expect(
      await fetchFormatRecord(sqlStore, { kind: 'plugin', name: 'rebuilding' })
    ).not.toHaveProperty('rebuilding')
  })

  test('allow が RebuildRequiredError を投げると、受信では作り直さずに broken になり、can は reject する', async () => {
    const { plugins, pluginRuntime, operationLog, pluginManager } =
      await setupPlugins({ rebuilding: rebuildingPluginDef })
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')
    const operation = received({
      plugin: 'rebuilding',
      type: 'guarded',
      body: {},
      lamport: 1,
    })

    await pluginRuntime.applyReceived([operation])

    expect(await operationLog.getStatus(operation.id)).toBe('broken')
    await expect(
      pluginRuntime.expose(plugins).rebuilding.can.guarded()
    ).rejects.toThrow('RebuildRequiredError')
    expect(beginRebuild).not.toHaveBeenCalled()
  })

  test('手元の operator の consume が RebuildRequiredError を投げると、作り直さずに reject し、ログに残さない', async () => {
    const { plugins, pluginRuntime, pluginManager, sqlStore } =
      await setupPlugins({ rebuilding: rebuildingPluginDef })
    const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')

    await expect(
      pluginRuntime.expose(plugins).rebuilding.operator.always()
    ).rejects.toThrow(RebuildRequiredError)

    expect(beginRebuild).not.toHaveBeenCalled()
    expect(await statusesOf(sqlStore, 'rebuilding')).toEqual([])
  })
})

describe('tag の重なったタグの作成', () => {
  test('同じ名前で色の違う 2 つの saveTag をログの順と逆の順に受信すると、タグの色と検索対象の作成時刻はログの順で前の saveTag のもの', async () => {
    const tagId = 'tag:todo'
    const earlier = received({
      plugin: 'tag',
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'red' },
      lamport: 1,
    })
    await new Promise((resolve) => setTimeout(resolve, 2))
    const later = received({
      plugin: 'tag',
      type: 'saveTag',
      body: { tagId, name: 'todo', color: 'blue' },
      lamport: 2,
    })
    const { plugins, pluginRuntime, sqlStore } = await setupPlugins({
      tag: tagPluginDef,
    })

    await pluginRuntime.applyReceived([later])
    await pluginRuntime.applyReceived([earlier])

    const exposed = pluginRuntime.expose(plugins)
    expect(await exposed.tag.core.getTagByName('todo')).toEqual({
      id: tagId,
      name: 'todo',
      displayName: 'todo',
      color: 'red',
    })
    expect(
      await sqlStore.sql`
        SELECT created_at FROM searchable_records WHERE id = ${tagId}
      `.fetch()
    ).toEqual([{ createdAt: uuidv7Timestamp(earlier.id) }])
  })
})

describe('前の形のタグ', () => {
  test('ランダムな ID のタグを作って付けたワークスペースを今の形の tag で開くと、tag が作り直され、そのタグは無く、saveTag は ignored、attach は waiting', async () => {
    const { first, reopen } = await setupFile({ tag: tagPluginDef })
    const store = first.sqlStore
    const tagId = crypto.randomUUID()
    const saveTagId = uuidv7()
    // 前の形の tag の端末が書いたログと表 (ID はランダム、表示名の type は無い)
    await store.sql`
      INSERT INTO operations (id, plugin, actor, seq, lamport, type, version, user, body, status)
      VALUES
        (${saveTagId}, 'tag', 'X', 1, 1, 'saveTag', 1, NULL, ${JSON.stringify({ tagId, name: 'todo', color: 'red' })}, 'applied'),
        (${uuidv7()}, 'tag', 'X', 2, 2, 'attach', 1, NULL, ${JSON.stringify({ tagId, recordId: 'record-1' })}, 'applied')
    `.execute()
    await store.sql`
      INSERT INTO tags (id, name, color, operation_id, lamport)
      VALUES (${tagId}, 'todo', 'red', ${saveTagId}, 1)
    `.execute()
    await store.sql`
      INSERT INTO tag_records (tag_id, record_id, attached, lamport, operation_id)
      VALUES (${tagId}, 'record-1', 1, 2, ${saveTagId})
    `.execute()
    await rewriteFormatRecord(
      store,
      { kind: 'plugin', name: 'tag' },
      (format) => {
        const {
          initDisplayName: _init,
          rename: _rename,
          ...bodies
        } = format['bodies'] as Record<string, unknown>
        return { ...format, bodies: bodies as (typeof format)['bodies'] }
      }
    )

    const reopened = await reopen(first, { tag: tagPluginDef })
    await reopened.pluginRuntime.retryUnapplied()

    expect(await statusesOf(reopened.sqlStore, 'tag')).toMatchObject([
      { type: 'saveTag', status: 'ignored' },
      { type: 'attach', status: 'waiting' },
    ])
    expect(await reopened.sqlStore.sql`SELECT id FROM tags`.fetch()).toEqual([])
    expect(
      await reopened.sqlStore.sql`SELECT tag_id FROM tag_records`.fetch()
    ).toEqual([])
    expect(
      await reopened.plugins.tag.core.getTagsByRecordId('record-1')
    ).toEqual([])
  })
})
