import { afterEach, describe, expect, test, vi } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type {
  StampedOperation,
  TrackedFace,
} from '@nomie/client-core/plugin/type.ts'
import type { SearchResult, SearchTree } from '@nomie/client-core/search.ts'
import {
  watchReads,
  type WatchSearch,
  type WatchSource,
} from '@nomie/client-core/watch.ts'
import { setupPlugins } from '../helper/client-core.ts'

const timeline = { limit: 10 } as const

/** ビルトインのプラグインを読み込み、ログイン中のユーザを alice にした端末 */
async function setup() {
  const context = await setupPlugins(builtinPluginDefs, { user: 'alice' })
  const exposed = context.pluginRuntime.expose(context.plugins)
  return {
    ...context,
    exposed,
    /** handle のユーザを登録する (register の allow はログイン中のユーザと比べる) */
    async register(handle: string) {
      const previous = context.currentUser.get()
      context.currentUser.set(handle)
      try {
        await exposed.user.operator.register(handle, handle)
      } finally {
        context.currentUser.set(previous)
      }
    },
  }
}

/** watch の受け取り手。呼ばれた順に結果と例外を記録し、回数を待てる */
function recordReceivers<T>() {
  const received: ({ value: T } | { error: unknown })[] = []
  const waiters = new Set<() => void>()
  return {
    received,
    next(value: T) {
      received.push({ value })
      waiters.forEach((check) => check())
    },
    error(error: unknown) {
      received.push({ error })
      waiters.forEach((check) => check())
    },
    /** 受け取り手が合わせて count 回呼ばれるまで待つ */
    until(count: number) {
      return new Promise<void>((resolve) => {
        const check = () => {
          if (count <= received.length) {
            waiters.delete(check)
            resolve()
          }
        }
        waiters.add(check)
        check()
      })
    },
  }
}

/** 列に並んだ読み取りと、続く受け取り手の呼び出しが済むまで待つ */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

const textsOf = (views: MessageView[]) => views.map(({ text }) => text)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('読む関数の取り直し', () => {
  test('watch は読む関数を 1 回実行し、今の timeline を結果の受け取り手に 1 回渡す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    await exposed.message.operator.post('hello', [], null)
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0

    pluginRuntime.watch(
      plugins,
      (p) => {
        runs++
        return p.message.core.getTimeline(timeline)
      },
      receivers
    )
    await receivers.until(1)
    await settle()

    expect(runs).toBe(1)
    expect(receivers.received).toHaveLength(1)
    const [first] = receivers.received
    expect(first && 'value' in first && textsOf(first.value)).toEqual(['hello'])
  })

  test('追跡用の面は core だけを持ち、operator と can は型エラーで、実行時にも undefined', async () => {
    const { pluginRuntime, plugins } = await setup()
    const receivers = recordReceivers<unknown[]>()

    pluginRuntime.watch(
      plugins,
      (p) => [
        Object.keys(p.message),
        // @ts-expect-error -- 追跡用の面に operator は無い
        p.message.operator,
        // @ts-expect-error -- 追跡用の面に can は無い
        p.message.can,
      ],
      receivers
    )
    await receivers.until(1)

    expect(receivers.received).toEqual([
      { value: [['core'], undefined, undefined] },
    ])
  })

  test('追跡用の面の core の関数は、読み込んだ core の結果を解決する Promise を返す', async () => {
    const { pluginRuntime, plugins } = await setup()
    const receivers = recordReceivers<MessageView | null>()

    pluginRuntime.watch(
      plugins,
      (p) => {
        const result = p.message.core.getMessage(messages.columns.id.as('x'))
        assertIsNotAny(result).is<Promise<MessageView | null>>()
        return result
      },
      receivers
    )
    await receivers.until(1)

    expect(receivers.received).toEqual([{ value: null }])
  })
})

describe('取り直しの依存', () => {
  test('読んだプラグイン (message) の post の後に実行し直し、新しい message を含む timeline を渡す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const receivers = recordReceivers<MessageView[]>()
    pluginRuntime.watch(
      plugins,
      (p) => p.message.core.getTimeline(timeline),
      receivers
    )
    await receivers.until(1)

    await exposed.message.operator.post('hello', [], null)
    await receivers.until(2)

    expect(
      receivers.received.map((r) => 'value' in r && textsOf(r.value))
    ).toEqual([[], ['hello']])
  })

  test('依存先 (tag) の saveTag の後に実行し直す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0
    pluginRuntime.watch(
      plugins,
      (p) => {
        runs++
        return p.message.core.getTimeline(timeline)
      },
      receivers
    )
    await receivers.until(1)

    await exposed.tag.operator.saveTag('todo', 'red')
    await receivers.until(2)

    expect(runs).toBe(2)
  })

  test('依存しないプラグイン (user) の register では実行し直さず、受け取り手を呼ばない', async () => {
    const { pluginRuntime, plugins, register } = await setup()
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0
    pluginRuntime.watch(
      plugins,
      (p) => {
        runs++
        return p.message.core.getTimeline(timeline)
      },
      receivers
    )
    await receivers.until(1)

    await register('alice')
    await settle()

    expect(runs).toBe(1)
    expect(receivers.received).toHaveLength(1)
  })

  test('message と user を組み合わせて読むと、user の register の後に実行し直す', async () => {
    const { pluginRuntime, plugins, register } = await setup()
    const receivers = recordReceivers<string[]>()
    pluginRuntime.watch(
      plugins,
      async (p) => {
        await p.message.core.getTimeline(timeline)
        return (await p.user.core.getUsers()).map(({ handle }) => handle)
      },
      receivers
    )
    await receivers.until(1)

    await register('alice')
    await receivers.until(2)

    expect(receivers.received).toEqual([{ value: [] }, { value: ['alice'] }])
  })

  test('依存は実行のたびに求め直す。1 回目だけ user を読むと、2 回目の実行の後の register では実行し直さない', async () => {
    const { pluginRuntime, plugins, register } = await setup()
    const receivers = recordReceivers<unknown>()
    let runs = 0
    pluginRuntime.watch(
      plugins,
      (p) => {
        runs++
        return runs === 1
          ? p.user.core.getUsers()
          : p.message.core.getTimeline(timeline)
      },
      receivers
    )
    await receivers.until(1)
    // 1 回目の依存 (user) に当たる
    await register('alice')
    await receivers.until(2)
    expect(runs).toBe(2)

    await register('bob')
    await settle()

    expect(runs).toBe(2)
    expect(receivers.received).toHaveLength(2)
  })
})

/** 外から解決する Promise と、読む関数がそこで待ち始めたことの知らせ */
function createGate() {
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  return {
    /** 読む関数の中で呼ぶ。待ち始めたことを知らせてから待つ */
    async wait() {
      reached.resolve()
      await gate.promise
    },
    reached: reached.promise,
    release: () => gate.resolve(),
  }
}

describe('実行中の変化', () => {
  test('読んだ後に待っている間に依存 (message) が変わると、初めの結果を捨て、実行し直しの結果だけを渡す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const gate = createGate()
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0
    pluginRuntime.watch(
      plugins,
      async (p) => {
        runs++
        const views = await p.message.core.getTimeline(timeline)
        await gate.wait()
        return views
      },
      receivers
    )
    await gate.reached

    await exposed.message.operator.post('hello', [], null)
    gate.release()
    await receivers.until(1)
    await settle()

    expect(runs).toBe(2)
    expect(
      receivers.received.map((r) => 'value' in r && textsOf(r.value))
    ).toEqual([['hello']])
  })

  test('待っている間の変化が依存 (message) に当たらなければ、初めの結果をそのまま渡し、実行し直さない', async () => {
    const { pluginRuntime, plugins, register } = await setup()
    const gate = createGate()
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0
    pluginRuntime.watch(
      plugins,
      async (p) => {
        runs++
        const views = await p.message.core.getTimeline(timeline)
        await gate.wait()
        return views
      },
      receivers
    )
    await gate.reached

    await register('alice')
    gate.release()
    await receivers.until(1)
    await settle()

    expect(runs).toBe(1)
    expect(receivers.received).toEqual([{ value: [] }])
  })
})

describe('取り直しの例外', () => {
  test('読む関数の例外を例外の受け取り手に渡し、例外の前に読んだプラグインの変化で実行し直す', async () => {
    // 別の端末で post を作り、id を先に知る
    const a = await setup()
    const sent: StampedOperation[] = []
    a.pluginRuntime.addEventListener('applied', ({ detail }) => {
      sent.push(...detail.operations)
    })
    await a.exposed.message.operator.post('hello', [], null)
    const [post] = sent
    const messageId = messages.columns.id.as(String(post!.body.messageId))
    const { pluginRuntime, plugins } = await setup()
    const receivers = recordReceivers<MessageView>()
    pluginRuntime.watch(
      plugins,
      async (p) => {
        const message = await p.message.core.getMessage(messageId)
        if (!message) {
          throw new Error(`message ${messageId} is not found`)
        }
        return message
      },
      receivers
    )
    await receivers.until(1)

    await pluginRuntime.applyReceived([post])
    await receivers.until(2)

    expect(receivers.received).toEqual([
      { error: new Error(`message ${messageId} is not found`) },
      { value: expect.objectContaining({ id: messageId, text: 'hello' }) },
    ])
  })
})

describe('取り直しを止める', () => {
  test('止めた後に依存に当たる changed が出ても、読む関数を実行せず、受け取り手を呼ばない', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const receivers = recordReceivers<MessageView[]>()
    let runs = 0
    const stop = pluginRuntime.watch(
      plugins,
      (p) => {
        runs++
        return p.message.core.getTimeline(timeline)
      },
      receivers
    )
    await receivers.until(1)

    stop()
    // 2 回目以降の呼び出しは何もしない
    stop()
    await exposed.message.operator.post('hello', [], null)
    await settle()

    // changed のリスナが残っていれば、ここで実行し直している
    expect(runs).toBe(1)
    expect(receivers.received).toHaveLength(1)
  })

  test('読む関数の実行中に止めると、その実行の結果を渡さない', async () => {
    const { pluginRuntime, plugins } = await setup()
    const gate = createGate()
    const receivers = recordReceivers<MessageView[]>()
    const stop = pluginRuntime.watch(
      plugins,
      async (p) => {
        const views = await p.message.core.getTimeline(timeline)
        await gate.wait()
        return views
      },
      receivers
    )
    await gate.reached

    stop()
    gate.release()
    await settle()

    expect(receivers.received).toEqual([])
  })
})

describe('追跡用の面を使える間', () => {
  test('読む関数の実行が終わった後に、持ち出した追跡用の面の core を呼ぶとエラーになる', async () => {
    const { pluginRuntime, plugins } = await setup()
    const receivers = recordReceivers<void>()
    let leaked: TrackedFace<typeof plugins> | undefined
    pluginRuntime.watch(
      plugins,
      (p) => {
        leaked = p
      },
      receivers
    )
    await receivers.until(1)

    await expect(
      leaked!.message.core.getTimeline(timeline)
    ).rejects.toThrowError(
      'message.core.getTimeline of the tracked face was called after the read function of watch finished'
    )
  })
})

describe('受け取り手の例外', () => {
  test('next が投げても取り直しを続け、投げた例外は queueMicrotask で投げ直す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    // 投げ直した例外を、未処理のエラーにせずに受け取る
    const rethrown: unknown[] = []
    const original = globalThis.queueMicrotask
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => {
      original(() => {
        try {
          callback()
        } catch (error) {
          rethrown.push(error)
        }
      })
    })
    const values: string[][] = []
    const next = Promise.withResolvers<void>()
    pluginRuntime.watch(plugins, (p) => p.message.core.getTimeline(timeline), {
      next(views) {
        values.push(textsOf(views))
        if (values.length === 1) {
          throw new Error('next failed')
        }
        next.resolve()
      },
      error() {},
    })
    await settle()
    expect(rethrown).toEqual([new Error('next failed')])

    await exposed.message.operator.post('hello', [], null)
    await next.promise

    expect(values).toEqual([[], ['hello']])
  })
})

describe('読む関数の中の検索', () => {
  const hasTag: SearchTree = {
    kind: 'plugin',
    name: 'tag',
    query: 'hasTag',
    args: ['a'],
  }
  const all: SearchTree = { connection: 'and', children: [] }
  const idsOf = ({ records }: SearchResult) => records.map(({ id }) => id)

  /** `tree` の検索の ID の並びを追う watch を始める */
  async function watchSearch(tree: SearchTree) {
    const context = await setup()
    const { pluginRuntime, plugins } = context
    const receivers = recordReceivers<string[]>()
    pluginRuntime.watch(
      plugins,
      async (_p, { search }) => idsOf(await search(tree, { limit: 10 })),
      receivers
    )
    await receivers.until(1)
    return { ...context, receivers }
  }

  test('既にある message にタグを付けると、タグの検索を実行し直し、その message を含む結果を渡す', async () => {
    const context = await setup()
    const { pluginRuntime, plugins, exposed } = context
    await exposed.tag.operator.saveTag('a', 'red')
    await exposed.message.operator.post('hello', [], null)
    const [message] = await plugins.message.core.getTimeline(timeline)
    const receivers = recordReceivers<string[]>()
    pluginRuntime.watch(
      plugins,
      async (_p, { search }) => idsOf(await search(hasTag, { limit: 10 })),
      receivers
    )
    await receivers.until(1)

    const tag = (await plugins.tag.core.getTagByName('a'))!
    await exposed.tag.operator.attach(tag.id, message!.id)
    await receivers.until(2)

    expect(receivers.received).toEqual([
      { value: [] },
      { value: [message!.id] },
    ])
  })

  test('葉に出てこないプラグインの変化でも実行し直す', async () => {
    const { receivers, exposed, plugins } = await watchSearch(all)

    await exposed.message.operator.post('hello', [], null)
    await receivers.until(2)

    const [message] = await plugins.message.core.getTimeline(timeline)
    expect(receivers.received).toEqual([
      { value: [] },
      { value: [message!.id] },
    ])
  })

  test('検索の失敗を例外の受け取り手に渡し、その後の変化で実行し直す', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const receivers = recordReceivers<SearchResult>()
    pluginRuntime.watch(
      plugins,
      // 日時として読めない文字列は、NaN になって文の値にできない
      (_p, { search }) =>
        search(
          {
            kind: 'index',
            name: 'searchable',
            query: 'createdAt',
            args: ['not a date'],
          },
          { limit: 10 }
        ),
      receivers
    )
    await receivers.until(1)
    expect(receivers.received).toEqual([{ error: expect.any(Error) }])

    await exposed.message.operator.post('hello', [], null)
    await receivers.until(2)
  })

  test('検索しなければ、読んだプラグインに当たらない変化では実行し直さない', async () => {
    const { pluginRuntime, plugins, exposed } = await setup()
    const receivers = recordReceivers<unknown>()
    pluginRuntime.watch(plugins, (p) => p.tag.core.getTagByName('a'), receivers)
    await receivers.until(1)

    await exposed.message.operator.post('hello', [], null)
    await settle()

    expect(receivers.received).toHaveLength(1)
  })

  test('読む関数の実行が終わった後に、持ち出した search を呼ぶとエラーになる', async () => {
    const { pluginRuntime, plugins } = await setup()
    const receivers = recordReceivers<void>()
    let leaked: WatchSearch | undefined
    pluginRuntime.watch(
      plugins,
      (_p, search) => {
        leaked = search
      },
      receivers
    )
    await receivers.until(1)

    await expect(leaked!.search(all, { limit: 1 })).rejects.toThrowError(
      'search was called after the read function of watch finished'
    )
  })
})

describe('実行中の検索の打ち切り', () => {
  /** 検索が打ち切りの信号を受け取るまで決着しない、作り物の読み取り元。`changed` で変化を知らせる */
  function fakeSource() {
    const signals: AbortSignal[] = []
    let listener: ((plugins: string[]) => void) | undefined
    let unsubscribed = false
    const source: WatchSource = {
      callCore: async () => undefined,
      getDependencies: (plugin) => [plugin],
      search: (_tree, _page, signal) => {
        signals.push(signal!)
        return new Promise((_resolve, reject) =>
          signal!.addEventListener('abort', () => reject(signal!.reason))
        )
      },
      getPluginNames: () => ['message', 'tag'],
      subscribeChanged: (receive) => {
        listener = receive
        return () => {
          unsubscribed = true
        }
      },
    }
    return {
      source,
      signals,
      changed: (plugins: string[]) => listener?.(plugins),
      unsubscribed: () => unsubscribed,
    }
  }
  const all: SearchTree = { connection: 'and', children: [] }

  test('検索中に変化が出ると、その検索を打ち切って実行し直す', async () => {
    const fake = fakeSource()
    const receivers = recordReceivers<unknown>()
    watchReads(
      fake.source,
      {},
      async (_face, { search }) => await search(all, { limit: 10 }),
      receivers
    )
    expect(fake.signals).toHaveLength(1)
    fake.changed(['message'])
    expect(fake.signals[0]!.aborted).toBe(true)
    await settle()
    // 打ち切った実行の例外は渡さず、実行し直した検索が始まっている
    expect(receivers.received).toStrictEqual([])
    expect(fake.signals).toHaveLength(2)
    expect(fake.signals[1]!.aborted).toBe(false)
  })

  test('止めると、実行中の検索を打ち切る', () => {
    const fake = fakeSource()
    const stop = watchReads(
      fake.source,
      {},
      async (_face, { search }) => await search(all, { limit: 10 }),
      recordReceivers<unknown>()
    )
    stop()
    expect(fake.signals[0]!.aborted).toBe(true)
    expect(fake.unsubscribed()).toBe(true)
  })

  test('検索していない実行は、変化で打ち切る信号を出さない', async () => {
    const fake = fakeSource()
    const gate = Promise.withResolvers<void>()
    watchReads(
      fake.source,
      {},
      async (_face, { search }) => {
        await gate.promise
        return await search(all, { limit: 10 })
      },
      recordReceivers<unknown>()
    )
    fake.changed(['message'])
    gate.resolve()
    await settle()
    expect(fake.signals).toHaveLength(1)
    expect(fake.signals[0]!.aborted).toBe(false)
  })
})
