import { cp } from 'node:fs/promises'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import {
  AlreadyOpenError,
  FormatMismatchError,
  LocalWorkspaceError,
  TerminalClosedError,
  TerminalSetupFailedError,
} from '@nomie/client-core/errors.ts'
import { internalOwners } from '@nomie/client-core/internal-tables.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { startRelayServer, type RelayServer } from '../helper/c2c.ts'
import { rewriteFormatRecord } from '../helper/db-format.ts'
import {
  clashPluginDef,
  itemPluginDef,
  itemV2PluginDef,
  labelPluginDef,
} from '../helper/plugin.ts'
import {
  createMemoryStorage,
  firstCreatedFolder,
  listHandles,
  serveSetup,
  setupFileTerminal,
  setupTerminal,
  unreachableSettings,
} from '../helper/terminal.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup(options: Parameters<typeof setupTerminal>[0] = {}) {
  const setup = await setupTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** ファイルの保存先で用意する (テストの後に、本体を閉じてからディレクトリを消す) */
async function setupWithFile(
  options: Parameters<typeof setupFileTerminal>[0] = {}
) {
  const setup = await setupFileTerminal(options)
  disposes.push(setup.dispose)
  return setup
}

/** 本体の端末の層を閉じ、フォルダのワークスペース DB を保存先から消してから、同じ保存先で用意し直す */
async function restartWithoutDb(
  { host, storage, restart }: Awaited<ReturnType<typeof setupFileTerminal>>,
  folder: string
) {
  await host().close()
  await storage.deleteWorkspaceDb(folder)
  return await restart()
}

/** フォルダのディレクトリを、別のフォルダの ID に写す (フォルダの複製) */
async function copyFolder(
  storage: Awaited<ReturnType<typeof setupFileTerminal>>['storage'],
  from: string,
  to: string
) {
  await cp(storage.folderPath(from), storage.folderPath(to), {
    recursive: true,
  })
}

/**
 * 通り道で 1 回往復する。応答が届いた時点で、それより前にこの通り道から送った要求を本体が受け付け、
 * それより前の本体の知らせがこの通り道に届いている (通り道は送った順に届ける)
 */
async function roundTrip(terminal: ConnectedTerminal) {
  // 一覧に無い識別子の remove は何もしない
  await terminal.remove(crypto.randomUUID())
}

/** 本体の端末の層の用意を始めて境につなぐ (テストの後に、用意できていれば本体を閉じ、通り道を閉じる) */
function serve(options: Parameters<typeof serveSetup>[0] = {}) {
  const served = serveSetup(options)
  disposes.push(served.dispose)
  return served
}

/** 画面の側の端末の層が閉じた状態になるまで待つ (閉じた状態なら、すぐに resolve する) */
async function whenClosed(terminal: ConnectedTerminal) {
  if (terminal.isClosed()) {
    return
  }
  await new Promise<void>((resolve) => {
    terminal.addEventListener('closed', () => resolve())
  })
}

/** 端末固有の DB の登録の表の形式の記録の持ち主 */
const registrationsOwner = internalOwners.local[1]!.owner

/** core の中で外から与えた Promise を待つ (ログの列を塞ぐ) テスト用のプラグイン */
function createBlockingPluginDef() {
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  const pluginDef = definePlugin()
    .name('blocking')
    .schema(() => ({ noop: { version: 1, body: {} } }))
    .consumer(() => ({ async noop() {} }))
    .operation(() => ({ noop: () => [{}] }))
    .core(() => ({
      async block() {
        reached.resolve()
        await gate.promise
        return null
      },
    }))
    .define()
  return {
    pluginDef,
    reached: reached.promise,
    release: () => gate.resolve(),
  }
}

describe('端末の層の用意', () => {
  test('用意した直後の一覧は空', async () => {
    const { terminal } = await setup()

    expect(terminal.list()).toEqual([])
  })

  test('開けるプラグインの一覧に、同じ名前の別の定義があると、用意に失敗する', async () => {
    await expect(
      setupTerminal({ plugins: [itemPluginDef, itemV2PluginDef] })
    ).rejects.toThrowError("another plugin named 'item'")
  })

  test('開けるプラグインの一覧に、同じ名前の別の索引の提供者を宣言するプラグインがあると、用意に失敗する', async () => {
    // 名前が同じ shared で、テーブルの列が違う 2 つの提供者
    const sharedIndexDef = defineIndex()
      .name('shared')
      .table({
        records: createIndexTableDef('sharedRecords', ({ string }) => ({
          id: { type: string(), notNull: true },
        })),
      })
      .writer(() => ({}))
      .define()
    const anotherSharedIndexDef = defineIndex()
      .name('shared')
      .table({
        records: createIndexTableDef('sharedRecords', ({ string }) => ({
          id: { type: string(), notNull: true },
          text: { type: string() },
        })),
      })
      .writer(() => ({}))
      .define()
    /** 提供者を宣言するプラグイン */
    function declaringPluginDef(
      name: string,
      indexDef: typeof sharedIndexDef | typeof anotherSharedIndexDef
    ) {
      return definePlugin()
        .name(name)
        .indexes({ shared: indexDef })
        .schema(() => ({ a: { version: 1, body: {} } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .define()
    }

    await expect(
      setupTerminal({
        plugins: [
          declaringPluginDef('x', sharedIndexDef),
          declaringPluginDef('y', anotherSharedIndexDef),
        ],
      })
    ).rejects.toThrowError(
      "another plugin or index named 'shared' is already loaded"
    )
  })
})

describe('開けるプラグインの一覧', () => {
  test('渡した定義の依存先と user プラグインも、開けるプラグインに含める', async () => {
    const { terminal } = await setup({ plugins: [labelPluginDef] })

    await expect(
      terminal.open(unreachableSettings(), {
        tag: tagPluginDef,
        user: userPluginDef,
      })
    ).resolves.toMatchObject({ handle: expect.anything() })
  })
})

describe('ワークスペースを開いて一覧に加える', () => {
  test('2 つのワークスペースを順に開くと、一覧は開いた順で、識別子は異なり、識別子から引ける', async () => {
    const { terminal } = await setup()

    const first = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const second = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    expect(listHandles(terminal)).toEqual([first.handle, second.handle])
    expect(first.handle.id).not.toBe(second.handle.id)
    expect(terminal.get(first.handle.id)).toBe(first.handle)
    expect(terminal.get(second.handle.id)).toBe(second.handle)
  })

  test('開けるプラグインの一覧と形式の違う定義は、FormatMismatchError で reject し、一覧は変わらない', async () => {
    const { terminal } = await setup({ plugins: [itemPluginDef] })

    const result = terminal.open(unreachableSettings(), {
      item: itemV2PluginDef,
    })

    await expect(result).rejects.toBeInstanceOf(FormatMismatchError)
    await expect(result).rejects.toMatchObject({ plugin: 'item' })
    expect(terminal.list()).toEqual([])
  })

  test('開けるプラグインの一覧に無い定義は reject し、一覧は変わらない', async () => {
    const { terminal } = await setup({ plugins: [tagPluginDef] })

    await expect(
      terminal.open(unreachableSettings(), { message: messagePluginDef })
    ).rejects.toThrowError("plugin 'message'")
    expect(terminal.list()).toEqual([])
  })

  test('開けるプラグインが宣言する索引の提供者の名前は、開くプラグインとして指定すると開かずに reject し、形式も返さない', async () => {
    const { host } = await setup({ plugins: [messagePluginDef] })

    await expect(
      host().open(unreachableSettings(), ['searchable'])
    ).rejects.toThrowError(
      "plugin 'searchable' is not in the plugins that can be opened"
    )
    expect(host().formatOf('searchable')).toBeUndefined()
    expect(host().list()).toEqual([])
  })

  test('開いていない識別子で引くと、無いことを返す', async () => {
    const { terminal, host } = await setup()

    expect(terminal.get(crypto.randomUUID())).toBeNull()
    expect(host().get(crypto.randomUUID())).toBeUndefined()
  })

  test('開くのに失敗したワークスペースは登録されず、用意し直しても一覧は空で、保存先にワークスペース DB が残らない', async () => {
    const setup = await setupWithFile({
      plugins: [tagPluginDef, clashPluginDef],
    })

    await expect(
      setup.terminal.open(unreachableSettings(), {
        tag: tagPluginDef,
        clash: clashPluginDef,
      })
    ).rejects.toThrow('is already owned by')
    // DB を作ってから、読み込みで失敗した
    const folder = firstCreatedFolder(setup.storage)
    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(await setup.storage.exists(folder)).toBe(false)
  })
})

describe('作る順', () => {
  test('ワークスペース DB を作る前に、端末固有の DB に作る途中の印の登録の行が書かれている', async () => {
    const setup = await setupWithFile()
    const stopped = setup.storage.gate.stop({ call: 'createWorkspaceDb' })
    const opening = setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await stopped.reached
    const [folder] = await setup.storage.listFolders()

    const store = await setup.storage.openDbFile({ localOf: folder! })
    try {
      expect(
        await store.sql`SELECT state FROM registration`.fetch()
      ).toStrictEqual([{ state: 'creating' }])
    } finally {
      await store.close()
    }
    stopped.release()
    await opening
  })

  test('開くのに失敗し、フォルダも消せないと、console.error に出し、open は開く失敗で reject する', async () => {
    const setup = await setupWithFile({
      plugins: [tagPluginDef, clashPluginDef],
    })
    setup.storage.failsToDelete = (call) => call === 'deleteWorkspaceDb'
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    disposes.push(() => consoleError.mockRestore())

    await expect(
      setup.terminal.open(unreachableSettings(), {
        tag: tagPluginDef,
        clash: clashPluginDef,
      })
    ).rejects.toThrow('is already owned by')
    expect(consoleError).toHaveBeenCalledWith(
      'failed to delete the folder of the workspace that failed to open',
      expect.objectContaining({
        message: expect.stringContaining('failed to delete the workspace DB'),
      })
    )
  })
})

describe('登録の行を書くのに失敗したとき', () => {
  test('作る途中の印の登録の行を書くのに失敗すると、ワークスペース DB を作らずに reject し、フォルダを消し、一覧は変わらない', async () => {
    const setup = await setupWithFile()
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && /^INSERT INTO "?registration/.test(sql.trimStart())

    await expect(
      setup.host().open(unreachableSettings(), [tagPluginDef.name])
    ).rejects.toThrowError('the statement failed')

    expect(setup.storage.createdFolders()).toEqual([])
    expect(await setup.storage.listFolders()).toEqual([])
    expect(setup.host().list()).toEqual([])
  })

  test('登録の行を使える状態にするのに失敗すると reject し、開いたハンドルを閉じ、作ったフォルダを消し、一覧は変わらない', async () => {
    const setup = await setupWithFile()
    // 登録の行の状態を書く文を失敗させる
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && sql.trimStart().startsWith('UPDATE')

    await expect(
      setup.host().open(unreachableSettings(), [tagPluginDef.name])
    ).rejects.toThrowError('the statement failed')

    const folder = firstCreatedFolder(setup.storage)
    expect(setup.storage.openCount(folder)).toBe(0)
    expect(setup.storage.localOpenCount(folder)).toBe(0)
    expect(await setup.storage.folderExists(folder)).toBe(false)
    expect(setup.host().list()).toEqual([])
  })
})

describe('同じワークスペースを 2 つ開かない', () => {
  test('正規化すると同じ名前は、同じワークスペースとして AlreadyOpenError で reject する', async () => {
    const { terminal } = await setup()
    await terminal.open(unreachableSettings('ｗｓ'), { tag: tagPluginDef })

    await expect(
      terminal.open(unreachableSettings('ws'), { tag: tagPluginDef })
    ).rejects.toBeInstanceOf(AlreadyOpenError)
    expect(terminal.list()).toHaveLength(1)
  })

  test('開いているワークスペースを開くと AlreadyOpenError で reject する', async () => {
    const { terminal } = await setup()
    const settings = unreachableSettings()
    await terminal.open(settings, { tag: tagPluginDef })

    await expect(
      terminal.open(settings, { tag: tagPluginDef })
    ).rejects.toBeInstanceOf(AlreadyOpenError)
    expect(terminal.list()).toHaveLength(1)
  })

  test('ワークスペース DB が無くて開けなかった項目と同じワークスペースを開くと AlreadyOpenError で reject し、一覧はその項目だけ', async () => {
    const setup = await setupWithFile()
    const settings = unreachableSettings()
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    const restarted = await restartWithoutDb(
      setup,
      firstCreatedFolder(setup.storage)
    )

    await expect(
      restarted.open(settings, { tag: tagPluginDef })
    ).rejects.toBeInstanceOf(AlreadyOpenError)
    expect(restarted.list()).toEqual([
      {
        id: handle.id,
        serverUrl: settings.server.url,
        workspaceName: settings.workspace.name,
        local: false,
        status: 'failed',
        reason: { kind: 'missing' },
      },
    ])
  })

  test('開いている途中に別の通り道から開くと AlreadyOpenError で reject し、先の open は resolve する', async () => {
    const { terminal, connectAnother, storage } = await setup({
      plugins: Object.values(builtinPluginDefs),
    })
    const another = await connectAnother()
    const settings = unreachableSettings()
    // ワークスペース DB を作る前で止める
    const stopped = storage.gate.stop({ call: 'createWorkspaceDb' })

    const first = terminal.open(settings, { tag: tagPluginDef })
    await stopped.reached
    const second = another.open(settings, { tag: tagPluginDef })

    await expect(second).rejects.toBeInstanceOf(AlreadyOpenError)
    stopped.release()
    const { handle } = await first
    expect(listHandles(terminal)).toEqual([handle])
  })

  test('閉じている途中に 2 つの通り道から開くと、先の open は閉じ終わった後に resolve し、後の open は AlreadyOpenError で reject する', async () => {
    const blocking = createBlockingPluginDef()
    const { terminal, connectAnother } = await setup({
      plugins: [tagPluginDef, blocking.pluginDef],
    })
    const another = await connectAnother()
    const settings = unreachableSettings()
    const { handle, plugins } = await terminal.open(settings, {
      blocking: blocking.pluginDef,
    })
    // ログの列を塞ぎ、閉じている途中のままにする
    const blocked = plugins.blocking.core.block()
    await blocking.reached
    const events: string[] = []
    // 外すことの resolve (フォルダを消し終えるまで) ではなく、前のハンドルが閉じたことと比べる
    handle.addEventListener('connectionChanged', ({ detail }) => {
      if (detail.state.status === 'closed') {
        events.push('closed')
      }
    })
    const closing = terminal.remove(handle.id)
    await roundTrip(terminal)

    const first = terminal
      .open(settings, { tag: tagPluginDef })
      .then((opened) => {
        events.push('reopened')
        return opened
      })
    await roundTrip(terminal)
    const second = another.open(settings, { tag: tagPluginDef })

    await expect(second).rejects.toBeInstanceOf(AlreadyOpenError)
    blocking.release()
    await Promise.all([blocked, closing])
    const reopened = await first
    expect(events).toEqual(['closed', 'reopened'])
    expect(listHandles(terminal)).toEqual([reopened.handle])
  })

  test('閉じている途中に同じ設定で開くと、前のハンドルが閉じ終わった後に resolve し、別の識別子のハンドルが一覧に加わる', async () => {
    const { terminal } = await setup()
    const settings = unreachableSettings()
    const first = await terminal.open(settings, { tag: tagPluginDef })
    const events: string[] = []
    // 外すことの resolve (フォルダを消し終えるまで) ではなく、前のハンドルが閉じたことと比べる
    first.handle.addEventListener('connectionChanged', ({ detail }) => {
      if (detail.state.status === 'closed') {
        events.push('closed')
      }
    })

    const closing = terminal.remove(first.handle.id)
    const second = await terminal
      .open(settings, { tag: tagPluginDef })
      .then((opened) => {
        events.push('reopened')
        return opened
      })
    await closing

    expect(events).toEqual(['closed', 'reopened'])
    expect(second.handle.id).not.toBe(first.handle.id)
    expect(listHandles(terminal)).toEqual([second.handle])
  })
})

describe('ワークスペースを一覧から外す', () => {
  test('識別子で外すと、閉じたになり、一覧と識別子の引き当てから除かれる。除くのは remove の resolve より前', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const events: string[] = []
    terminal.addEventListener('changed', ({ detail }) => {
      events.push(detail.type)
    })

    await terminal.remove(handle.id).then(() => events.push('closed'))

    expect(handle.getConnection()).toEqual({ status: 'closed' })
    expect(terminal.list()).toEqual([])
    expect(terminal.get(handle.id)).toBeNull()
    expect(events).toEqual(['removed', 'closed'])
  })

  test('外している途中の識別子の 2 回目の remove は、1 回目と同じときに resolve する', async () => {
    const blocking = createBlockingPluginDef()
    const { terminal } = await setup({
      plugins: [tagPluginDef, blocking.pluginDef],
    })
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      blocking: blocking.pluginDef,
    })
    // ログの列を塞ぎ、閉じている途中のままにする
    const blocked = plugins.blocking.core.block()
    await blocking.reached
    const events: string[] = []

    const first = terminal.remove(handle.id).then(() => events.push('first'))
    const second = terminal.remove(handle.id).then(() => events.push('second'))
    // 2 回目の remove を本体が受け付けてから、列を空ける
    await roundTrip(terminal)
    expect(events).toEqual([])
    blocking.release()
    await Promise.all([blocked, first, second])

    expect(events).toEqual(['first', 'second'])
  })

  test('別の通り道から外すと、こちらのハンドルも閉じたになり、watch が止まり、一覧から除かれて removed が出る', async () => {
    const { terminal, connectAnother } = await setup()
    const another = await connectAnother()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await roundTrip(another)
    const other = another.get(handle.id)!
    const received: unknown[] = []
    other
      .select({ tag: tagPluginDef })!
      .watch((p) => p.tag.core.getTagByName('todo'), {
        next: (value) => received.push(value),
        error: (error) => received.push(error),
      })
    await vi.waitFor(() => expect(received).toHaveLength(1))
    const changes: { id: string; type: string; listed: boolean }[] = []
    another.addEventListener('changed', ({ detail }) => {
      changes.push({ ...detail, listed: another.get(detail.id) !== null })
    })

    await terminal.remove(handle.id)
    await roundTrip(another)

    expect(other.getConnection()).toEqual({ status: 'closed' })
    expect(received).toHaveLength(1)
    expect(another.list()).toEqual([])
    expect(changes).toEqual([{ id: handle.id, type: 'removed', listed: false }])
  })

  test('外した登録は、用意し直しても一覧に無く、保存先にワークスペース DB が無い', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const folder = firstCreatedFolder(setup.storage)

    await setup.terminal.remove(handle.id)
    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(await setup.storage.exists(folder)).toBe(false)
  })

  test('用意し直して開いた項目を外すと、もう一度用意し直しても一覧に無く、保存先にワークスペース DB が無い', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const folder = firstCreatedFolder(setup.storage)
    const restarted = await setup.restart()

    await restarted.remove(handle.id)
    const again = await setup.restart()

    expect(again.list()).toEqual([])
    expect(await setup.storage.exists(folder)).toBe(false)
  })

  test('開けなかった項目を外すと、一覧から除かれ、用意し直しても一覧に無い', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const restarted = await restartWithoutDb(
      setup,
      firstCreatedFolder(setup.storage)
    )

    await restarted.remove(handle.id)

    expect(restarted.list()).toEqual([])
    expect((await setup.restart()).list()).toEqual([])
  })
})

describe('一覧の変化の event', () => {
  test('開いて外すと、加えたと除いたの順に呼ばれ、それぞれの時点で一覧の引き当ての結果が変化と合う', async () => {
    const { terminal } = await setup()
    const changes: { id: string; type: string; listed: boolean }[] = []
    terminal.addEventListener('changed', ({ detail }) => {
      changes.push({ ...detail, listed: terminal.get(detail.id) !== null })
    })

    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await terminal.remove(handle.id)

    expect(changes).toEqual([
      { id: handle.id, type: 'added', listed: true },
      { id: handle.id, type: 'removed', listed: false },
    ])
  })

  test('開いて本体の端末の層を閉じると、加えたと除いたの順に呼ばれる', async () => {
    const { terminal, host } = await setup()
    const changes: { id: string; type: string }[] = []
    terminal.addEventListener('changed', ({ detail }) => {
      changes.push(detail)
    })

    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await host().close()
    // 閉じた後の要求は失敗する。その応答が届いた時点で、閉じるときの知らせは届いている
    await expect(roundTrip(terminal)).rejects.toBeInstanceOf(
      TerminalClosedError
    )

    expect(changes).toEqual([
      { id: handle.id, type: 'added' },
      { id: handle.id, type: 'removed' },
    ])
  })
})

describe('登録の永続化と起動時に開く', () => {
  test('2 つ開いて operator を呼び、用意し直すと、同じ識別子の開いた項目が登録した順に並び、前の operator の結果を読める', async () => {
    const setup = await setupWithFile()
    const first = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const second = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await first.plugins.tag.operator.saveTag('first', 'red')
    await second.plugins.tag.operator.saveTag('second', 'blue')

    const restarted = await setup.restart()

    expect(restarted.list().map(({ id, status }) => ({ id, status }))).toEqual([
      { id: first.handle.id, status: 'opened' },
      { id: second.handle.id, status: 'opened' },
    ])
    const read = (id: string, name: string) =>
      restarted
        .get(id)!
        .select({ tag: tagPluginDef })!
        .plugins.tag.core.getTagByName(name)
    expect(await read(first.handle.id, 'first')).toMatchObject({
      color: 'red',
    })
    expect(await read(second.handle.id, 'second')).toMatchObject({
      color: 'blue',
    })
  })
})

describe('登録した順', () => {
  /** 以後に作る UUID を、作るたびに小さくなる値にする (フォルダの ID の順が登録した順の逆になる)。戻す関数を返す */
  function descendingUuids() {
    let n = 0
    const spy = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      const head = (0xffffffff - n++).toString(16).padStart(8, '0')
      return `${head}-0000-4000-8000-000000000000`
    })
    return () => spy.mockRestore()
  }

  test('用意し直した後に開いたワークスペースは、前の登録の後に並び、もう一度用意し直しても登録した順で、フォルダの ID の順によらない', async () => {
    const setup = await setupWithFile()
    const restore = descendingUuids()
    const first = await setup.terminal.open(unreachableSettings('first'), {
      tag: tagPluginDef,
    })
    const second = await setup.terminal.open(unreachableSettings('second'), {
      tag: tagPluginDef,
    })
    const restarted = await setup.restart()
    const third = await restarted.open(unreachableSettings('third'), {
      tag: tagPluginDef,
    })
    restore()
    const ids = [first.handle.id, second.handle.id, third.handle.id]
    expect([...ids].sort()).toEqual([...ids].reverse())

    const again = await setup.restart()

    expect(again.list().map(({ id }) => id)).toEqual(ids)
  })

  test('登録を読めない項目は、フォルダの一覧の順によらず、フォルダの ID の順に並ぶ', async () => {
    const setup = await setupWithFile()
    const ids: string[] = []
    for (const name of ['a', 'b', 'c']) {
      const { handle } = await setup.terminal.open(unreachableSettings(name), {
        tag: tagPluginDef,
      })
      ids.push(handle.id)
    }
    await setup.host().close()
    for (const id of ids) {
      const store = await setup.storage.openDbFile({ localOf: id })
      try {
        await rewriteFormatRecord(store, registrationsOwner, (format) => ({
          ...format,
          changed: true,
        }))
      } finally {
        await store.close()
      }
    }
    // フォルダの一覧を、フォルダの ID の逆の順で返す
    const { storage } = setup
    const listFolders = storage.listFolders
    storage.listFolders = async () =>
      (await listFolders.call(storage)).sort().reverse()

    const restarted = await setup.restart()

    expect(restarted.list().map(({ id }) => id)).toEqual([...ids].sort())
  })
})

describe('ログイン中のユーザの保存の失敗', () => {
  test('ログイン中のユーザを登録に保存するのに失敗すると、console.error に出し、ログインは成功する', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    // 本体が開いている端末固有の DB のファイルを別の接続で開き、登録の表を消す (保存の文が失敗する)
    const store = await setup.storage.openDbFile({ localOf: handle.id })
    await store.sql`DROP TABLE registration`.execute()
    await store.close()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    disposes.push(() => consoleError.mockRestore())

    await handle.login('alice', 'Alice')
    expect(handle.getUser()).toBe('alice')
    // 保存の文は、端末固有の DB を閉じる前に終わる
    await setup.host().close()

    expect(consoleError).toHaveBeenCalledWith(
      'failed to save the logged-in user',
      expect.objectContaining({
        message: expect.stringContaining('no such table'),
      })
    )
  })
})

describe('開けなかった登録', () => {
  test('ワークスペース DB を消してから用意し直すと、その項目は DB が無いで開けず、ハンドルを引けず、その場所に DB を作らない', async () => {
    const setup = await setupWithFile()
    const settings = unreachableSettings()
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    const folder = firstCreatedFolder(setup.storage)

    const restarted = await restartWithoutDb(setup, folder)

    expect(restarted.list()).toEqual([
      {
        id: handle.id,
        serverUrl: settings.server.url,
        workspaceName: settings.workspace.name,
        local: false,
        status: 'failed',
        reason: { kind: 'missing' },
      },
    ])
    expect(restarted.get(handle.id)).toBeNull()
    expect(await setup.storage.exists(folder)).toBe(false)
  })

  test('開く口が空の DB を返すと、その項目は DB が無いで開けず、その空の DB にテーブルも形式の記録も作らない', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const folder = firstCreatedFolder(setup.storage)
    await setup.host().close()
    // そのフォルダに、空の DB を置く
    await setup.storage.deleteWorkspaceDb(folder)
    await (await setup.storage.openDbFile({ workspaceOf: folder })).close()
    expect(await setup.storage.exists(folder)).toBe(true)

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'failed', reason: { kind: 'missing' } },
    ])
    await setup.host().close()
    const store = await setup.storage.openDbFile({ workspaceOf: folder })
    try {
      expect(
        await store.sql`SELECT name FROM sqlite_schema`.fetch()
      ).toStrictEqual([])
    } finally {
      await store.close()
    }
  })

  test('開けるプラグインから無くなった名前を含む登録は、入っていないプラグインで開けない', async () => {
    const setup = await setupWithFile({
      plugins: Object.values(builtinPluginDefs),
    })
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      message: messagePluginDef,
    })

    const restarted = await setup.restart({ plugins: [tagPluginDef] })

    expect(restarted.list()).toMatchObject([
      {
        id: handle.id,
        status: 'failed',
        reason: { kind: 'missingPlugins', names: ['message'] },
      },
    ])
  })

  test('同じキーの登録が 2 つあるフォルダで用意し直すと、後の登録は開かずにその他の失敗 (AlreadyOpenError) になり、前の登録は開いている', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await setup.host().close()
    // 正規化が変わったときなどにできる、同じキーの 2 つ目の登録 (フォルダ・actorId・登録した順だけが違う)
    const duplicatedId = `z-${crypto.randomUUID()}`
    await copyFolder(setup.storage, handle.id, duplicatedId)
    const store = await setup.storage.openDbFile({ localOf: duplicatedId })
    await store.sql`
      UPDATE registration SET actor_id = ${crypto.randomUUID()}, position = position + 1
    `.execute()
    await store.close()

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'opened' },
      {
        id: duplicatedId,
        status: 'failed',
        reason: { kind: 'error', error: { name: 'AlreadyOpenError' } },
      },
    ])
  })

  test('開けなかった項目のある本体に後からつないだ通り道の一覧に、その項目があり、理由を読める', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await restartWithoutDb(setup, firstCreatedFolder(setup.storage))

    const another = await setup.connectAnother()

    expect(another.list()).toMatchObject([
      { id: handle.id, status: 'failed', reason: { kind: 'missing' } },
    ])
  })
})

describe('フォルダの読み分け', () => {
  /** 1 つ開いて本体を閉じ、そのフォルダの端末固有の DB に文を実行する */
  async function openAndRewriteLocal(
    rewrite?: (
      store: Awaited<
        ReturnType<
          Awaited<ReturnType<typeof setupFileTerminal>>['storage']['openDbFile']
        >
      >
    ) => Promise<void>
  ) {
    const setup = await setupWithFile()
    const settings = unreachableSettings()
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    await setup.host().close()
    if (rewrite) {
      const store = await setup.storage.openDbFile({ localOf: handle.id })
      try {
        await rewrite(store)
      } finally {
        await store.close()
      }
    }
    return { setup, settings, folder: handle.id }
  }

  test.each(['creating', 'removing'])(
    '登録の行が %s の印のフォルダは、用意で消え、一覧に無い',
    async (state) => {
      const { setup, folder } = await openAndRewriteLocal(async (store) => {
        await store.sql`UPDATE registration SET state = ${state}`.execute()
      })

      const restarted = await setup.restart()

      expect(restarted.list()).toEqual([])
      expect(await setup.storage.folderExists(folder)).toBe(false)
    }
  )

  test('登録の行が無く、ワークスペース DB も無いフォルダは、用意で消える', async () => {
    const { setup, folder } = await openAndRewriteLocal(async (store) => {
      await store.sql`DELETE FROM registration`.execute()
    })
    await setup.storage.deleteDbFile({ workspaceOf: folder })

    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(await setup.storage.folderExists(folder)).toBe(false)
  })

  test.each(['端末固有の DB が無い', '登録の行が無い'] as const)(
    '%s フォルダで、ワークスペース DB があるかを調べられなくても、用意は失敗せず、そのフォルダは登録を読めない項目になる',
    async (kind) => {
      const { setup, folder } = await openAndRewriteLocal(
        kind === '登録の行が無い'
          ? async (store) => {
              await store.sql`DELETE FROM registration`.execute()
            }
          : undefined
      )
      if (kind === '端末固有の DB が無い') {
        await setup.storage.deleteDbFile({ localOf: folder })
      }
      const { storage } = setup
      const openWorkspaceDb = storage.openWorkspaceDb
      storage.openWorkspaceDb = async (target) => {
        if (target === folder) {
          throw new Error('cannot open the workspace DB')
        }
        return await openWorkspaceDb.call(storage, target)
      }

      const restarted = await setup.restart()

      expect(restarted.list()).toMatchObject([
        {
          id: folder,
          status: 'failed',
          reason: {
            kind: 'error',
            error: { message: 'cannot open the workspace DB' },
          },
        },
      ])
      expect(await storage.folderExists(folder)).toBe(true)
    }
  )

  test('登録の行が無く、ワークスペース DB があるフォルダは消さず、登録を読めない項目になる', async () => {
    const { setup, folder } = await openAndRewriteLocal(async (store) => {
      await store.sql`DELETE FROM registration`.execute()
    })

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      {
        id: folder,
        serverUrl: null,
        workspaceName: null,
        status: 'failed',
        reason: {
          kind: 'error',
          error: { message: 'the local DB has no registration' },
        },
      },
    ])
    expect(await setup.storage.exists(folder)).toBe(true)
  })

  test('登録の行が 2 つあるフォルダは、登録を読めない項目になる', async () => {
    const { setup, folder } = await openAndRewriteLocal(async (store) => {
      await store.sql`
        INSERT INTO registration
          (actor_id, device_mark, state, position, server_url, server_pass, workspace_name, workspace_pass, plugins, user)
        SELECT ${crypto.randomUUID()}, device_mark, state, position, server_url, server_pass, workspace_name, workspace_pass, plugins, user
        FROM registration
      `.execute()
    })

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      {
        id: folder,
        serverUrl: null,
        status: 'failed',
        reason: {
          kind: 'error',
          error: { message: 'the local DB has more than one registration' },
        },
      },
    ])
  })

  test('端末固有の DB が無く、ワークスペース DB があるフォルダは「端末固有の DB が無い」項目になり、外すとフォルダが消える', async () => {
    const { setup, folder } = await openAndRewriteLocal()
    await setup.storage.deleteDbFile({ localOf: folder })

    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([
      {
        id: folder,
        serverUrl: null,
        workspaceName: null,
        local: false,
        status: 'failed',
        reason: { kind: 'localMissing' },
      },
    ])
    await restarted.remove(folder)
    expect(restarted.list()).toEqual([])
    expect(await setup.storage.folderExists(folder)).toBe(false)
  })

  test('端末固有の DB が空で、ワークスペース DB があるフォルダも「端末固有の DB が無い」項目になり、空の DB に表を作らない', async () => {
    const { setup, folder } = await openAndRewriteLocal()
    await setup.storage.deleteDbFile({ localOf: folder })
    await (await setup.storage.openDbFile({ localOf: folder })).close()

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      { id: folder, status: 'failed', reason: { kind: 'localMissing' } },
    ])
    await setup.host().close()
    const store = await setup.storage.openDbFile({ localOf: folder })
    try {
      expect(
        await store.sql`SELECT name FROM sqlite_schema`.fetch()
      ).toStrictEqual([])
    } finally {
      await store.close()
    }
  })

  test('端末固有の DB が無く、ワークスペース DB が表の無い空の DB のフォルダは、ワークスペース DB が無いのと同じで、用意で消える', async () => {
    const { setup, folder } = await openAndRewriteLocal()
    await setup.storage.deleteDbFile({ localOf: folder })
    await setup.storage.deleteDbFile({ workspaceOf: folder })
    await (await setup.storage.openDbFile({ workspaceOf: folder })).close()

    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(await setup.storage.folderExists(folder)).toBe(false)
  })

  test('作る途中の印のフォルダを消せなくても、用意は続き、console.error に出し、次の用意で消える', async () => {
    const { setup, folder } = await openAndRewriteLocal(async (store) => {
      await store.sql`UPDATE registration SET state = 'creating'`.execute()
    })
    setup.storage.failsToDelete = (call) => call === 'deleteWorkspaceDb'
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    disposes.push(() => consoleError.mockRestore())

    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(consoleError).toHaveBeenCalledWith(
      'failed to delete a half-made folder',
      expect.objectContaining({
        message: expect.stringContaining('failed to delete the workspace DB'),
      })
    )
    setup.storage.failsToDelete = () => false
    await setup.restart()
    expect(await setup.storage.folderExists(folder)).toBe(false)
  })

  test('端末固有の DB もワークスペース DB も無いフォルダは、用意で消える', async () => {
    const { setup, folder } = await openAndRewriteLocal()
    await setup.storage.deleteDbFile({ localOf: folder })
    await setup.storage.deleteDbFile({ workspaceOf: folder })

    const restarted = await setup.restart()

    expect(restarted.list()).toEqual([])
    expect(await setup.storage.folderExists(folder)).toBe(false)
  })

  test('同じ actorId の登録が 2 つあると、登録した順が同じならフォルダの ID の後の登録は開かずにその他の失敗になる', async () => {
    const { setup, folder } = await openAndRewriteLocal()
    // フォルダを複製し、ワークスペースの名前だけを変える (actorId と登録した順は同じ)
    const copied = `z-${crypto.randomUUID()}`
    await copyFolder(setup.storage, folder, copied)
    const store = await setup.storage.openDbFile({ localOf: copied })
    await store.sql`UPDATE registration SET workspace_name = 'copied'`.execute()
    await store.close()

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      { id: folder, status: 'opened' },
      {
        id: copied,
        workspaceName: 'copied',
        status: 'failed',
        reason: {
          kind: 'error',
          error: { message: 'another registration has the same actor ID' },
        },
      },
    ])
  })

  test('登録を読めない項目と同じワークスペースは開け、一覧に両方が並ぶ', async () => {
    const { setup, settings, folder } = await openAndRewriteLocal()
    await setup.storage.deleteDbFile({ localOf: folder })
    const restarted = await setup.restart()

    const { handle } = await restarted.open(settings, { tag: tagPluginDef })

    expect(restarted.list()).toMatchObject([
      { id: folder, status: 'failed', reason: { kind: 'localMissing' } },
      { id: handle.id, status: 'opened' },
    ])
  })
})

describe('外し終わり', () => {
  test('remove は、空のフォルダを消し終わってから resolve する', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const stopped = setup.storage.gate.stop({ call: 'deleteFolderIfEmpty' })
    let removed = false
    const removing = setup.terminal.remove(handle.id).then(() => {
      removed = true
    })
    await stopped.reached
    await roundTrip(setup.terminal)
    expect(removed).toBe(false)

    stopped.release()
    await removing
    expect(await setup.storage.folderExists(handle.id)).toBe(false)
  })
})

describe('外すのに失敗したとき', () => {
  test('外す途中の印を書くのに失敗すると reject し、何も消さず、用意し直すとまた開く', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && sql.trimStart().startsWith('UPDATE')

    await expect(setup.terminal.remove(handle.id)).rejects.toThrow(
      'the statement failed'
    )
    expect(setup.terminal.list()).toEqual([])
    expect(await setup.storage.exists(handle.id)).toBe(true)
    expect(setup.storage.localOpenCount(handle.id)).toBe(0)

    setup.storage.failsStatementIn = () => false
    const restarted = await setup.restart()
    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'opened' },
    ])
  })

  test('ワークスペース DB を消せないと reject するが、一覧からは消え、外す途中の印の残ったフォルダは次の用意で消える', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    setup.storage.failsToDelete = (call) => call === 'deleteWorkspaceDb'

    await expect(setup.terminal.remove(handle.id)).rejects.toThrow(
      'failed to delete the workspace DB'
    )
    expect(setup.terminal.list()).toEqual([])
    expect(await setup.storage.exists(handle.id)).toBe(true)

    setup.storage.failsToDelete = () => false
    const restarted = await setup.restart()
    expect(restarted.list()).toEqual([])
    expect(await setup.storage.folderExists(handle.id)).toBe(false)
  })
})

describe('閉じるときのログイン中のユーザ', () => {
  test('ログインしてすぐ本体を閉じても、用意し直すとログイン中のユーザが残っている', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await handle.login('alice', 'Alice')
    await setup.host().close()

    const restarted = await setup.restart()

    expect(restarted.get(handle.id)?.getUser()).toBe('alice')
  })
})

describe('本体の端末の層を閉じる', () => {
  test('閉じると、通り道の向こうのハンドルも閉じたになり、本体と画面の側の一覧から除かれ、端末 DB を閉じる', async () => {
    const { terminal, host, storage } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    await host().close()
    await expect(roundTrip(terminal)).rejects.toBeInstanceOf(
      TerminalClosedError
    )

    expect(handle.getConnection()).toEqual({ status: 'closed' })
    expect(terminal.list()).toEqual([])
    expect(host().list()).toEqual([])
    expect(storage.localOpenCount()).toBe(0)
  })

  test('開いている途中に閉じると、open と close は resolve し、閉じた後に DB の接続は残らず、用意し直すと開いている', async () => {
    const setup = await setupWithFile()
    // DB を作る前で止める
    const stopped = setup.storage.gate.stop({ call: 'createWorkspaceDb' })
    // 本体の側で直接開く (画面の側では、応答と閉じたの知らせのどちらが先に届くかが決まらない)
    const opening = setup
      .host()
      .open(unreachableSettings(), [tagPluginDef.name])
    await stopped.reached

    const closing = setup.host().close()
    stopped.release()
    const [opened] = await Promise.all([opening, closing])

    expect(setup.storage.openCount(firstCreatedFolder(setup.storage))).toBe(0)
    const restarted = await setup.restart()
    expect(restarted.list()).toMatchObject([
      { id: opened.id, status: 'opened' },
    ])
  })

  test('外している途中に閉じると、remove と close は resolve し、閉じ終わった時点で DB は消えていて、用意し直した一覧は空', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const folder = firstCreatedFolder(setup.storage)
    // 登録の行に消しかけの印を書いた後、ワークスペース DB を消す前で止める
    const stopped = setup.storage.gate.stop({ call: 'deleteWorkspaceDb' })
    const removing = setup.terminal.remove(handle.id)
    await stopped.reached

    const closing = setup.host().close()
    stopped.release()
    await closing

    expect(await setup.storage.exists(folder)).toBe(false)
    await removing
    expect((await setup.restart()).list()).toEqual([])
  })

  test('画面の側のハンドルと端末の層、本体の側の端末の層が返すハンドルは、閉じる口を持たない。本体の側のハンドルは、接続の設定を替える口も持たない', async () => {
    const { terminal, host } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const hostHandle = host().get(handle.id)!
    const [hostEntry] = host().list()

    // 型の検査だけ (関数は実行しない)
    expect(() => {
      // @ts-expect-error -- 画面の側のハンドルは閉じる口を持たない (外すのは端末の層の remove)
      void handle.close
      // @ts-expect-error -- 画面の側の端末の層は閉じる口を持たない (閉じるのは本体の側の端末の層だけ)
      void terminal.close
      // @ts-expect-error -- 本体の側の端末の層が返すハンドルは閉じる口を持たない
      void hostHandle.close
      // @ts-expect-error -- 接続の設定を替えるのは、登録も書き換える端末の層の changeConnection だけ
      void hostHandle.reconnectWith
      if (hostEntry?.status === 'opened') {
        // @ts-expect-error -- 本体の側の一覧のハンドルも閉じる口を持たない
        void hostEntry.handle.close
      }
    })
  })

  test('閉じると、通り道の向こうの端末の層も閉じた状態になり、閉じたの event を 1 回出す。その時点で一覧は空', async () => {
    const { terminal, host } = await setup()
    const listed: number[] = []
    terminal.addEventListener('closed', () => {
      listed.push(terminal.list().length)
    })
    await terminal.open(unreachableSettings(), { tag: tagPluginDef })

    await host().close()
    await whenClosed(terminal)

    expect(listed).toEqual([0])
    expect(terminal.isClosed()).toBe(true)
  })

  test('閉じた後につないだ通り道の向こうの端末の層は、一覧が空で、閉じた状態になる', async () => {
    const { host, connectAnother } = await setup()
    await host().close()

    const second = await connectAnother()
    await whenClosed(second)

    expect(second.list()).toEqual([])
    expect(second.isClosed()).toBe(true)
  })

  test('閉じた後に通り道の向こうで開くと、本体に送らずに TerminalClosedError で reject し、保存先にワークスペース DB を作らない', async () => {
    const { terminal, host, storage } = await setup()
    const opening = vi.spyOn(host(), 'open')
    await host().close()
    await whenClosed(terminal)

    await expect(
      terminal.open(unreachableSettings(), { tag: tagPluginDef })
    ).rejects.toBeInstanceOf(TerminalClosedError)
    expect(opening).not.toHaveBeenCalled()
    expect(storage.createdFolders()).toEqual([])
  })

  test('閉じた後に本体の側で開くと TerminalClosedError で reject し、保存先にワークスペース DB を作らない', async () => {
    const { host, storage } = await setup()
    await host().close()

    await expect(
      host().open(unreachableSettings(), [tagPluginDef.name])
    ).rejects.toBeInstanceOf(TerminalClosedError)
    expect(storage.createdFolders()).toEqual([])
  })
})

describe('用意の結果を通り道の向こうに知らせる', () => {
  test('1 つのフォルダの端末固有の DB の形式が変わっていても、つなぐ処理は resolve し、そのフォルダは登録を読めない「形式の変化」の項目', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await setup.host().close()
    const store = await setup.storage.openDbFile({ localOf: handle.id })
    try {
      await rewriteFormatRecord(store, registrationsOwner, (format) => ({
        ...format,
        changed: true,
      }))
    } finally {
      await store.close()
    }

    const connected = await serve({ storage: setup.storage }).connect()

    expect(connected.list()).toEqual([
      {
        id: handle.id,
        serverUrl: null,
        workspaceName: null,
        local: false,
        status: 'failed',
        reason: { kind: 'formatChanged', owner: registrationsOwner },
      },
    ])
  })

  /** フォルダの一覧を返す呼び出しが失敗する保存先 */
  function storageFailingToList() {
    return {
      ...createMemoryStorage(),
      async listFolders(): Promise<never> {
        throw new Error('cannot list the folders')
      },
    }
  }

  test('フォルダの一覧を読めないと、つなぐ処理は TerminalSetupFailedError で reject し、原因はその他の失敗', async () => {
    const connecting = serve({ storage: storageFailingToList() }).connect()

    await expect(connecting).rejects.toBeInstanceOf(TerminalSetupFailedError)
    await expect(connecting).rejects.toMatchObject({
      reason: { kind: 'error', error: { message: 'cannot list the folders' } },
    })
  })

  test.each([
    {
      reason: { kind: 'formatChanged', owner: registrationsOwner },
      description: `the format of ${registrationsOwner.kind} '${registrationsOwner.name}' has changed`,
    },
    { reason: { kind: 'missing' }, description: 'the DB is missing' },
    {
      reason: { kind: 'localMissing' },
      description: 'the local DB of the workspace folder is missing',
    },
    {
      reason: {
        kind: 'error',
        error: { name: 'Error', message: 'cannot list the folders' },
      },
      description: 'Error: cannot list the folders',
    },
  ] as const)(
    'TerminalSetupFailedError の文言は、原因の種類 ($reason.kind) を表す',
    ({ reason, description }) => {
      expect(new TerminalSetupFailedError({ reason }).message).toBe(
        `failed to set up the terminal: ${description}`
      )
    }
  )

  test('用意が reject した後につないだ通り道も、TerminalSetupFailedError で reject する', async () => {
    const served = serve({ storage: storageFailingToList() })
    const first = served.connect()
    await expect(served.setup).rejects.toThrow()

    const second = served.connect()

    await expect(first).rejects.toBeInstanceOf(TerminalSetupFailedError)
    await expect(second).rejects.toBeInstanceOf(TerminalSetupFailedError)
  })

  test('用意が TerminalClosedError で終わると、つなぐ処理は TerminalClosedError で reject する', async () => {
    const storage = {
      ...createMemoryStorage(),
      async listFolders(): Promise<never> {
        throw new TerminalClosedError()
      },
    }

    const connecting = serve({ storage }).connect()

    await expect(connecting).rejects.toBeInstanceOf(TerminalClosedError)
  })

  test('用意の前につないだ通り道のつなぐ処理は、用意の後に resolve し、一覧は空', async () => {
    const storage = createMemoryStorage()
    const stopped = storage.gate.stop({ call: 'listFolders' })
    const served = serve({ storage })
    const connecting = served.connect()
    await stopped.reached

    stopped.release()

    expect((await connecting).list()).toEqual([])
  })
})

describe('境の本体の側を終える', () => {
  test('受けた要求の処理の途中に終えると、その処理が終わるまで end は resolve せず、要求は本体の応答で resolve する', async () => {
    const blocking = createBlockingPluginDef()
    const { terminal, end } = await setup({
      plugins: [...Object.values(builtinPluginDefs), blocking.pluginDef],
    })
    const { plugins } = await terminal.open(unreachableSettings(), {
      blocking: blocking.pluginDef,
    })
    const calling = plugins.blocking.core.block()
    await blocking.reached

    let released = false
    const ending = end().then(() => released)
    released = true
    blocking.release()

    await expect(calling).resolves.toBeNull()
    expect(await ending).toBe(true)
  })

  test('終えた後に、最後の知らせを受ける前の画面の側から呼んだ operator は、本体で実行されずに TerminalClosedError で reject する', async () => {
    const { terminal, host, end } = await setup()
    const { handle, plugins } = await terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const operating = vi.spyOn(host().get(handle.id)!, 'operate')

    await end()
    const result = plugins.tag.operator.saveTag('late', 'red')

    await expect(result).rejects.toBeInstanceOf(TerminalClosedError)
    expect(operating).not.toHaveBeenCalled()
    expect(terminal.isClosed()).toBe(true)
  })
  test('本体の端末の層を閉じてから終えると (引き継がれた本体の順)、閉じたの event は 1 回だけ出て、終え始めた後に本体が受けた要求は最後の知らせの TerminalClosedError で決着する', async () => {
    const blocking = createBlockingPluginDef()
    const { terminal, host, end } = await setup({
      plugins: [...Object.values(builtinPluginDefs), blocking.pluginDef],
    })
    const { plugins } = await terminal.open(unreachableSettings(), {
      blocking: blocking.pluginDef,
    })
    let closedEvents = 0
    terminal.addEventListener('closed', () => {
      closedEvents++
    })
    // 本体が受けた要求を止めておき、最後の知らせを閉じたの知らせより後にする
    const calling = plugins.blocking.core.block()
    await blocking.reached

    const closing = host().close()
    // 本体はこれを終え始めた後に受けるので、実行も応答もしない (ハンドルはまだ閉じ終わっていない)
    const late = plugins.blocking.operator.noop()
    const ending = end()
    await whenClosed(terminal)
    blocking.release()
    await calling
    await expect(late).rejects.toBeInstanceOf(TerminalClosedError)

    expect(closedEvents).toBe(1)
    await closing
    await ending
  })
})

describe('別の端末の層との同期', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48704)
  })
  afterAll(() => server.close())

  test('サーバに作ったワークスペースを開いて接続済みになってから用意し直すと、そのハンドルが接続済みになる', async () => {
    const setup = await setupWithFile()
    const settings = {
      server: { url: server.url, pass: server.pass },
      workspace: { name: crypto.randomUUID(), pass: 'pass' },
    }
    await setup.terminal.createWorkspaceOnServer(settings)
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    await vi.waitFor(
      () => expect(handle.getConnection()).toEqual({ status: 'connected' }),
      { timeout: 10_000 }
    )

    const restarted = await setup.restart()

    const reopened = restarted.get(handle.id)!
    await vi.waitFor(
      () => expect(reopened.getConnection()).toEqual({ status: 'connected' }),
      { timeout: 10_000 }
    )
  })

  test('2 つの本体の端末の層で同じワークスペースを開くと、a の post が b の getTimeline に届く', async () => {
    const a = await setup()
    const b = await setup()
    const settings = {
      server: { url: server.url, pass: server.pass },
      workspace: { name: crypto.randomUUID(), pass: 'pass' },
    }
    await a.terminal.createWorkspaceOnServer(settings)
    const opened = await a.terminal.open(settings, {
      message: messagePluginDef,
    })
    const { plugins } = await b.terminal.open(settings, {
      message: messagePluginDef,
    })

    await opened.plugins.message.operator.post('hello', [], null)

    await vi.waitFor(
      async () =>
        expect(
          (await plugins.message.core.getTimeline({ limit: 10 })).map(
            ({ text }) => text
          )
        ).toEqual(['hello']),
      { timeout: 10_000 }
    )
  })
})

/** フォルダの端末固有の DB の登録の行の actorId と端末の印 */
async function registrationOf(
  setup: Awaited<ReturnType<typeof setupFileTerminal>>,
  folder: string
) {
  const store = await setup.storage.openDbFile({ localOf: folder })
  try {
    const [row] = await store.sql`
      SELECT actor_id AS actorId, device_mark AS deviceMark FROM registration
    `.fetch<{ actorId: string; deviceMark: string }>()
    return row!
  } finally {
    await store.close()
  }
}

describe('端末の印', () => {
  /** フォルダのワークスペース DB のログにある actor の一覧 (重なりなし) */
  async function actorsOf(
    setup: Awaited<ReturnType<typeof setupFileTerminal>>,
    folder: string
  ) {
    const store = await setup.storage.openDbFile({ workspaceOf: folder })
    try {
      return (
        await store.sql`SELECT DISTINCT actor FROM operations ORDER BY actor`.fetch<{
          actor: string
        }>()
      ).map(({ actor }) => actor)
    } finally {
      await store.close()
    }
  }

  test('open は登録の行に端末の印を書く', async () => {
    const setup = await setupWithFile({ deviceMark: 'device-a' })
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    expect(await registrationOf(setup, handle.id)).toMatchObject({
      deviceMark: 'device-a',
    })
  })

  test('別の印で用意し直すと、同じ識別子で開き、前の結果を読め、actorId は新しくなり、後の operation は新しい actorId で記録する', async () => {
    const setup = await setupWithFile({ deviceMark: 'device-a' })
    const { handle, plugins } = await setup.terminal.open(
      unreachableSettings(),
      { tag: tagPluginDef }
    )
    await plugins.tag.operator.saveTag('before', 'red')
    const before = await registrationOf(setup, handle.id)
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => {})
    disposes.push(() => consoleInfo.mockRestore())

    const restarted = await setup.restart({ deviceMark: 'device-b' })

    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'opened' },
    ])
    const tag = restarted.get(handle.id)!.select({ tag: tagPluginDef })!.plugins
      .tag
    expect(await tag.core.getTagByName('before')).toMatchObject({
      color: 'red',
    })
    expect(consoleInfo).toHaveBeenCalledWith(
      'the device mark differs; the workspace gets a new actor ID'
    )
    const after = await registrationOf(setup, handle.id)
    expect(after.deviceMark).toBe('device-b')
    expect(after.actorId).not.toBe(before.actorId)
    await tag.operator.saveTag('after', 'blue')
    expect(await actorsOf(setup, handle.id)).toEqual(
      [before.actorId, after.actorId].sort()
    )
  })

  test('同じ印で用意し直すと、actorId は変わらない', async () => {
    const setup = await setupWithFile({ deviceMark: 'device-a' })
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const before = await registrationOf(setup, handle.id)

    await setup.restart()

    expect(await registrationOf(setup, handle.id)).toEqual(before)
  })

  test('振り直しの書き換えに失敗すると、その項目はその他の失敗になり、ワークスペース DB を開かない', async () => {
    const setup = await setupWithFile({ deviceMark: 'device-a' })
    const settings = unreachableSettings()
    const { handle } = await setup.terminal.open(settings, {
      tag: tagPluginDef,
    })
    const before = await registrationOf(setup, handle.id)
    await setup.host().close()
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && sql.trimStart().startsWith('UPDATE')

    const restarted = await setup.restart({ deviceMark: 'device-b' })

    expect(restarted.list()).toMatchObject([
      {
        id: handle.id,
        status: 'failed',
        serverUrl: settings.server.url,
        workspaceName: settings.workspace.name,
        reason: { kind: 'error' },
      },
    ])
    expect(setup.storage.openCount(handle.id)).toBe(0)
    setup.storage.failsStatementIn = () => false
    expect(await registrationOf(setup, handle.id)).toEqual(before)
  })
})

describe('写したフォルダを別の端末で使う', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48705)
  })
  afterAll(() => server.close())

  test('写した側が振り直すので、元と写しの両方が書き続けても、3 台目にすべて届く', async () => {
    const a = await setupWithFile({ deviceMark: 'device-a' })
    const settings = {
      server: { url: server.url, pass: server.pass },
      workspace: { name: crypto.randomUUID(), pass: 'pass' },
    }
    await a.terminal.createWorkspaceOnServer(settings)
    const opened = await a.terminal.open(settings, { tag: tagPluginDef })
    // まだ配っていないかもしれない operation を書いてから写す
    await opened.plugins.tag.operator.saveTag('t1', '')
    await opened.plugins.tag.operator.saveTag('t2', '')
    await a.host().close()
    const b = await setupWithFile({ deviceMark: 'device-b' })
    await b.host().close()
    await cp(
      a.storage.folderPath(opened.handle.id),
      b.storage.folderPath(opened.handle.id),
      {
        recursive: true,
      }
    )
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => {})
    disposes.push(() => consoleInfo.mockRestore())

    const restartedA = await a.restart()
    const restartedB = await b.restart()
    const c = await setup()
    const tagOf = (terminal: ConnectedTerminal) =>
      terminal.get(opened.handle.id)!.select({ tag: tagPluginDef })!.plugins.tag
    await tagOf(restartedA).operator.saveTag('froma', '')
    await tagOf(restartedB).operator.saveTag('fromb', '')
    const { plugins } = await c.terminal.open(settings, { tag: tagPluginDef })

    for (const tag of [plugins.tag, tagOf(restartedA), tagOf(restartedB)]) {
      await vi.waitFor(
        async () => {
          for (const name of ['t1', 't2', 'froma', 'fromb']) {
            expect(await tag.core.getTagByName(name)).not.toBeNull()
          }
        },
        { timeout: 10_000 }
      )
    }
    const [rowA, rowB] = [
      await registrationOf(a, opened.handle.id),
      await registrationOf(b, opened.handle.id),
    ]
    expect(rowA.actorId).not.toBe(rowB.actorId)
  })
})

describe('用意のときに登録にプラグインを足す', () => {
  /** フォルダの端末固有の DB の登録の行の、開くプラグインの名前の一覧 */
  async function pluginsOf(
    setup: Awaited<ReturnType<typeof setupFileTerminal>>,
    folder: string
  ) {
    const store = await setup.storage.openDbFile({ localOf: folder })
    try {
      const [row] = await store.sql`SELECT plugins FROM registration`.fetch<{
        plugins: string
      }>()
      return JSON.parse(row!.plugins) as string[]
    } finally {
      await store.close()
    }
  }

  test('足りない名前を足して開き、開けたら登録の行に書く', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const restarted = await setup.restart({ ensurePlugins: ['message'] })

    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'opened' },
    ])
    const { plugins } = restarted
      .get(handle.id)!
      .select({ message: messagePluginDef })!
    await plugins.message.operator.post('added', [], null)
    expect(
      (await plugins.message.core.getTimeline({ limit: 10 })).map(
        ({ text }) => text
      )
    ).toEqual(['added'])
    expect(await pluginsOf(setup, handle.id)).toEqual(['tag', 'message'])
  })

  test('足す名前が既にあれば、登録の行の名前の一覧は変わらない', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      message: messagePluginDef,
      tag: tagPluginDef,
    })

    await setup.host().close()
    // 足す名前が無ければ、行を書きに行かない (書く文が失敗する保存先でも console.error に出ない)
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && sql.trimStart().startsWith('UPDATE')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    disposes.push(() => consoleError.mockRestore())

    await setup.restart({ ensurePlugins: ['tag'] })

    expect(consoleError).not.toHaveBeenCalled()
    setup.storage.failsStatementIn = () => false
    expect(await pluginsOf(setup, handle.id)).toEqual(['message', 'tag'])
  })

  test('登録の行を書けなければ、足した一覧で開いたまま console.error に出し、行は変えない', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    await setup.host().close()
    setup.storage.failsStatementIn = (db, _, sql) =>
      db === 'local' && sql.trimStart().startsWith('UPDATE')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    disposes.push(() => consoleError.mockRestore())

    const restarted = await setup.restart({ ensurePlugins: ['message'] })

    expect(
      restarted.get(handle.id)!.select({ message: messagePluginDef })
    ).not.toBeNull()
    expect(consoleError).toHaveBeenCalledWith(
      'failed to save the plugins added to the registration',
      expect.objectContaining({
        message: expect.stringContaining('the statement failed'),
      })
    )
    setup.storage.failsStatementIn = () => false
    expect(await pluginsOf(setup, handle.id)).toEqual(['tag'])
  })

  test('足したプラグインで開けなければ、その項目は開けなかった項目になり、行は変えない', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const restarted = await setup.restart({
      plugins: [...Object.values(builtinPluginDefs), clashPluginDef],
      ensurePlugins: ['clash'],
    })

    expect(restarted.list()).toMatchObject([
      { id: handle.id, status: 'failed' },
    ])
    expect(await pluginsOf(setup, handle.id)).toEqual(['tag'])
  })

  test('開けるプラグインの一覧に無い名前を足すと、用意に失敗する', async () => {
    const served = serve({ ensurePlugins: ['nothing'] })
    await expect(served.setup).rejects.toThrow(
      "plugin 'nothing' to ensure is not in the plugins that can be opened"
    )
  })

  test.each(Object.keys(builtinPluginDefs))(
    'ビルトインの %s を除いて開いた登録に、ビルトインのすべてを足して開ける',
    async (missing) => {
      const setup = await setupWithFile()
      const defs = Object.fromEntries(
        Object.entries(builtinPluginDefs).filter(([name]) => name !== missing)
      )
      const { handle } = await setup.terminal.open(unreachableSettings(), defs)

      const restarted = await setup.restart({
        ensurePlugins: Object.keys(builtinPluginDefs),
      })

      expect(restarted.list()).toMatchObject([
        { id: handle.id, status: 'opened' },
      ])
      expect(restarted.get(handle.id)!.select(builtinPluginDefs)).not.toBeNull()
      expect((await pluginsOf(setup, handle.id)).sort()).toEqual(
        Object.keys(builtinPluginDefs).sort()
      )
    }
  )
})

describe('フォルダごとに足すプラグイン', () => {
  async function pluginsOf(
    setup: Awaited<ReturnType<typeof setupFileTerminal>>,
    folder: string
  ) {
    const store = await setup.storage.openDbFile({ localOf: folder })
    try {
      const [row] = await store.sql`SELECT plugins FROM registration`.fetch<{
        plugins: string
      }>()
      return JSON.parse(row!.plugins) as string[]
    } finally {
      await store.close()
    }
  }

  test('フォルダごとに足す', async () => {
    const setup = await setupWithFile()
    const first = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })
    const second = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const restarted = await setup.restart({
      ensurePluginsByFolder: new Map([[first.handle.id, ['message']]]),
    })

    expect(
      restarted.get(first.handle.id)!.select({ message: messagePluginDef })
    ).not.toBeNull()
    expect(await pluginsOf(setup, first.handle.id)).toEqual(['tag', 'message'])
    expect(await pluginsOf(setup, second.handle.id)).toEqual(['tag'])
  })

  test('フォルダごとの名前が開けるプラグインに無い', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.open(unreachableSettings(), {
      tag: tagPluginDef,
    })

    const restarted = await setup.restart({
      ensurePluginsByFolder: new Map([[handle.id, ['f482.bookmark']]]),
    })

    expect(restarted.list()).toMatchObject([
      {
        id: handle.id,
        status: 'failed',
        reason: { kind: 'missingPlugins', names: ['f482.bookmark'] },
      },
    ])
    expect(await pluginsOf(setup, handle.id)).toEqual(['tag'])
  })
})

describe('サーバにつながないワークスペース', () => {
  test('作って用意し直す', async () => {
    const setup = await setupWithFile()
    const { handle, plugins } = await setup.terminal.openLocal('試し', {
      tag: tagPluginDef,
    })
    expect(handle.getConnection().status).toBe('local')
    await handle.login('alice', 'Alice')
    await plugins.tag.operator.saveTag('local-tag', 'red')

    const restarted = await setup.restart()

    expect(restarted.list()).toMatchObject([
      {
        id: handle.id,
        status: 'opened',
        serverUrl: null,
        workspaceName: '試し',
        local: true,
      },
    ])
    const reopened = restarted.get(handle.id)!
    expect(reopened.getConnection().status).toBe('local')
    const { plugins: again } = reopened.select({ tag: tagPluginDef })!
    expect((await again.tag.core.getTagByName('local-tag'))?.name).toBe(
      'local-tag'
    )
  })

  test('同じ名前を 2 つ', async () => {
    const setup = await setupWithFile()
    await setup.terminal.openLocal('試し', { tag: tagPluginDef })
    await setup.terminal.openLocal('試し', { tag: tagPluginDef })
    expect(setup.terminal.list()).toHaveLength(2)
  })

  test('接続の設定を変えられない', async () => {
    const setup = await setupWithFile()
    const { handle } = await setup.terminal.openLocal('試し', {
      tag: tagPluginDef,
    })
    await expect(
      setup.terminal.changeConnection(handle.id, {
        serverUrl: 'ws://localhost:1',
        serverPass: 'pass',
        workspacePass: 'pass',
      })
    ).rejects.toBeInstanceOf(LocalWorkspaceError)
    expect(setup.terminal.list()).toMatchObject([
      { local: true, serverUrl: null },
    ])
  })

  test('local の URL で開く', async () => {
    const setup = await setupWithFile()
    await expect(
      setup.terminal.open(
        {
          server: { url: 'local://x', pass: 'pass' },
          workspace: { name: 'w', pass: 'pass' },
        },
        { tag: tagPluginDef }
      )
    ).rejects.toBeInstanceOf(LocalWorkspaceError)
    expect(setup.terminal.list()).toEqual([])
  })

  test('保管庫を使えなくても作れる', async () => {
    const setup = await setupWithFile({
      passwords: {
        kind: 'unavailable',
        error: { name: 'Error', message: 'no store' },
      },
    })
    await setup.terminal.openLocal('試し', { tag: tagPluginDef })
    expect(setup.terminal.list()).toMatchObject([
      { status: 'opened', local: true },
    ])
  })
})

describe('足したプラグインの過去の operation', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48706)
  })
  afterAll(() => server.close())

  test('ほかの端末が書いた、足したプラグインの operation を受け取る', async () => {
    const a = await setup()
    const b = await setupWithFile()
    const settings = {
      server: { url: server.url, pass: server.pass },
      workspace: { name: crypto.randomUUID(), pass: 'pass' },
    }
    await a.terminal.createWorkspaceOnServer(settings)
    const opened = await a.terminal.open(settings, {
      tag: tagPluginDef,
      message: messagePluginDef,
    })
    const tagOnly = await b.terminal.open(settings, { tag: tagPluginDef })
    await opened.plugins.message.operator.post('before', [], null)
    await opened.plugins.tag.operator.saveTag('t1', '')
    await vi.waitFor(
      async () =>
        expect(
          await tagOnly.plugins.tag.core.getTagByName('t1')
        ).not.toBeNull(),
      { timeout: 10_000 }
    )

    const restarted = await b.restart({ ensurePlugins: ['message'] })

    const message = restarted
      .get(tagOnly.handle.id)!
      .select({ message: messagePluginDef })!.plugins.message
    await vi.waitFor(
      async () =>
        expect(
          (await message.core.getTimeline({ limit: 10 })).map(
            ({ text }) => text
          )
        ).toEqual(['before']),
      { timeout: 10_000 }
    )
  })
})
