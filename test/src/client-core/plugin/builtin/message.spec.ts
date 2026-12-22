import { afterEach, describe, expect, test, vi } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type {
  MessageCursor,
  MessageView,
} from '@nomie/client-core/plugin/builtin/message/index.ts'
import * as messageTable from '@nomie/client-core/plugin/builtin/message/table.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import * as tagTable from '@nomie/client-core/plugin/builtin/tag/table.ts'
import type {
  OperationBody,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { NotAllowedError } from '@nomie/client-core/errors.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

type MessageId = messageTable.Message['id']

/** ビルトインのプラグインを読み込んだ端末。operation の user は `currentUser.set` で変える (既定は `user`) */
async function setup({ user = null }: { user?: string | null } = {}) {
  const context = await setupPlugins(builtinPluginDefs, { user })
  const exposed = context.pluginRuntime.expose(context.plugins)
  return {
    ...context,
    exposed,
    /** ログの operation を (lamport, id) の順に返す。body は JSON から戻す */
    async fetchOperations(): Promise<StampedOperation[]> {
      const rows = await context.sqlStore.sql`
        SELECT id, plugin, actor, seq, lamport, type, version, user, body
        FROM operations ORDER BY lamport, id
      `.fetch<Omit<StampedOperation, 'body'> & { body: string }>()
      return rows.map((row) => ({
        ...row,
        body: JSON.parse(row.body) as OperationBody,
      }))
    },
  }
}

type Terminal = Awaited<ReturnType<typeof setup>>

/** 2 つの端末に、互いに持っていない operation を受信させる */
async function sync(a: Terminal, b: Terminal) {
  await b.pluginRuntime.applyReceived(await a.fetchOperations())
  await a.pluginRuntime.applyReceived(await b.fetchOperations())
}

/** 他の端末 (既定は actor Y) で生成された message プラグインの operation。lamport は省略すると seq と同じ */
function remoteMessageOperation(
  props: Pick<StampedOperation, 'type' | 'body' | 'seq'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'message',
    actor: 'Y',
    lamport: props.seq,
    version: 1,
    user: null,
    ...props,
  }
}

/** message の版と bases の行 */
async function fetchVersionRows({ sqlStore }: Terminal) {
  return {
    versions: await sqlStore.table(messageTable.messageVersions)
      .select`ORDER BY id`,
    bases: await sqlStore.table(messageTable.messageVersionBases)
      .select`ORDER BY version_id, base_id`,
  }
}

/** message を 1 件投稿し、その ID と post の operation の id を返す */
async function post({ exposed, fetchOperations }: Terminal, text: string) {
  await exposed.message.operator.post(text, [])
  const operation = (await fetchOperations())
    .filter(({ type }) => type === 'post')
    .at(-1)!
  return {
    messageId: operation.body['messageId'] as MessageId,
    postId: operation.id,
  }
}

describe('message', () => {
  describe('投稿の operation', () => {
    test('post は、message の post と、tags の順の tag の attach を返し、attach の recordId は post の messageId', async () => {
      const { plugins, exposed } = await setup()
      await exposed.tag.operator.saveTag('a', 'red')
      await exposed.tag.operator.saveTag('b', 'green')

      const operations = await plugins.message.operation.post('hello', [
        { name: 'a', displayName: 'a' },
        { name: 'b', displayName: 'B' },
      ])

      expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
        { plugin: 'message', type: 'post' },
        { plugin: 'tag', type: 'attach' },
        { plugin: 'tag', type: 'attach' },
      ])
      const [postOperation, ...attaches] = operations
      expect(Object.keys(postOperation!.body).sort()).toEqual([
        'messageId',
        'text',
      ])
      const messageId = postOperation!.body['messageId']
      expect(postOperation!.body['text']).toBe('hello')
      expect(attaches.map(({ body }) => body)).toEqual([
        { tagId: 'tag:a', recordId: messageId },
        { tagId: 'tag:b', recordId: messageId },
      ])
    })

    test('タグを付けない post は、message の post だけを返す', async () => {
      const { plugins } = await setup()

      const operations = await plugins.message.operation.post('hello', [])

      expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
        { plugin: 'message', type: 'post' },
      ])
      expect(() =>
        // @ts-expect-error -- tags は省略できない (境を越える関数は省略できる引数を持たない)
        plugins.message.operation.post('hello')
      ).toBeTypeOf('function')
    })

    test('手元に無いタグを付けた post は、タグを作り、最初の表示名を付けて、message に付ける', async () => {
      const { plugins, exposed } = await setup()

      await exposed.message.operator.post('hello', [
        { name: 'todo', displayName: 'ToDo' },
      ])

      const [message] = await plugins.message.core.getTimeline({ limit: 10 })
      expect(
        await plugins.tag.core.getTagsByRecordId(message!.id)
      ).toStrictEqual([
        { id: 'tag:todo', name: 'todo', displayName: 'ToDo', color: '' },
      ])
    })

    test('同じ名前を 2 回渡すと、attach は 1 つだけ', async () => {
      const { plugins, exposed } = await setup()
      await exposed.tag.operator.saveTag('a', 'red')

      const operations = await plugins.message.operation.post('hello', [
        { name: 'a', displayName: 'a' },
        { name: 'a', displayName: 'A' },
      ])

      expect(operations.map(({ type }) => type)).toEqual(['post', 'attach'])
    })

    test('規則に合わない名前のタグを含む post は reject し、ログにも message と tag のテーブルにも何も残らない', async () => {
      const { exposed, sqlStore, fetchOperations } = await setup()

      await expect(
        exposed.message.operator.post('hello', [
          { name: 'ok', displayName: 'ok' },
          { name: 'Not Ok', displayName: 'Not Ok' },
        ])
      ).rejects.toThrow()

      expect(await fetchOperations()).toEqual([])
      expect(await sqlStore.table(messageTable.messages).select``).toEqual([])
      expect(
        await sqlStore.table(messageTable.messageVersions).select``
      ).toEqual([])
      expect(await sqlStore.table(tagTable.tags).select``).toEqual([])
    })

    test('user alice で投稿した message は、本文が hello、投稿者が alice、未削除・未編集で、heads が post の operation の id だけ', async () => {
      const context = await setup({ user: 'alice' })
      const { messageId, postId } = await post(context, 'hello')

      const message = await context.plugins.message.core.getMessage(messageId)

      assertIsNotAny(message).is<MessageView | null>()
      expect(message).toStrictEqual({
        id: messageId,
        author: 'alice',
        createdAt: uuidv7Timestamp(postId),
        deleted: false,
        versionId: postId,
        text: 'hello',
        heads: [postId],
        conflicted: false,
        edited: false,
      })
    })

    test('post の consume は、message を検索対象 (type messages、作成時刻は operation の作成時刻) に登録する', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')

      expect(
        await context.sqlStore.table(searchableTable.records)
          .select`WHERE source = ${'message'}`
      ).toStrictEqual([
        {
          id: messageId,
          source: 'message',
          type: 'messages',
          createdAt: uuidv7Timestamp(postId),
        },
      ])
    })

    test('user が null のまま投稿すると、投稿者が null の message ができる', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')

      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({ author: null, text: 'hello' })
    })

    test('無い message の getMessage は null', async () => {
      const { plugins } = await setup()

      expect(
        await plugins.message.core.getMessage(
          messageTable.messages.columns.id.as(uuidv7())
        )
      ).toBeNull()
    })
  })

  describe('編集の operation', () => {
    test('edit は、body が messageId・bases・text だけの message の edit を 1 つだけ返す', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      const { heads } =
        (await context.plugins.message.core.getMessage(messageId))!

      const operations = await context.plugins.message.operation.edit(
        messageId,
        heads,
        'hello!'
      )

      expect(operations).toEqual([
        {
          plugin: 'message',
          type: 'edit',
          body: { messageId, bases: [postId], text: 'hello!' },
        },
      ])
    })

    test('bases が空の edit は reject する', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')

      await expect(
        context.plugins.message.operation.edit(messageId, [], 'hello!')
      ).rejects.toThrow('empty')
    })

    test('他の message の版を bases にした edit は reject する', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')
      const other = await post(context, 'other')

      await expect(
        context.plugins.message.operation.edit(
          messageId,
          [messageTable.messageVersions.columns.id.as(other.postId)],
          'hello!'
        )
      ).rejects.toThrow(other.postId)
      // 公開面の operator も、何も記録せずに reject する
      await expect(
        context.exposed.message.operator.edit(
          messageId,
          [messageTable.messageVersions.columns.id.as(other.postId)],
          'hello!'
        )
      ).rejects.toThrow(other.postId)
      expect((await context.fetchOperations()).map(({ type }) => type)).toEqual(
        ['post', 'post']
      )
    })
  })

  describe('版と heads', () => {
    test('heads を bases にして編集すると、本文が新しくなり、編集済みで、heads が edit の operation の id だけになる', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')
      const { heads } =
        (await context.plugins.message.core.getMessage(messageId))!

      await context.exposed.message.operator.edit(messageId, heads, 'hello!')

      const editId = (await context.fetchOperations()).at(-1)!.id
      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({
        versionId: editId,
        text: 'hello!',
        heads: [editId],
        conflicted: false,
        edited: true,
      })
    })

    test('2 つの端末が同じ heads を bases にして並行に編集すると、両方で 2 つの edit の版が heads になって競合し、表示する版は (lamport, id) が後の方', async () => {
      const a = await setup()
      const b = await setup()
      const { messageId, postId } = await post(a, 'hello')
      await sync(a, b)
      const bases = [messageTable.messageVersions.columns.id.as(postId)]

      await a.exposed.message.operator.edit(messageId, bases, 'from a')
      await b.exposed.message.operator.edit(messageId, bases, 'from b')
      await sync(a, b)

      const edits = (await a.fetchOperations()).filter(
        ({ type }) => type === 'edit'
      )
      // 同期のあとの並行な編集なので、同じ lamport (id の後の方が勝つ)
      expect(new Set(edits.map(({ lamport }) => lamport)).size).toBe(1)
      const [loser, winner] = edits.toSorted((x, y) =>
        x.id < y.id ? -1 : 1
      ) as [StampedOperation, StampedOperation]
      for (const terminal of [a, b]) {
        expect(
          await terminal.plugins.message.core.getMessage(messageId)
        ).toMatchObject({
          versionId: winner.id,
          text: winner.body['text'],
          heads: [winner.id, loser.id],
          conflicted: true,
          edited: true,
        })
      }
    })

    test('競合している 2 つの heads を両方とも bases にして編集すると、heads はその edit の版だけになり、競合ではなくなる', async () => {
      const a = await setup()
      const b = await setup()
      const { messageId, postId } = await post(a, 'hello')
      await sync(a, b)
      const bases = [messageTable.messageVersions.columns.id.as(postId)]
      await a.exposed.message.operator.edit(messageId, bases, 'from a')
      await b.exposed.message.operator.edit(messageId, bases, 'from b')
      await sync(a, b)
      const { heads } = (await a.plugins.message.core.getMessage(messageId))!
      expect(heads).toHaveLength(2)

      await a.exposed.message.operator.edit(messageId, heads, 'merged')
      await sync(a, b)

      const mergeId = (await a.fetchOperations()).at(-1)!.id
      for (const terminal of [a, b]) {
        expect(
          await terminal.plugins.message.core.getMessage(messageId)
        ).toMatchObject({
          versionId: mergeId,
          text: 'merged',
          heads: [mergeId],
          conflicted: false,
        })
      }
    })

    test('元にした版 V より先に、V を bases に持つ edit が届くと、V が届いたあとの heads は先に届いた edit の版だけになる', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      const v = remoteMessageOperation({
        type: 'edit',
        body: { messageId, bases: [postId], text: 'v' },
        seq: 1,
        lamport: 2,
      })
      const later = remoteMessageOperation({
        type: 'edit',
        body: { messageId, bases: [v.id], text: 'later' },
        seq: 2,
        lamport: 3,
      })

      await context.pluginRuntime.applyReceived([later])
      // V が届くまでは、post の版も heads に残る (一時的に競合に見える)
      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({
        text: 'later',
        heads: [later.id, postId],
        conflicted: true,
      })

      await context.pluginRuntime.applyReceived([v])

      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({
        versionId: later.id,
        text: 'later',
        heads: [later.id],
        conflicted: false,
      })
    })

    test('同じ edit を 2 度 consume しても (再試行しても)、版と bases の行は変わらない', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      await context.exposed.message.operator.edit(
        messageId,
        [messageTable.messageVersions.columns.id.as(postId)],
        'hello!'
      )
      const edit = (await context.fetchOperations()).at(-1)!
      const before = await fetchVersionRows(context)
      expect(before.versions).toHaveLength(2)
      expect(before.bases).toHaveLength(1)

      // 適用済みの edit を未適用に戻して、retryUnapplied で再び consume させる
      await context.sqlStore.sql`
        UPDATE operations SET status = 'broken' WHERE id = ${edit.id}
      `.execute()
      await context.pluginRuntime.retryUnapplied()

      expect(await context.operationLog.getStatus(edit.id)).toBe('applied')
      expect(await fetchVersionRows(context)).toStrictEqual(before)
    })

    test('bases に同じ ID が重なった edit を受信しても、bases の行は 1 つ', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      const edit = remoteMessageOperation({
        type: 'edit',
        body: { messageId, bases: [postId, postId], text: 'hello!' },
        seq: 1,
        lamport: 2,
      })

      await context.pluginRuntime.applyReceived([edit])

      expect((await fetchVersionRows(context)).bases).toStrictEqual([
        { messageId, versionId: edit.id, baseId: postId },
      ])
    })

    test('自分の id と post の版を bases に持つ edit を受信して heads が 0 件になると、(lamport, id) が最も後の版を heads とみなし、その heads を bases にした edit で heads が元に戻る', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      const cycleId = uuidv7()
      const cycle = remoteMessageOperation({
        id: cycleId,
        type: 'edit',
        body: { messageId, bases: [postId, cycleId], text: 'cycle' },
        seq: 1,
        lamport: 2,
      })

      await context.pluginRuntime.applyReceived([cycle])

      const expected = {
        versionId: cycleId,
        text: 'cycle',
        heads: [cycleId],
        conflicted: false,
        edited: true,
      }
      const { core } = context.plugins.message
      expect(await core.getMessage(messageId)).toMatchObject(expected)
      expect(await core.getTimeline({ limit: 10 })).toMatchObject([expected])

      await context.exposed.message.operator.edit(
        messageId,
        expected.heads.map((id) =>
          messageTable.messageVersions.columns.id.as(id)
        ),
        'fixed'
      )
      const fixId = (await context.fetchOperations()).at(-1)!.id

      expect(await core.getMessage(messageId)).toMatchObject({
        versionId: fixId,
        text: 'fixed',
        heads: [fixId],
        conflicted: false,
      })
    })
  })

  describe('編集と削除の許可', () => {
    test('user alice が投稿した message に、user bob で edit を呼ぶと NotAllowedError で reject し、版は増えない', async () => {
      const context = await setup({ user: 'alice' })
      const { messageId, postId } = await post(context, 'hello')
      const before = await fetchVersionRows(context)

      context.currentUser.set('bob')
      await expect(
        context.exposed.message.operator.edit(
          messageId,
          [messageTable.messageVersions.columns.id.as(postId)],
          'hello!'
        )
      ).rejects.toThrow(NotAllowedError)

      expect(await fetchVersionRows(context)).toStrictEqual(before)
      expect((await context.fetchOperations()).map(({ type }) => type)).toEqual(
        ['post']
      )
    })

    test('user alice が投稿した message への、user が bob の edit を受信すると ignored になり、版は増えない', async () => {
      const context = await setup({ user: 'alice' })
      const { messageId, postId } = await post(context, 'hello')
      const before = await fetchVersionRows(context)
      const edit = remoteMessageOperation({
        type: 'edit',
        body: { messageId, bases: [postId], text: 'hello!' },
        seq: 1,
        lamport: 2,
        user: 'bob',
      })

      await context.pluginRuntime.applyReceived([edit])

      expect(await context.operationLog.getStatus(edit.id)).toBe('ignored')
      expect(await fetchVersionRows(context)).toStrictEqual(before)
    })

    test('post より先に受信した edit は waiting になり、post の受信のあとで applied になる', async () => {
      const context = await setup()
      const messageId = messageTable.messages.columns.id.as(uuidv7())
      const postOperation = remoteMessageOperation({
        type: 'post',
        body: { messageId, text: 'hello' },
        seq: 1,
        user: 'alice',
      })
      const edit = remoteMessageOperation({
        type: 'edit',
        body: { messageId, bases: [postOperation.id], text: 'hello!' },
        seq: 2,
        user: 'alice',
      })

      await context.pluginRuntime.applyReceived([edit])
      expect(await context.operationLog.getStatus(edit.id)).toBe('waiting')
      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toBeNull()

      await context.pluginRuntime.applyReceived([postOperation])

      expect(await context.operationLog.getStatus(edit.id)).toBe('applied')
      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({ author: 'alice', text: 'hello!', heads: [edit.id] })
    })

    test('user alice が投稿した message の can.edit と can.delete は、ログイン中のユーザが alice なら真、bob なら偽', async () => {
      const context = await setup({ user: 'alice' })
      const { messageId } = await post(context, 'hello')
      const { heads } =
        (await context.plugins.message.core.getMessage(messageId))!
      const { can } = context.exposed.message

      expect(await can.edit(messageId, heads, 'hello!')).toBe(true)
      expect(await can.delete(messageId)).toBe(true)

      context.currentUser.set('bob')
      expect(await can.edit(messageId, heads, 'hello!')).toBe(false)
      expect(await can.delete(messageId)).toBe(false)
    })

    test('投稿者が null の message は、user が null の edit で編集でき、user が alice の edit では編集できない', async () => {
      const context = await setup()
      const { messageId, postId } = await post(context, 'hello')
      const bases = [messageTable.messageVersions.columns.id.as(postId)]

      context.currentUser.set('alice')
      await expect(
        context.exposed.message.operator.edit(messageId, bases, 'by alice')
      ).rejects.toThrow(NotAllowedError)

      context.currentUser.set(null)
      await context.exposed.message.operator.edit(messageId, bases, 'by null')

      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({ author: null, text: 'by null', edited: true })
    })
  })

  describe('論理削除', () => {
    test('delete は、body が messageId だけの message の delete を 1 つだけ返す', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')

      expect(await context.plugins.message.operation.delete(messageId)).toEqual(
        [{ plugin: 'message', type: 'delete', body: { messageId } }]
      )
    })

    test('削除した message は削除済みで返り、検索対象から外れる', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')

      await context.exposed.message.operator.delete(messageId)

      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({ text: 'hello', deleted: true })
      expect(
        await context.plugins.message.core.getTimeline({ limit: 10 })
      ).toEqual([])
      expect(
        await context.sqlStore.table(searchableTable.records)
          .select`WHERE source = ${'message'}`
      ).toEqual([])
    })

    test('2 つの端末で同じ message への delete と edit を並行に出して同期すると、両方で削除済みで、edit の版も持つ', async () => {
      const a = await setup()
      const b = await setup()
      const { messageId, postId } = await post(a, 'hello')
      await sync(a, b)

      await a.exposed.message.operator.delete(messageId)
      await b.exposed.message.operator.edit(
        messageId,
        [messageTable.messageVersions.columns.id.as(postId)],
        'hello!'
      )
      await sync(a, b)

      const editId = (await b.fetchOperations()).find(
        ({ type }) => type === 'edit'
      )!.id
      for (const terminal of [a, b]) {
        expect(
          await terminal.plugins.message.core.getMessage(messageId)
        ).toMatchObject({
          deleted: true,
          text: 'hello!',
          heads: [editId],
          edited: true,
        })
      }
    })

    test('削除済みの message への edit は、版を増やし、削除済みのまま', async () => {
      const context = await setup()
      const { messageId } = await post(context, 'hello')
      await context.exposed.message.operator.delete(messageId)
      const { heads } =
        (await context.plugins.message.core.getMessage(messageId))!

      await context.exposed.message.operator.edit(messageId, heads, 'hello!')

      expect(
        await context.plugins.message.core.getVersions(messageId)
      ).toHaveLength(2)
      expect(
        await context.plugins.message.core.getMessage(messageId)
      ).toMatchObject({ deleted: true, text: 'hello!', edited: true })
      expect(
        await context.sqlStore.table(searchableTable.records)
          .select`WHERE source = ${'message'}`
      ).toEqual([])
    })
  })

  describe('timeline の読み取り', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    /** 作成時刻を 1 秒ずつずらして 3 件投稿し、古い順の ID を返す */
    async function postThree(context: Terminal) {
      const ids: MessageId[] = []
      for (const [i, text] of ['first', 'second', 'third'].entries()) {
        vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 0, i))
        ids.push((await post(context, text)).messageId)
      }
      return ids
    }

    test('作成時刻の違う 3 件のうち、limit 2 では新しい方の 2 件が古い順に返る', async () => {
      const context = await setup()
      const [, second, third] = await postThree(context)

      const timeline = await context.plugins.message.core.getTimeline({
        limit: 2,
      })

      assertIsNotAny(timeline).is<MessageView[]>()
      expect(timeline.map(({ id, text }) => ({ id, text }))).toEqual([
        { id: second, text: 'second' },
        { id: third, text: 'third' },
      ])
    })

    test('真ん中の件の (作成時刻, ID) をカーソルにすると、before では最も古い 1 件が、after では最も新しい 1 件が返る', async () => {
      const context = await setup()
      const [first, second, third] = await postThree(context)
      const { createdAt } = (await context.plugins.message.core.getMessage(
        second!
      ))!
      const cursor = { createdAt, id: second! }
      const { getTimeline } = context.plugins.message.core

      expect(
        (await getTimeline({ limit: 10, before: cursor })).map(({ id }) => id)
      ).toEqual([first])
      expect(
        (await getTimeline({ limit: 10, after: cursor })).map(({ id }) => id)
      ).toEqual([third])
    })

    test('作成時刻が同じ 2 件は、ID の小さい方が先に返る', async () => {
      const context = await setup()
      vi.setSystemTime(Date.UTC(2026, 0, 1))
      const ids = [
        (await post(context, 'a')).messageId,
        (await post(context, 'b')).messageId,
      ]

      const timeline = await context.plugins.message.core.getTimeline({
        limit: 10,
      })

      expect(new Set(timeline.map(({ createdAt }) => createdAt)).size).toBe(1)
      expect(timeline.map(({ id }) => id)).toEqual(ids.toSorted())
    })

    test('before と after は同時に渡せない', async () => {
      const { plugins } = await setup()
      const cursor = {
        createdAt: 0,
        id: messageTable.messages.columns.id.as(uuidv7()),
      }

      expect(() =>
        plugins.message.core.getTimeline(
          // @ts-expect-error -- before と after の両方を渡している
          { limit: 10, before: cursor, after: cursor }
        )
      ).toBeTypeOf('function')
    })
  })

  describe('timeline の範囲の読み取り', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    /** 作成時刻を `second` 秒にして投稿し、その (作成時刻, ID) を返す */
    async function postAt(context: Terminal, text: string, second: number) {
      vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 0, second))
      const { messageId } = await post(context, text)
      const { createdAt } =
        (await context.plugins.message.core.getMessage(messageId))!
      return { createdAt, id: messageId }
    }

    /** 作成時刻を 2 秒ずつずらして 4 件投稿し、古い順のカーソルを返す (間に 1 秒ずらした件を入れられるように) */
    async function postFour(context: Terminal) {
      const cursors = []
      for (const [i, text] of ['1', '2', '3', '4'].entries()) {
        cursors.push(await postAt(context, text, i * 2))
      }
      return cursors as [
        MessageCursor,
        MessageCursor,
        MessageCursor,
        MessageCursor,
      ]
    }

    test('両端のカーソルの message を含めて、古い順に返る', async () => {
      const context = await setup()
      const [, second, third] = await postFour(context)

      const range = await context.plugins.message.core.getTimelineRange({
        from: second,
        to: third,
        limit: 10,
        side: 'oldest',
      })

      assertIsNotAny(range).is<MessageView[]>()
      expect(range.map(({ text }) => text)).toEqual(['2', '3'])
    })

    test('範囲が limit より多ければ、古い側の limit 件が返る', async () => {
      const context = await setup()
      const [first, , , fourth] = await postFour(context)

      const range = await context.plugins.message.core.getTimelineRange({
        from: first,
        to: fourth,
        limit: 2,
        side: 'oldest',
      })

      expect(range.map(({ text }) => text)).toEqual(['1', '2'])
    })

    test('side が newest なら、範囲の新しい側の limit 件が古い順に返る', async () => {
      const context = await setup()
      const [first, , , fourth] = await postFour(context)

      const range = await context.plugins.message.core.getTimelineRange({
        from: first,
        to: fourth,
        limit: 2,
        side: 'newest',
      })

      expect(range.map(({ text }) => text)).toEqual(['3', '4'])
    })

    test('作成時刻が範囲の途中の message を受信すると、同じ範囲の読み直しに含まれる', async () => {
      const a = await setup()
      const b = await setup()
      const [first, , third] = await postFour(a)
      const { getTimelineRange } = a.plugins.message.core
      const range = {
        from: first,
        to: third,
        limit: 10,
        side: 'oldest' as const,
      }
      expect((await getTimelineRange(range)).map(({ text }) => text)).toEqual([
        '1',
        '2',
        '3',
      ])

      await postAt(b, 'between', 3)
      await sync(a, b)

      expect((await getTimelineRange(range)).map(({ text }) => text)).toEqual([
        '1',
        '2',
        'between',
        '3',
      ])
    })

    test('削除した message のカーソルも、範囲の端として使える', async () => {
      const context = await setup()
      const [, second, , fourth] = await postFour(context)
      await context.exposed.message.operator.delete(second.id)

      const range = await context.plugins.message.core.getTimelineRange({
        from: second,
        to: fourth,
        limit: 10,
        side: 'oldest',
      })

      expect(range.map(({ text }) => text)).toEqual(['3', '4'])
    })
  })

  describe('版の一覧', () => {
    test('1 回編集した message の版は、post の版 (bases が空) と edit の版 (bases が post の版だけ) がこの順に返る', async () => {
      const context = await setup({ user: 'alice' })
      const { messageId, postId } = await post(context, 'hello')
      await context.exposed.message.operator.edit(
        messageId,
        [messageTable.messageVersions.columns.id.as(postId)],
        'hello!'
      )
      const [postOperation, editOperation] = await context.fetchOperations()

      const versions = await context.plugins.message.core.getVersions(messageId)

      assertIsNotAny(versions[0]?.bases).is<
        messageTable.MessageVersion['id'][] | undefined
      >()
      expect(versions).toStrictEqual([
        {
          id: postId,
          text: 'hello',
          user: 'alice',
          lamport: postOperation!.lamport,
          time: uuidv7Timestamp(postId),
          bases: [],
        },
        {
          id: editOperation!.id,
          text: 'hello!',
          user: 'alice',
          lamport: editOperation!.lamport,
          time: uuidv7Timestamp(editOperation!.id),
          bases: [postId],
        },
      ])
    })

    test('無い message の版の一覧は空', async () => {
      const { plugins } = await setup()

      expect(
        await plugins.message.core.getVersions(
          messageTable.messages.columns.id.as(uuidv7())
        )
      ).toEqual([])
    })
  })
})
