import { describe, expect, test, vi } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { NotAllowedError } from '@nomie/client-core/errors.ts'
import {
  channelPluginDef,
  isUsableChannelTag,
  newChannelId,
  type Channel,
} from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { channels } from '@nomie/client-core/plugin/builtin/channel/table.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

type ChannelId = Channel['id']

const defs = { channel: channelPluginDef }

/** channel を読み込んだ端末。operation の user は `currentUser.set` で変える (既定は `user`) */
async function setup({ user = null }: { user?: string | null } = {}) {
  const context = await setupPlugins(defs, { user })
  return { ...context, exposed: context.pluginRuntime.expose(context.plugins) }
}

/** 他の端末 (actor Y) で生成された channel の operation。lamport は省略すると seq と同じ */
function remote(
  props: Pick<StampedOperation, 'type' | 'body' | 'seq'> &
    Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'channel',
    actor: 'Y',
    lamport: props.seq,
    version: 1,
    user: null,
    ...props,
  }
}

function createBody(
  channelId: ChannelId,
  name: string,
  isPrivate = false,
  query = '#a'
) {
  return {
    channelId,
    name,
    query,
    tags: [{ name: 'a', displayName: 'A' }],
    private: isPrivate,
  }
}

describe('channel', () => {
  describe('チャンネルの operation', () => {
    test('create は、タグの名前の重なりを除いた (前のものを残す) create を 1 つ返す。ID が null なら UUIDv7 で作り、手元に同じ ID のチャンネルがあれば throw する', async () => {
      const { plugins, exposed } = await setup()

      const operations = await plugins.channel.operation.create(
        '仕事',
        '#work',
        [
          { name: 'work', displayName: 'Work' },
          { name: 'todo', displayName: 'todo' },
          { name: 'work', displayName: 'WORK' },
        ],
        false,
        null
      )

      expect(operations).toEqual([
        {
          plugin: 'channel',
          type: 'create',
          body: {
            channelId: expect.any(String),
            name: '仕事',
            query: '#work',
            tags: [
              { name: 'work', displayName: 'Work' },
              { name: 'todo', displayName: 'todo' },
            ],
            private: false,
          },
        },
      ])
      const id = newChannelId()
      const [withId] = await plugins.channel.operation.create(
        'x',
        '',
        [],
        true,
        id
      )
      expect(withId!.body).toMatchObject({ channelId: id, private: true })
      // 手元に同じ ID のチャンネルがあれば断る
      await exposed.channel.operator.create('x', '', [], false, id)
      await expect(
        plugins.channel.operation.create('y', '', [], false, id)
      ).rejects.toThrow('already exists')
      expect(() =>
        // @ts-expect-error -- channelId は省略できない (境を越える関数は省略できる引数を持たない)
        plugins.channel.operation.create('x', '', [], false)
      ).toBeTypeOf('function')
    })

    test('create と update は、空白だけの名前・読めない query・規則に合わないタグ名・規則に合わない表示名で throw する', async () => {
      const { plugins } = await setup()
      const id = newChannelId()
      const { create, update } = plugins.channel.operation
      const ok = [{ name: 'a', displayName: 'a' }]

      await expect(create(' \u3000', '#a', ok, false, null)).rejects.toThrow(
        'the name of a channel is empty'
      )
      await expect(create('x', '#a (', ok, false, null)).rejects.toThrow(
        'the query of a channel is invalid: "#a ("'
      )
      await expect(
        create(
          'x',
          '#a',
          [{ name: 'Not Ok', displayName: 'Not Ok' }],
          false,
          null
        )
      ).rejects.toThrow()
      await expect(
        create('x', '#a', [{ name: 'a', displayName: '#a' }], false, null)
      ).rejects.toThrow()
      await expect(update(id, ' ', '#a', ok)).rejects.toThrow()
      await expect(update(id, 'x', '#a (', ok)).rejects.toThrow()
      await expect(
        update(id, 'x', '#a', [{ name: 'Not Ok', displayName: 'x' }])
      ).rejects.toThrow()
      expect(await update(id, 'x', '#a', ok)).toHaveLength(1)
    })
  })

  test('投稿欄の初期値に使えるタグは、名前と表示名のどちらも今の規則に合うもの', () => {
    expect(isUsableChannelTag({ name: 'a', displayName: 'A b' })).toBe(true)
    expect(isUsableChannelTag({ name: 'Not Ok', displayName: 'x' })).toBe(false)
    expect(isUsableChannelTag({ name: 'a', displayName: '#a' })).toBe(false)
  })

  describe('保存と読み出し', () => {
    test('作ったチャンネルは、作った人・作成時刻・設定を持って読める', async () => {
      const { exposed } = await setup({ user: 'alice' })
      const id = newChannelId()
      vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['Date'] })
      try {
        await exposed.channel.operator.create(
          '仕事',
          '#work or #job',
          [{ name: 'work', displayName: 'Work' }],
          false,
          id
        )
      } finally {
        vi.useRealTimers()
      }

      const channel = await exposed.channel.core.getChannel(id, 'alice')
      assertIsNotAny(channel).is<Channel | null>()
      expect(channel).toEqual({
        id,
        name: '仕事',
        query: '#work or #job',
        tags: [{ name: 'work', displayName: 'Work' }],
        private: false,
        owner: 'alice',
        createdAt: 1_700_000_000_000,
      })
    })

    test('getChannels は、削除されておらず、パブリックか作った人が viewer のチャンネルを、名前、ID の順に返す。getChannel は見えなければ null', async () => {
      const { exposed, currentUser } = await setup({ user: 'alice' })
      const { create, delete: remove } = exposed.channel.operator
      const diary = newChannelId()
      const work = newChannelId()
      const gone = newChannelId()
      const nobody = newChannelId()
      await create('日記', '#diary', [], true, diary)
      await create('仕事', '#work', [], false, work)
      await create('消した', '', [], false, gone)
      await remove(gone)
      currentUser.set(null)
      await create('誰か', '', [], true, nobody)

      const names = async (viewer: string | null) =>
        (await exposed.channel.core.getChannels(viewer)).map(({ name }) => name)
      // 名前は SQLite の既定の比べ方 (符号位置) の順
      expect(await names('alice')).toEqual(['仕事', '日記'])
      expect(await names('bob')).toEqual(['仕事'])
      expect(await names(null)).toEqual(['仕事', '誰か'])
      expect(await exposed.channel.core.getChannel(diary, 'bob')).toBeNull()
      expect(await exposed.channel.core.getChannel(gone, 'alice')).toBeNull()
      expect(await exposed.channel.core.getChannel(nobody, null)).toMatchObject(
        {
          owner: null,
          private: true,
        }
      )
      expect(
        await exposed.channel.core.getChannel(newChannelId(), 'alice')
      ).toBeNull()
    })

    test('bob の create を受信した後で、同じ channelId でログの順で後の mallory の create を受信すると、applied で、作った人と設定は bob のもの', async () => {
      const { pluginRuntime, operationLog, exposed } = await setup()
      const id = channels.columns.id.as(uuidv7())
      const bob = remote({
        type: 'create',
        body: createBody(id, 'from bob'),
        seq: 1,
        user: 'bob',
      })
      const mallory = remote({
        type: 'create',
        body: createBody(id, 'forged', true),
        seq: 2,
        user: 'mallory',
      })

      await pluginRuntime.applyReceived([bob])
      await pluginRuntime.applyReceived([mallory])

      expect(await operationLog.getStatus(mallory.id)).toBe('applied')
      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        owner: 'bob',
        name: 'from bob',
        private: false,
      })
    })

    test('mallory の create を受信した後で、同じ channelId でログの順で前の bob の create を受信すると、作り直され、作った人は bob で、mallory の update は ignored', async () => {
      const { pluginRuntime, operationLog, exposed, pluginManager } =
        await setup()
      const id = channels.columns.id.as(uuidv7())
      const bob = remote({
        type: 'create',
        body: createBody(id, 'from bob'),
        seq: 1,
        lamport: 2,
        user: 'bob',
      })
      const mallory = remote({
        type: 'create',
        body: createBody(id, 'forged'),
        seq: 2,
        lamport: 5,
        user: 'mallory',
      })
      const malloryUpdate = remote({
        type: 'update',
        body: { channelId: id, name: 'hijacked', query: '', tags: [] },
        seq: 3,
        lamport: 6,
        user: 'mallory',
      })
      await pluginRuntime.applyReceived([mallory, malloryUpdate])
      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        owner: 'mallory',
        name: 'hijacked',
      })
      const beginRebuild = vi.spyOn(pluginManager, 'beginRebuild')

      await pluginRuntime.applyReceived([bob])

      expect(beginRebuild).toHaveBeenCalledTimes(1)
      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        owner: 'bob',
        name: 'from bob',
      })
      expect(await operationLog.getStatus(malloryUpdate.id)).toBe('ignored')
    })
  })

  describe('設定を変える', () => {
    test('update は名前・query・タグをまとめて置き換え、ログの順で前の update は効かない (項目ごとに混ざらない)', async () => {
      const { pluginRuntime, exposed } = await setup()
      const id = channels.columns.id.as(uuidv7())
      const create = remote({
        type: 'create',
        body: createBody(id, 'first'),
        seq: 1,
        user: 'alice',
      })
      const later = remote({
        type: 'update',
        body: {
          channelId: id,
          name: 'later',
          query: '#b',
          tags: [{ name: 'b', displayName: 'b' }],
        },
        seq: 2,
        lamport: 5,
        user: 'alice',
      })
      const earlier = remote({
        type: 'update',
        body: { channelId: id, name: 'earlier', query: '#c', tags: [] },
        seq: 3,
        lamport: 3,
        user: 'alice',
      })

      await pluginRuntime.applyReceived([create, later, earlier])

      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        name: 'later',
        query: '#b',
        tags: [{ name: 'b', displayName: 'b' }],
      })
    })

    test('削除済みのチャンネルへの update も同じ規則で書く (見えないので違いは出ない)', async () => {
      const { exposed, sqlStore } = await setup()
      const id = newChannelId()
      await exposed.channel.operator.create('x', '', [], false, id)
      await exposed.channel.operator.delete(id)

      await exposed.channel.operator.update(id, 'y', '#y', [])

      const [row] = await sqlStore.table(channels).select`WHERE id = ${id}`
      expect(row).toMatchObject({ name: 'y', query: '#y', deleted: true })
    })
  })

  describe('許可', () => {
    test('alice が作ったパブリックなチャンネルは、bob の can.update と can.delete が偽で、bob の operator は NotAllowedError、受信した bob の update は ignored', async () => {
      const { exposed, currentUser, pluginRuntime, operationLog } = await setup(
        { user: 'alice' }
      )
      const id = newChannelId()
      await exposed.channel.operator.create('x', '#a', [], false, id)
      const { can, operator } = exposed.channel

      expect(await can.update(id, 'y', '#a', [])).toBe(true)
      expect(await can.delete(id)).toBe(true)
      currentUser.set('bob')
      expect(await can.update(id, 'y', '#a', [])).toBe(false)
      expect(await can.delete(id)).toBe(false)
      await expect(operator.update(id, 'y', '#a', [])).rejects.toThrow(
        NotAllowedError
      )
      await expect(operator.delete(id)).rejects.toThrow(NotAllowedError)
      const received = remote({
        type: 'update',
        body: { channelId: id, name: 'by bob', query: '', tags: [] },
        seq: 1,
        lamport: 10,
        user: 'bob',
      })
      await pluginRuntime.applyReceived([received])

      expect(await operationLog.getStatus(received.id)).toBe('ignored')
      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        name: 'x',
      })
    })

    test('作った人が null のチャンネルは、user が null の update で変えられ、alice では変えられない', async () => {
      const { exposed, currentUser } = await setup()
      const id = newChannelId()
      await exposed.channel.operator.create('x', '', [], false, id)

      currentUser.set('alice')
      expect(await exposed.channel.can.update(id, 'y', '', [])).toBe(false)
      currentUser.set(null)
      await exposed.channel.operator.update(id, 'y', '', [])

      expect(await exposed.channel.core.getChannel(id, null)).toMatchObject({
        name: 'y',
      })
    })

    test('create より先に受信した update と delete は waiting になり、create の受信のあとで applied になる', async () => {
      const { pluginRuntime, operationLog, exposed } = await setup()
      const id = channels.columns.id.as(uuidv7())
      const create = remote({
        type: 'create',
        body: createBody(id, 'first'),
        seq: 1,
        user: 'alice',
      })
      const update = remote({
        type: 'update',
        body: { channelId: id, name: 'second', query: '#a', tags: [] },
        seq: 2,
        user: 'alice',
      })
      const remove = remote({
        type: 'delete',
        body: { channelId: id },
        seq: 3,
        user: 'alice',
      })

      await pluginRuntime.applyReceived([update, remove])
      expect(await operationLog.getStatus(update.id)).toBe('waiting')
      expect(await operationLog.getStatus(remove.id)).toBe('waiting')

      await pluginRuntime.applyReceived([create])

      expect(await operationLog.getStatus(update.id)).toBe('applied')
      expect(await operationLog.getStatus(remove.id)).toBe('applied')
      expect(await exposed.channel.core.getChannel(id, 'alice')).toBeNull()
    })

    test('受信した、読めない query と規則に合わないタグを持つチャンネルも保存し、作った人は can.delete で真を得る (allow は値を確かめない)', async () => {
      const { pluginRuntime, exposed } = await setup({ user: 'alice' })
      const id = channels.columns.id.as(uuidv7())
      await pluginRuntime.applyReceived([
        remote({
          type: 'create',
          body: {
            channelId: id,
            name: '',
            query: '#a (',
            tags: [{ name: 'Not Ok', displayName: '#x' }],
            private: false,
          },
          seq: 1,
          user: 'alice',
        }),
      ])

      expect(await exposed.channel.core.getChannel(id, 'alice')).toMatchObject({
        name: '',
        query: '#a (',
        tags: [{ name: 'Not Ok', displayName: '#x' }],
      })
      expect(await exposed.channel.can.delete(id)).toBe(true)
    })
  })
})
