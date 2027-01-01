import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { coreFormatVersion } from '@nomie/client-core/core-format.ts'
import {
  NotAllowedError,
  NotJsonError,
  ResultUnknownError,
  TerminalClosedError,
  WorkspaceClosedError,
} from '@nomie/client-core/errors.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type {
  ConnectedTerminal,
  SearchResult,
  SearchTree,
} from '@nomie/client-core/terminal-channel/connect.ts'
import {
  createWorkspace,
  type C2cHandlers,
  startRelayServer,
  type RelayServer,
} from '../helper/c2c.ts'
import {
  firstCreatedFolder,
  listHandles,
  setupTerminal,
  unreachableSettings,
} from '../helper/terminal.ts'

/**
 * core の呼び出しを数え、型の検査を迂回して JSON の値でない値を返す core を持つテスト用のプラグイン
 */
const probePluginDef = definePlugin()
  .name('probe')
  .schema(() => ({ noop: { version: 1, body: {} } }))
  .consumer(() => ({ async noop() {} }))
  .operation(() => ({ noop: () => [{}] }))
  .core(() => {
    let calls = 0
    return {
      /** 呼ばれた回数を数えて返す */
      record: (_value: string) => ++calls,
      calls: () => calls,
      // 型の検査を迂回して、Date を返す
      date: (): string => new Date() as never,
      // 型の検査を迂回して、undefined を返す
      nothing: (): null => undefined as never,
      fail: (): null => {
        throw new Error('boom')
      },
      failWithString: (): null => {
        // Error でない値を投げる
        throw 'boom' as unknown
      },
      failWithResultUnknown: (): null => {
        throw new ResultUnknownError({ cause: new Error('ended') })
      },
      failWithTerminalClosed: (): null => {
        throw new TerminalClosedError()
      },
    }
  })
  .define()

const openable = [...Object.values(builtinPluginDefs), probePluginDef]

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes) {
    await dispose()
  }
  disposes = []
})

async function setup() {
  const setup = await setupTerminal({ plugins: openable })
  disposes.push(setup.dispose)
  return setup
}

describe('境を越える値', () => {
  test('省略できるプロパティの値の undefined は、プロパティが無いときと同じ結果になる', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      message: messagePluginDef,
    })
    await plugins.message.operator.post('a', [], null)
    await plugins.message.operator.post('b', [], null)

    expect(
      await plugins.message.core.getTimeline({ before: undefined, limit: 10 })
    ).toEqual(await plugins.message.core.getTimeline({ limit: 10 }))
  })

  test('JSON の値でない引数は、本体に送らずに NotJsonError で失敗し、message は引数の中の位置を含む', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      probe: probePluginDef,
    })

    const result = plugins.probe.core.record(new Date() as never)

    await expect(result).rejects.toBeInstanceOf(NotJsonError)
    await expect(result).rejects.toThrowError('[0]')
    await expect(result).rejects.toMatchObject({ path: [0] })
    expect(await plugins.probe.core.calls()).toBe(0)
  })

  test('JSON の値でない operator・can・login の引数と接続の設定は、本体に送らずに NotJsonError で失敗し、位置は引数か接続の設定の中を指す', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const settings = unreachableSettings()
    const invalidSettings = {
      ...settings,
      workspace: { ...settings.workspace, pass: new Date() as never },
    }

    for (const result of [
      plugins.tag.operator.saveTag('todo', new Date() as never),
      plugins.tag.can.saveTag('todo', new Date() as never),
      handle.login('alice', new Date() as never),
    ]) {
      await expect(result).rejects.toBeInstanceOf(NotJsonError)
      await expect(result).rejects.toMatchObject({ path: [1] })
    }
    for (const result of [
      terminal.open(invalidSettings, { tag: tagPluginDef }),
      terminal.createWorkspaceOnServer(invalidSettings),
    ]) {
      await expect(result).rejects.toBeInstanceOf(NotJsonError)
      await expect(result).rejects.toMatchObject({
        path: ['workspace', 'pass'],
      })
    }
    expect(await plugins.tag.core.getTagByName('todo')).toBeNull()
    expect(handle.getUser()).toBeNull()
    expect(listHandles(terminal)).toEqual([handle])
  })

  test('JSON の値でない戻り値 (Date と undefined) は NotJsonError で失敗し、ハンドルの他の呼び出しはそのまま使える', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      probe: probePluginDef,
    })

    await expect(plugins.probe.core.date()).rejects.toBeInstanceOf(NotJsonError)
    await expect(plugins.probe.core.nothing()).rejects.toBeInstanceOf(
      NotJsonError
    )
    expect(await plugins.probe.core.record('a')).toBe(1)
  })

  test('operator と logout は値を返さずに成功する', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    expect(await plugins.tag.operator.saveTag('todo', 'red')).toBeUndefined()
    expect(await handle.logout()).toBeUndefined()
  })
})

describe('開いた定義の公開面', () => {
  test('許可されない operator は、client-core の NotAllowedError のインスタンスで reject し、plugin と type を持つ', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      user: userPluginDef,
    })

    const result = plugins.user.operator.register('alice', 'Alice')

    await expect(result).rejects.toBeInstanceOf(NotAllowedError)
    await expect(result).rejects.toMatchObject({
      plugin: 'user',
      type: 'register',
    })
  })
  test('空の定義の組で select すると、開いた項目では空の公開面と watch を返す (外枠が組に依らずハンドルを得るため)', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const selected = handle.select({})

    expect(selected).not.toBeNull()
    expect(selected?.plugins).toEqual({})
    expect(typeof selected?.watch).toBe('function')
  })
})

describe('例外の種類', () => {
  test('表に無いクラスのエラーは、message だけの Error で reject する (Error でない値は文字列にする)', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      probe: probePluginDef,
    })

    const failed = await plugins.probe.core.fail().catch((e: unknown) => e)
    const failedWithString = await plugins.probe.core
      .failWithString()
      .catch((e: unknown) => e)

    for (const error of [failed, failedWithString]) {
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(NotAllowedError)
      expect((error as Error).message).toBe('boom')
    }
  })
})

describe('画面と本体の両方が使うエラー', () => {
  test('ResultUnknownError と TerminalClosedError は、境を越えると同じクラスに作り直される', async () => {
    const { terminal } = await setup()
    const { plugins } = await terminal.open(unreachableSettings(), {
      probe: probePluginDef,
    })

    await expect(
      plugins.probe.core.failWithResultUnknown()
    ).rejects.toBeInstanceOf(ResultUnknownError)
    await expect(
      plugins.probe.core.failWithTerminalClosed()
    ).rejects.toBeInstanceOf(TerminalClosedError)
  })
})

describe('公開面の can', () => {
  test('can は operator と同じ引数で、呼んだ時点のログイン中のユーザに許可されるかを返す', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      user: userPluginDef,
    })

    expect(await plugins.user.can.register('alice', 'Alice')).toBe(false)
    await handle.login('alice', 'Alice')
    expect(await plugins.user.can.rename('alice', 'A')).toBe(true)
  })
})

describe('ハンドルのログイン', () => {
  test('同じ本体の別の通り道から引いたハンドルでも、ログイン中のユーザは 1 つで、変化の event が出る', async () => {
    const { terminal, connectAnother } = await setup()
    const another = await connectAnother()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    // 別の通り道には、開いたことの知らせが非同期に届く
    const other = await vi.waitFor(() => {
      const other = another.get(handle.id)
      expect(other).not.toBeNull()
      return other!
    })
    const users: (string | null)[] = []
    other.addEventListener('userChanged', ({ detail }) => {
      users.push(detail.user)
    })

    await handle.login('alice', 'Alice')

    await vi.waitFor(() => expect(users).toEqual(['alice']))
    expect(other.getUser()).toBe('alice')
  })

  test('待たずに続けて呼んだログインは両方成功し、後のユーザになる', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      user: userPluginDef,
    })

    await Promise.all([
      handle.login('alice', 'Alice'),
      handle.login('bob', 'Bob'),
    ])

    expect(handle.getUser()).toBe('bob')
    const { plugins } = handle.select({ user: userPluginDef })!
    expect(
      (await plugins.user.core.getUsers()).map(({ handle }) => handle)
    ).toEqual(['alice', 'bob'])
  })

  test('ログインの途中に呼んだログアウトは、ログインが終わってから効く', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const users: (string | null)[] = []
    handle.addEventListener('userChanged', ({ detail }) => {
      users.push(detail.user)
    })

    const loggingIn = handle.login('alice', 'Alice')
    await handle.logout()

    // logout は、ログインが終わり、ログアウトが効いてから resolve する
    expect(handle.getUser()).toBeNull()
    expect(users).toEqual(['alice', null])
    await loggingIn
  })
})

describe('通り道の向こうから使う', () => {
  test('後からつないだ通り道の一覧に、先に開いたワークスペースがあり、その識別子でハンドルを引ける', async () => {
    const { terminal, connectAnother } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const another = await connectAnother()

    expect(another.list().map(({ id }) => id)).toEqual([handle.id])
    expect(another.get(handle.id)?.id).toBe(handle.id)
  })

  test('知らせは本体で起きた順に届き、event の時点で写しは更新済み', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const seen: { user: string | null; read: string | null }[] = []
    handle.addEventListener('userChanged', ({ detail }) => {
      seen.push({ user: detail.user, read: handle.getUser() })
    })

    await handle.login('alice', 'Alice')
    await handle.login('bob', 'Bob')

    expect(seen).toEqual([
      { user: 'alice', read: 'alice' },
      { user: 'bob', read: 'bob' },
    ])
  })
})

describe('本体の 1 つの処理の知らせをまとめて届ける', () => {
  test('本体の端末の層を閉じると、項目を除いた event のリスナの中で、画面の側はすでに閉じた状態', async () => {
    const { terminal, host } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const seen: { id: string; type: string; closed: boolean }[] = []
    terminal.addEventListener('changed', ({ detail }) => {
      seen.push({ ...detail, closed: terminal.isClosed() })
    })
    const closed = new Promise<void>((resolve) => {
      terminal.addEventListener('closed', () => resolve())
    })

    await host().close()
    await closed

    expect(seen).toEqual([{ id: handle.id, type: 'removed', closed: true }])
  })

  test('閉じた後につないだ通り道では、画面の側の端末の層を得た時点で閉じた状態で、一覧は空', async () => {
    const { host, connectAnother } = await setup()
    await host().close()

    const another = await connectAnother()

    expect(another.isClosed()).toBe(true)
    expect(another.list()).toEqual([])
  })

  test('本体で開いた同じ同期的な処理の中でつないだ通り道には、加えたの知らせが重ねて届かず、引いたハンドルは後で外すと閉じる', async () => {
    const { terminal, host, connectAnother } = await setup()
    let connecting: Promise<ConnectedTerminal> | undefined
    const { abort } = host().addEventListener('changed', ({ detail }) => {
      if (detail.type === 'added') {
        connecting = connectAnother()
      }
    })
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    abort()
    const another = await connecting!
    const changes: { id: string; type: string }[] = []
    another.addEventListener('changed', ({ detail }) => {
      changes.push(detail)
    })
    const other = another.get(handle.id)!
    expect(other).not.toBeNull()

    await terminal.remove(handle.id)
    await vi.waitFor(() => expect(another.get(handle.id)).toBeNull())

    expect(changes).toEqual([{ id: handle.id, type: 'removed' }])
    expect(other.getConnection()).toEqual({ status: 'closed' })
  })

  test('境の本体の側を終える処理が resolve した時点で、最後の知らせを送り終えている', async () => {
    const { end } = await setup()
    const sent: string[] = []
    const original = MessagePort.prototype.postMessage
    const postMessage = vi
      .spyOn(MessagePort.prototype, 'postMessage')
      .mockImplementation(function (this: MessagePort, message, ...rest) {
        sent.push(String(message))
        return original.call(this, message, ...(rest as []))
      })
    try {
      await end()

      expect(sent.some((text) => text.includes('"terminalEnded"'))).toBe(true)
    } finally {
      postMessage.mockRestore()
    }
  })
})

describe('ally の値を載せる知らせ', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48705)
  })
  afterAll(() => server.close())

  /**
   * 受信ハンドラを与えた probe を参加させ、ほかの端末から見たその probe の allyId と合わせて返す。
   * `probe.soleAllyId()` は probe から見た相手の allyId で、知らせの allyId とは向きが逆なので、
   * 後から参加させた別の probe (observer) が見た allyId を使う
   */
  async function joinIdentifiedProbe(
    workspace: ReturnType<typeof createWorkspace>,
    handlers: C2cHandlers
  ) {
    const probe = await workspace.joinProbe(handlers)
    const observer = await workspace.joinProbe({})
    await vi.waitFor(() => expect(observer.allyIds.size).toBe(1))
    return {
      allyId: observer.soleAllyId(),
      disconnect() {
        probe.disconnect()
        observer.disconnect()
      },
    }
  }

  test('incompatibleAlly の version が JSON の値でなければ、null で届き、本体は例外を投げない', async () => {
    const workspace = createWorkspace(server)
    const probe = await joinIdentifiedProbe(workspace, {
      // 版がバイト列の端末を模す (型の検査を迂回する)
      getPluginNames: () =>
        ({ version: new Uint8Array([1, 2]), plugins: [] }) as never,
    })
    const consoleError = vi.spyOn(console, 'error')
    try {
      const { terminal } = await setup()
      const { handle } = await terminal.open(workspace.settings, {
        tag: tagPluginDef,
      })
      const incompatible: unknown[] = []
      handle.addEventListener('incompatibleAlly', ({ detail }) => {
        incompatible.push(detail)
      })

      await vi.waitFor(
        () =>
          expect(incompatible).toEqual([
            { allyId: probe.allyId, version: null },
          ]),
        { timeout: 5000 }
      )
      expect(consoleError).not.toHaveBeenCalled()
    } finally {
      consoleError.mockRestore()
      probe.disconnect()
    }
  })

  test('incompatibleAlly の version が JSON の値なら、そのまま届く', async () => {
    const workspace = createWorkspace(server)
    const probe = await joinIdentifiedProbe(workspace, {
      // 版 2 の端末を模す (型の検査を迂回する)
      getPluginNames: () => ({ version: 2, plugins: [] }) as never,
    })
    try {
      const { terminal } = await setup()
      const { handle } = await terminal.open(workspace.settings, {
        tag: tagPluginDef,
      })
      const incompatible: unknown[] = []
      handle.addEventListener('incompatibleAlly', ({ detail }) => {
        incompatible.push(detail)
      })

      await vi.waitFor(
        () =>
          expect(incompatible).toEqual([{ allyId: probe.allyId, version: 2 }]),
        { timeout: 5000 }
      )
    } finally {
      probe.disconnect()
    }
  })

  test('ally とのやりとりの失敗は、syncFailed の event で、ally・やりとりの名前・失敗の名前と message を知らせる', async () => {
    const workspace = createWorkspace(server)
    const probe = await joinIdentifiedProbe(workspace, {
      // 形の合わない応答 (型の検査を迂回する)
      getPluginNames: () =>
        ({ version: coreFormatVersion, plugins: 'tag' }) as never,
    })
    try {
      const { terminal } = await setup()
      const { handle } = await terminal.open(workspace.settings, {
        tag: tagPluginDef,
      })
      const failures: unknown[] = []
      handle.addEventListener('syncFailed', ({ detail }) => {
        failures.push(detail)
      })

      // ally を検知すると、プラグインの一覧と取り寄せの要求を別々に送るので、ほかのやりとりの失敗も届く
      // (probe は取り寄せの受信ハンドラを持たず、observer は受信ハンドラを持たない)
      await vi.waitFor(
        () =>
          expect(failures).toContainEqual({
            allyId: probe.allyId,
            method: 'getPluginNames',
            error: {
              name: 'Error',
              message: expect.stringContaining('getPluginNames'),
            },
          }),
        { timeout: 5000 }
      )
    } finally {
      probe.disconnect()
    }
  })
})

describe('ハンドルの検索', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48711)
  })
  afterAll(() => server.close())

  const hasTag: SearchTree = {
    kind: 'plugin',
    name: 'tag',
    query: 'hasTag',
    args: ['a'],
  }
  const defs = { message: messagePluginDef, tag: tagPluginDef }
  const tagA = [{ name: 'a', displayName: 'a' }]

  test('通り道の向こうから検索すると、一致した record が返り、読み込んでいないプラグインの葉は unresolved に入る', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), defs)
    await plugins.message.operator.post('tagged', tagA, null)
    await plugins.message.operator.post('plain', [], null)
    const [message] = await plugins.message.core.getTimeline({ limit: 10 })
    const missing = { kind: 'plugin', name: 'none', query: 'x' } as const

    const result = await handle.search(
      { connection: 'or', children: [hasTag, { ...missing, args: [] }] },
      { limit: 10 }
    )

    expect(result).toEqual({
      records: [
        {
          source: 'message',
          id: message!.id,
          type: 'messages',
          createdAt: message!.createdAt,
        },
      ],
      unresolved: [missing],
    } satisfies SearchResult)
  })

  test('失敗する検索は reject し、ハンドルの他の呼び出しはそのまま使える。JSON の値でない引数は本体に送らずに失敗する', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), defs)
    const createdAt = (value: string): SearchTree => ({
      kind: 'index',
      name: 'searchable',
      query: 'createdAt',
      args: [value],
    })

    await expect(
      handle.search(createdAt('not a date'), { limit: 10 })
    ).rejects.toThrowError('index searchable query createdAt')
    const notJson = handle.search(createdAt(new Date() as never), { limit: 10 })
    await expect(notJson).rejects.toBeInstanceOf(NotJsonError)
    // 位置は、検索の引数 (木、区切り) の中を指す
    await expect(notJson).rejects.toMatchObject({ path: [0, 'args', 0] })
    expect(await handle.search(hasTag, { limit: 10 })).toEqual({
      records: [],
      unresolved: [],
    })
  })

  test('watch の中の検索は、葉に出てこないプラグインの変化でも読み直す', async () => {
    const { terminal } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), defs)
    // 追跡用の面には何も入れない (依存は検索だけで決まる)
    const counts: number[] = []
    const stop = handle
      .select({})!
      .watch(
        async (_p, { search }) =>
          (await search({ connection: 'and', children: [] }, { limit: 10 }))
            .records.length,
        {
          next: (count) => counts.push(count),
          error: (error) => {
            throw error
          },
        }
      )
    await vi.waitFor(() => expect(counts).toEqual([0]))
    await plugins.message.operator.post('hello', [], null)
    await vi.waitFor(() => expect(counts.at(-1)).toBe(1))
    stop()
  })

  test('別の端末の投稿を受信すると、検索を読む watch がその message を含む結果を渡す', async () => {
    const workspace = createWorkspace(server)
    const other = await workspace.createClient(builtinPluginDefs)
    disposes.push(async () => other.disconnect())
    await other.connect()
    const { terminal } = await setup()
    const { handle } = await terminal.open(workspace.settings, defs)
    await vi.waitFor(() =>
      expect(handle.getConnection().status).toBe('connected')
    )
    const results: string[][] = []
    const stop = handle
      .select(defs)!
      .watch(
        async (_p, { search }) =>
          (await search(hasTag, { limit: 10 })).records.map(({ id }) => id),
        {
          next: (ids) => results.push(ids),
          error: (error) => {
            throw error
          },
        }
      )
    await vi.waitFor(() => expect(results).toEqual([[]]))

    await other.exposed.message.operator.post('tagged', tagA, null)
    const [message] = await other.exposed.message.core.getTimeline({ limit: 1 })

    await vi.waitFor(() => expect(results.at(-1)).toEqual([message!.id]), {
      timeout: 10000,
    })
    stop()
  })

  test('打ち切りの信号を中止すると、本体の検索が打ち切られて reject する。中止済みの信号では本体に送らずに失敗する', async () => {
    const { terminal, storage } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), defs)
    await plugins.message.operator.post('ab', [], null)
    const actorId = firstCreatedFolder(storage)
    // 2 文字の語は区切って集める遅い検索になる (本体の検索は区切りの前で打ち切りを見る)
    const shortWord: SearchTree = {
      kind: 'index',
      name: 'text',
      query: 'contains',
      args: ['ab'],
    }

    const stopped = storage.gate.stop({
      statementsOf: { workspaceOf: actorId },
    })
    const abort = new AbortController()
    const searching = handle.search(shortWord, { limit: 10 }, abort.signal)
    await stopped.reached
    abort.abort()
    // 打ち切りの要求が本体に届いてから放す
    await new Promise((resolve) => setTimeout(resolve, 50))
    stopped.release()
    await expect(searching).rejects.toThrowError('the search was cancelled')

    const aborted = new AbortController()
    aborted.abort(new Error('aborted before'))
    await expect(
      handle.search(shortWord, { limit: 10 }, aborted.signal)
    ).rejects.toThrowError('aborted before')
    // 打ち切りの後も、ハンドルの検索は使える
    expect(
      (await handle.search(shortWord, { limit: 10 })).records
    ).toHaveLength(1)
  })

  test('一覧から外したワークスペースのハンドルの検索は、WorkspaceClosedError で失敗する', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), defs)
    await terminal.remove(handle.id)
    await expect(handle.search(hasTag, { limit: 1 })).rejects.toBeInstanceOf(
      WorkspaceClosedError
    )
  })
})

describe('spec: 通り道が閉じたことの知らせ', () => {
  const defs = { message: messagePluginDef, tag: tagPluginDef }

  test('1 つの通り道を閉じると、残りの通り道に「加えた」が届き、閉じた通り道には何も送られない', async () => {
    const { connectClosable } = await setup()
    const a = connectClosable()
    const b = connectClosable()
    await a.connected
    const other = await b.connected
    a.disconnect()

    const { handle } = await other.open(unreachableSettings(), defs)

    expect(other.get(handle.id)).not.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(a.receivedAfterClose()).toBe(0)
  })

  test('閉じた通り道の検索は取り消され、ほかの通り道から始めた検索は続く', async () => {
    const { connectClosable, storage } = await setup()
    const a = connectClosable()
    const b = connectClosable()
    const viaA = await a.connected
    const viaB = await b.connected
    const { handle, plugins } = await viaA.open(unreachableSettings(), defs)
    await plugins.message.operator.post('ab', [], null)
    const actorId = firstCreatedFolder(storage)
    const shortWord: SearchTree = {
      kind: 'index',
      name: 'text',
      query: 'contains',
      args: ['ab'],
    }
    const handleB = await vi.waitFor(() => {
      const h = viaB.get(handle.id)
      expect(h).not.toBeNull()
      return h!
    })

    const stopped = storage.gate.stop({
      statementsOf: { workspaceOf: actorId },
    })
    void handle.search(shortWord, { limit: 10 })
    await stopped.reached
    const searchingB = handleB.search(shortWord, { limit: 10 })
    a.disconnect()
    stopped.release()

    expect((await searchingB).records).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(a.receivedAfterClose()).toBe(0)
  })
})
