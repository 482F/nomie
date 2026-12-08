import { describe, expect, test } from 'vitest'
import { uuidv7, uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { UserView } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { login } from '@nomie/client-core/plugin/builtin/user/login.ts'
import * as userTable from '@nomie/client-core/plugin/builtin/user/table.ts'
import { WaitingError } from '@nomie/client-core/plugin/definer/index.ts'
import type {
  OperationBody,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { NotAllowedError } from '@nomie/client-core/errors.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

/** ビルトインのプラグインを読み込んだ端末。ログイン中のユーザの初期値は `user` (`currentUser.set` で変える) */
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
    /** users の行 (handle の順) */
    fetchUserRows: () =>
      context.sqlStore.table(userTable.users).select`ORDER BY handle`,
  }
}

type Terminal = Awaited<ReturnType<typeof setup>>

/** 2 つの端末に、互いに持っていない operation を受信させる */
async function sync(a: Terminal, b: Terminal) {
  await b.pluginRuntime.applyReceived(await a.fetchOperations())
  await a.pluginRuntime.applyReceived(await b.fetchOperations())
}

/**
 * 他の端末 (既定は actor Y) で生成された user の operation。
 * user は省略すると body の handle (本人)、lamport は省略すると seq と同じ
 */
function remoteUserOperation(
  type: 'register' | 'rename',
  body: { handle: string; displayName: string },
  props: Pick<StampedOperation, 'seq'> & Partial<StampedOperation>
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'user',
    actor: 'Y',
    lamport: props.seq,
    type,
    version: 1,
    user: body.handle,
    body,
    ...props,
  }
}

/** operation の (lamport, id) が最も先のものと最も後のもの */
function firstAndLast(operations: StampedOperation[]) {
  const sorted = operations.toSorted(compareOperations)
  return { first: sorted[0]!, last: sorted.at(-1)! }
}

describe('user', () => {
  describe('登録の operation', () => {
    test('register は user の register の operation を 1 つだけ返し、body は handle と displayName だけを持つ', async () => {
      const { plugins } = await setup()

      expect(await plugins.user.operation.register('alice', 'Alice')).toEqual([
        {
          plugin: 'user',
          type: 'register',
          body: { handle: 'alice', displayName: 'Alice' },
        },
      ])
    })

    test('空の表示名を受け付ける', async () => {
      const context = await setup({ user: 'alice' })

      await context.exposed.user.operator.register('alice', '')

      expect(await context.plugins.user.core.getUser('alice')).toMatchObject({
        handle: 'alice',
        displayName: '',
      })
    })

    test('register の引数は handle と表示名の文字列', async () => {
      const { exposed } = await setup()

      expect(() =>
        exposed.user.operator.register(
          'alice',
          // @ts-expect-error -- displayName は string
          1
        )
      ).toBeDefined()
    })
  })

  describe('登録の consume と先勝ち', () => {
    test('初めての登録で、handle・表示名・登録時刻 (operation の作成時刻) のユーザが 1 件だけできる', async () => {
      const context = await setup({ user: 'alice' })

      await context.exposed.user.operator.register('alice', 'Alice')

      const [register] = await context.fetchOperations()
      expect(await context.plugins.user.core.getUsers()).toEqual([
        {
          handle: 'alice',
          displayName: 'Alice',
          registeredAt: uuidv7Timestamp(register!.id),
        },
      ])
    })

    test('同じ handle の並行な登録は、両方の端末で 1 件にまとまり、(lamport, id) が先の方の表示名と登録時刻になる', async () => {
      const a = await setup({ user: 'alice' })
      const b = await setup({ user: 'alice' })
      await a.exposed.user.operator.register('alice', 'Alice')
      await b.exposed.user.operator.register('alice', 'アリス')

      await sync(a, b)

      const operations = await a.fetchOperations()
      expect(operations.map(({ lamport }) => lamport)).toEqual([1, 1])
      const { first } = firstAndLast(operations)
      const expected = [
        {
          handle: 'alice',
          displayName: first.body['displayName'],
          registeredAt: uuidv7Timestamp(first.id),
        },
      ]
      expect(await a.plugins.user.core.getUsers()).toEqual(expected)
      expect(await b.plugins.user.core.getUsers()).toEqual(expected)
    })

    test('同じ handle の 2 つの登録を、先の方からでも後の方からでも、同じ表示名と登録時刻になる', async () => {
      const earlier = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'earlier' },
        { seq: 1 }
      )
      const later = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'later' },
        { seq: 1, lamport: 2, actor: 'Z' }
      )
      const a = await setup()
      const b = await setup()

      await a.pluginRuntime.applyReceived([earlier])
      await a.pluginRuntime.applyReceived([later])
      await b.pluginRuntime.applyReceived([later])
      await b.pluginRuntime.applyReceived([earlier])

      const expected = [
        {
          handle: 'alice',
          displayName: 'earlier',
          registeredAt: uuidv7Timestamp(earlier.id),
        },
      ]
      expect(await a.plugins.user.core.getUsers()).toEqual(expected)
      expect(await b.plugins.user.core.getUsers()).toEqual(expected)
      expect(await a.fetchUserRows()).toStrictEqual(await b.fetchUserRows())
    })

    test('同じ register を 2 度 consume しても (再試行しても)、行は変わらない', async () => {
      const context = await setup({ user: 'alice' })
      await context.exposed.user.operator.register('alice', 'Alice')
      const [register] = await context.fetchOperations()
      const before = await context.fetchUserRows()
      expect(before).toHaveLength(1)

      // 適用済みの register を未適用に戻して、retryUnapplied で再び consume させる
      await context.sqlStore.sql`
        UPDATE operations SET status = 'broken' WHERE id = ${register!.id}
      `.execute()
      await context.pluginRuntime.retryUnapplied()

      expect(await context.operationLog.getStatus(register!.id)).toBe('applied')
      expect(await context.fetchUserRows()).toStrictEqual(before)
    })
  })

  describe('表示名の変更', () => {
    test('rename は user の rename の operation を 1 つだけ返し、body は handle と displayName だけを持つ', async () => {
      const { plugins } = await setup()

      expect(await plugins.user.operation.rename('alice', 'Alice A.')).toEqual([
        {
          plugin: 'user',
          type: 'rename',
          body: { handle: 'alice', displayName: 'Alice A.' },
        },
      ])
    })

    test('登録済みのユーザの表示名を変えても、登録時刻は変わらない', async () => {
      const context = await setup({ user: 'alice' })
      await context.exposed.user.operator.register('alice', 'Alice')
      const before = await context.plugins.user.core.getUser('alice')

      await context.exposed.user.operator.rename('alice', 'Alice A.')

      expect(await context.plugins.user.core.getUser('alice')).toEqual({
        handle: 'alice',
        displayName: 'Alice A.',
        registeredAt: before!.registeredAt,
      })
      // 登録の列は変えない
      expect(await context.fetchUserRows()).toMatchObject([
        { registeredName: 'Alice', renamedName: 'Alice A.' },
      ])
    })

    test('並行な変更は、両方の端末で (lamport, id) が後の方の表示名になる', async () => {
      const a = await setup({ user: 'alice' })
      const b = await setup({ user: 'alice' })
      await a.exposed.user.operator.register('alice', 'Alice')
      await sync(a, b)
      await a.exposed.user.operator.rename('alice', 'Alice A')
      await b.exposed.user.operator.rename('alice', 'Alice B')

      await sync(a, b)

      const renames = (await a.fetchOperations()).filter(
        ({ type }) => type === 'rename'
      )
      expect(renames.map(({ lamport }) => lamport)).toEqual([2, 2])
      const { last } = firstAndLast(renames)
      for (const terminal of [a, b]) {
        expect(
          (await terminal.plugins.user.core.getUser('alice'))?.displayName
        ).toBe(last.body['displayName'])
      }
      expect(await a.fetchUserRows()).toStrictEqual(await b.fetchUserRows())
    })

    test('変更のあとに、それより (lamport, id) が後の登録を受信しても、変更の表示名と登録時刻のまま', async () => {
      const context = await setup({ user: 'alice' })
      await context.exposed.user.operator.register('alice', 'Alice')
      await context.exposed.user.operator.rename('alice', 'Alice A.')
      const before = await context.plugins.user.core.getUser('alice')
      // 長くオフラインだった端末の再登録
      const reregister = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'old' },
        { seq: 1, lamport: 10 }
      )

      await context.pluginRuntime.applyReceived([reregister])

      expect(await context.operationLog.getStatus(reregister.id)).toBe(
        'applied'
      )
      expect(await context.plugins.user.core.getUser('alice')).toEqual(before)
    })

    test('変更のあとに、登録より先の登録が届くと、登録時刻は置き換わり、表示名は変更のまま', async () => {
      const [earlier, later, rename] = [
        remoteUserOperation(
          'register',
          { handle: 'alice', displayName: 'earlier' },
          { seq: 1, actor: 'Z' }
        ),
        remoteUserOperation(
          'register',
          { handle: 'alice', displayName: 'later' },
          { seq: 1, lamport: 2 }
        ),
        remoteUserOperation(
          'rename',
          { handle: 'alice', displayName: 'renamed' },
          { seq: 2, lamport: 3 }
        ),
      ]
      const context = await setup()

      await context.pluginRuntime.applyReceived([later, rename])
      await context.pluginRuntime.applyReceived([earlier])

      expect(await context.plugins.user.core.getUser('alice')).toEqual({
        handle: 'alice',
        displayName: 'renamed',
        registeredAt: uuidv7Timestamp(earlier.id),
      })
    })

    test('同じ rename を 2 度 consume しても (再試行しても)、行は変わらない', async () => {
      const context = await setup({ user: 'alice' })
      await context.exposed.user.operator.register('alice', 'Alice')
      await context.exposed.user.operator.rename('alice', 'Alice A.')
      const rename = (await context.fetchOperations()).at(-1)!
      expect(rename.type).toBe('rename')
      const before = await context.fetchUserRows()

      await context.sqlStore.sql`
        UPDATE operations SET status = 'broken' WHERE id = ${rename.id}
      `.execute()
      await context.pluginRuntime.retryUnapplied()

      expect(await context.operationLog.getStatus(rename.id)).toBe('applied')
      expect(await context.fetchUserRows()).toStrictEqual(before)
    })
  })

  describe('登録より先に届いた変更', () => {
    test('登録より先に受信した変更は waiting になり、登録の適用のあとで applied になる', async () => {
      const register = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'Alice' },
        { seq: 1 }
      )
      const rename = remoteUserOperation(
        'rename',
        { handle: 'alice', displayName: 'Alice A.' },
        { seq: 2 }
      )
      const context = await setup()

      await context.pluginRuntime.applyReceived([rename])
      expect(await context.operationLog.getStatus(rename.id)).toBe('waiting')
      expect(await context.plugins.user.core.getUser('alice')).toBeNull()

      await context.pluginRuntime.applyReceived([register])

      expect(await context.operationLog.getStatus(rename.id)).toBe('applied')
      expect(
        (await context.plugins.user.core.getUser('alice'))?.displayName
      ).toBe('Alice A.')
    })

    test('一覧に無い handle の変更の判定は偽になり、手元の変更は記録せずに reject する', async () => {
      const context = await setup({ user: 'alice' })

      expect(await context.exposed.user.can.rename('alice', 'Alice')).toBe(
        false
      )
      await expect(
        context.exposed.user.operator.rename('alice', 'Alice')
      ).rejects.toThrow(WaitingError)
      expect(await context.fetchOperations()).toEqual([])
    })
  })

  describe('本人だけの許可', () => {
    test('他のユーザが出した登録を受信すると ignored になり、一覧にできない', async () => {
      const register = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'Alice' },
        { seq: 1, user: 'bob' }
      )
      const context = await setup()

      await context.pluginRuntime.applyReceived([register])

      expect(await context.operationLog.getStatus(register.id)).toBe('ignored')
      expect(await context.plugins.user.core.getUsers()).toEqual([])
    })

    test('他のユーザが出した変更を受信すると ignored になり、表示名は変わらない', async () => {
      const register = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'Alice' },
        { seq: 1 }
      )
      const rename = remoteUserOperation(
        'rename',
        { handle: 'alice', displayName: 'Bob' },
        { seq: 2, user: 'bob' }
      )
      const context = await setup()

      await context.pluginRuntime.applyReceived([register, rename])

      expect(await context.operationLog.getStatus(rename.id)).toBe('ignored')
      expect(
        (await context.plugins.user.core.getUser('alice'))?.displayName
      ).toBe('Alice')
    })

    test('他のユーザが出した変更は、登録より先に受信しても待たずに ignored になる', async () => {
      const rename = remoteUserOperation(
        'rename',
        { handle: 'alice', displayName: 'Bob' },
        { seq: 1, user: 'bob' }
      )
      const context = await setup()

      await context.pluginRuntime.applyReceived([rename])

      expect(await context.operationLog.getStatus(rename.id)).toBe('ignored')
      expect(await context.operationLog.getUnapplied()).toEqual([])
    })

    test('規則に合わない handle の登録を受信すると、user が handle と等しくても ignored になる', async () => {
      const register = remoteUserOperation(
        'register',
        { handle: 'Alice', displayName: 'Alice' },
        { seq: 1 }
      )
      expect(register.user).toBe('Alice')
      const context = await setup()

      await context.pluginRuntime.applyReceived([register])

      expect(await context.operationLog.getStatus(register.id)).toBe('ignored')
      expect(await context.plugins.user.core.getUsers()).toEqual([])
    })

    test('user が null の登録を受信すると ignored になる', async () => {
      const register = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'Alice' },
        { seq: 1, user: null }
      )
      const context = await setup()

      await context.pluginRuntime.applyReceived([register])

      expect(await context.operationLog.getStatus(register.id)).toBe('ignored')
    })

    test('手元で他のユーザを登録すると拒否で reject し、ログにも一覧にも残らない', async () => {
      const context = await setup({ user: 'bob' })

      await expect(
        context.exposed.user.operator.register('alice', 'Alice')
      ).rejects.toThrow(NotAllowedError)

      expect(await context.fetchOperations()).toEqual([])
      expect(await context.plugins.user.core.getUsers()).toEqual([])
    })

    test('ログインしていなければ登録の判定は偽、本人なら真になる', async () => {
      const context = await setup()

      expect(await context.exposed.user.can.register('alice', 'Alice')).toBe(
        false
      )
      context.currentUser.set('alice')
      expect(await context.exposed.user.can.register('alice', 'Alice')).toBe(
        true
      )
    })
  })

  describe('ユーザの読み取り', () => {
    test('getUser は一覧にある handle のユーザを返し、無い handle なら undefined を返す', async () => {
      const context = await setup({ user: 'alice' })
      await context.exposed.user.operator.register('alice', 'Alice')

      expect(
        assertIsNotAny(
          await context.plugins.user.core.getUser('alice')
        ).is<UserView | null>()
      ).toMatchObject({ handle: 'alice', displayName: 'Alice' })
      expect(await context.plugins.user.core.getUser('bob')).toBeNull()
    })

    test('getUsers は handle の順に返す', async () => {
      const context = await setup()
      for (const handle of ['carol', 'alice', 'bob']) {
        context.currentUser.set(handle)
        await context.exposed.user.operator.register(handle, handle)
      }

      expect(
        assertIsNotAny(await context.plugins.user.core.getUsers())
          .is<UserView[]>()
          .map(({ handle }) => handle)
      ).toEqual(['alice', 'bob', 'carol'])
    })
  })

  describe('ログイン', () => {
    /** ログイン中のユーザの変化を記録する */
    function recordChanges({ currentUser }: Terminal) {
      const changes: { user: string | null; previous: string | null }[] = []
      currentUser.addEventListener('changed', ({ detail }) => {
        changes.push(detail)
      })
      return changes
    }

    /** ログインに渡すもの。`register` は、ログインする handle を user にして記録する (本体の組み立てと同じ) */
    function loginContext(context: Terminal) {
      return {
        currentUser: context.currentUser,
        getUser: context.exposed.user.core.getUser,
        registerAs: (handle: string, displayName: string) =>
          context.pluginRuntime
            .operateAs({ user: context.plugins.user }, handle)
            .user.register(handle, displayName),
      }
    }

    test('user を指定して operator を呼ぶ口は、公開面に無い', async () => {
      const context = await setup()

      expect(
        // @ts-expect-error -- 公開面に operateAs は無い
        context.exposed.user.operateAs
      ).toBeUndefined()
    })

    test('一覧に無いユーザでログインすると、ログイン中のユーザになり、本人の register が 1 つ記録される', async () => {
      const context = await setup()

      const result = await login(loginContext(context), 'alice', 'Alice')

      expect(
        assertIsNotAny(result).is<{ registered: boolean }>()
      ).toStrictEqual({ registered: true })
      expect(context.currentUser.get()).toBe('alice')
      expect(
        (await context.fetchOperations()).map(
          ({ plugin, type, user, body }) => ({
            plugin,
            type,
            user,
            body,
          })
        )
      ).toEqual([
        {
          plugin: 'user',
          type: 'register',
          user: 'alice',
          body: { handle: 'alice', displayName: 'Alice' },
        },
      ])
      expect(
        (await context.plugins.user.core.getUser('alice'))?.displayName
      ).toBe('Alice')
    })

    test('一覧にあるユーザでログインすると、operation は記録されず、表示名は変わらない', async () => {
      const context = await setup()
      const register = remoteUserOperation(
        'register',
        { handle: 'alice', displayName: 'Alice' },
        { seq: 1 }
      )
      await context.pluginRuntime.applyReceived([register])

      const result = await login(loginContext(context), 'alice', 'other')

      expect(result).toStrictEqual({ registered: false })
      expect(context.currentUser.get()).toBe('alice')
      expect(await context.fetchOperations()).toEqual([register])
      expect(
        (await context.plugins.user.core.getUser('alice'))?.displayName
      ).toBe('Alice')
    })

    test('規則に合わない handle でログインすると、何も変えずに reject する', async () => {
      const context = await setup({ user: 'bob' })
      const changes = recordChanges(context)

      await expect(
        login(loginContext(context), 'Alice', 'Alice')
      ).rejects.toThrowError('invalid handle: "Alice"')

      expect(context.currentUser.get()).toBe('bob')
      expect(changes).toEqual([])
      expect(await context.fetchOperations()).toEqual([])
    })

    test('登録に失敗すると reject し、ログイン中のユーザは変わらず、変化の event も出ない', async () => {
      const context = await setup({ user: 'bob' })
      const changes = recordChanges(context)
      const failure = new Error('failed to register')

      await expect(
        login(
          {
            ...loginContext(context),
            registerAs: () => Promise.reject(failure),
          },
          'alice',
          'Alice'
        )
      ).rejects.toBe(failure)

      expect(context.currentUser.get()).toBe('bob')
      expect(changes).toEqual([])
      expect(await context.fetchOperations()).toEqual([])
    })

    test('登録の途中に呼んだ operator の operation は、ログイン前のユーザで記録する', async () => {
      const context = await setup({ user: 'bob' })
      const gate = Promise.withResolvers<void>()
      // 記録の列を塞ぐ
      const blocked = context.operationLog.exclusive(() => gate.promise)

      const loggingIn = login(loginContext(context), 'alice', 'Alice')
      const tagged = context.exposed.tag.operator.saveTag('todo', 'red')
      gate.resolve()
      await Promise.all([blocked, loggingIn, tagged])

      expect(context.currentUser.get()).toBe('alice')
      expect(
        (await context.fetchOperations()).map(({ plugin, type, user }) => ({
          plugin,
          type,
          user,
        }))
      ).toEqual(
        expect.arrayContaining([
          { plugin: 'user', type: 'register', user: 'alice' },
          { plugin: 'tag', type: 'saveTag', user: 'bob' },
        ])
      )
    })
  })
})
