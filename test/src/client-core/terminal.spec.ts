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
} from '@nomie/client-core/errors.ts'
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
import {
  itemPluginDef,
  itemV2PluginDef,
  labelPluginDef,
} from '../helper/plugin.ts'
import {
  listHandles,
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

/**
 * 通り道で 1 回往復する。応答が届いた時点で、それより前にこの通り道から送った要求を本体が受け付け、
 * それより前の本体の知らせがこの通り道に届いている (通り道は送った順に届ける)
 */
async function roundTrip(terminal: ConnectedTerminal) {
  // 一覧に無い識別子の remove は何もしない
  await terminal.remove(crypto.randomUUID())
}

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

  test('開いていない識別子で引くと、無いことを返す', async () => {
    const { terminal } = await setup()

    expect(terminal.get(crypto.randomUUID())).toBeNull()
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
    const closing = terminal.remove(handle.id).then(() => events.push('closed'))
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

    const closing = terminal
      .remove(first.handle.id)
      .then(() => events.push('closed'))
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

  test('画面の側のハンドルと端末の層、本体の側の端末の層が返すハンドルは、閉じる口を持たない', async () => {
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
      if (hostEntry?.status === 'opened') {
        // @ts-expect-error -- 本体の側の一覧のハンドルも閉じる口を持たない
        void hostEntry.handle.close
      }
    })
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
})

describe('別の端末の層との同期', () => {
  let server: RelayServer
  beforeAll(async () => {
    server = await startRelayServer(48704)
  })
  afterAll(() => server.close())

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

    await opened.plugins.message.operator.post('hello', [])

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
