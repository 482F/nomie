import { assertIsNotAny } from '@my/util/type/test.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  installTerminal,
  provideWorkspaceId,
  useTerminal,
  useWorkspace,
  type WorkspaceState,
} from '@nomie/client-web/src/workspace/use-workspace.ts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  defineComponent,
  h,
  nextTick,
  ref,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'
import {
  firstCreatedActorId,
  setupFileTerminal,
  setupTerminal,
  unreachableSettings,
} from '../../helper/terminal.ts'
import { mountComponent } from '../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function setup() {
  const setup = await setupTerminal()
  disposes.push(setup.dispose)
  return setup
}

const tagDefs = { tag: tagPluginDef }
type TagState = WorkspaceState<typeof tagDefs>

/** 識別子を provide した部品の子で `useWorkspace(defs)` を呼び、状態の ref を返す */
function mountWorkspace<const Defs extends Parameters<typeof useWorkspace>[0]>(
  terminal: ConnectedTerminal | null,
  id: MaybeRefOrGetter<string | null>,
  defs: Defs
) {
  let state: Readonly<ShallowRef<WorkspaceState<Defs>>> | undefined
  const Child = defineComponent({
    setup() {
      state = useWorkspace(defs)
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideWorkspaceId(id)
      return () => h(Child)
    },
  })
  const mounted = mountComponent(Parent, (app) => {
    if (terminal) {
      installTerminal(app, terminal)
    }
  })
  disposes.push(mounted.unmount)
  return {
    ...mounted,
    get state() {
      return state!
    },
  }
}

describe('端末の層を Vue のアプリに渡す', () => {
  test('端末の層を渡していないアプリで、識別子を provide した部品の子が useWorkspace を呼ぶと、例外を投げる', () => {
    const { errors } = mountWorkspace(null, 'a', tagDefs)
    expect(errors).toMatchObject([
      { message: 'the terminal is not installed in the app' },
    ])
  })

  test('useTerminal は、アプリに渡した端末の層を返し、渡していなければ例外を投げる', async () => {
    const { terminal } = await setup()
    let used: ConnectedTerminal | undefined
    const Root = defineComponent({
      setup() {
        used = useTerminal()
        return () => null
      },
    })
    const installed = mountComponent(Root, (app) =>
      installTerminal(app, terminal)
    )
    disposes.push(installed.unmount)
    expect(used).toBe(terminal)

    const missing = mountComponent(Root)
    disposes.push(missing.unmount)
    expect(missing.errors).toMatchObject([
      { message: 'the terminal is not installed in the app' },
    ])
  })
})

describe('今のワークスペースの識別子を部品の木に渡す', () => {
  test('入れ子にすると、最も近い provide の識別子を使う', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), tagDefs)
    const b = await terminal.open(unreachableSettings(), tagDefs)
    const states: Record<string, Readonly<ShallowRef<TagState>>> = {}
    const Leaf = defineComponent({
      props: { name: { type: String, required: true } },
      setup(props) {
        states[props.name] = useWorkspace(tagDefs)
        return () => null
      },
    })
    const Middle = defineComponent({
      setup() {
        provideWorkspaceId(b.handle.id)
        return () => h(Leaf, { name: 'inner' })
      },
    })
    const Root = defineComponent({
      setup() {
        provideWorkspaceId(a.handle.id)
        return () => [h(Leaf, { name: 'outer' }), h(Middle)]
      },
    })
    const mounted = mountComponent(Root, (app) =>
      installTerminal(app, terminal)
    )
    disposes.push(mounted.unmount)

    expect(mounted.errors).toEqual([])
    expect(states.outer?.value).toMatchObject({
      status: 'ready',
      id: a.handle.id,
    })
    expect(states.inner?.value).toMatchObject({
      status: 'ready',
      id: b.handle.id,
    })
  })

  test('識別子を provide していない部品が useWorkspace を呼ぶと、例外を投げる', async () => {
    const { terminal } = await setup()
    const Root = defineComponent({
      setup() {
        useWorkspace(tagDefs)
        return () => null
      },
    })
    const mounted = mountComponent(Root, (app) =>
      installTerminal(app, terminal)
    )
    disposes.push(mounted.unmount)
    expect(mounted.errors).toMatchObject([
      { message: 'no workspace id is provided to this component' },
    ])
  })

  test.for([
    ['provide してから useWorkspace', ['provide', 'use']],
    ['useWorkspace してから provide', ['use', 'provide']],
  ] as const)(
    '同じ部品で provideWorkspaceId と useWorkspace を呼ぶと、例外を投げる (%s)',
    async ([, order]) => {
      const { terminal } = await setup()
      const a = await terminal.open(unreachableSettings(), tagDefs)
      const b = await terminal.open(unreachableSettings(), tagDefs)
      let state: Readonly<ShallowRef<TagState>> | undefined
      const Child = defineComponent({
        setup() {
          for (const step of order) {
            if (step === 'provide') {
              provideWorkspaceId(b.handle.id)
            } else {
              state = useWorkspace(tagDefs)
            }
          }
          return () => null
        },
      })
      const Root = defineComponent({
        setup() {
          provideWorkspaceId(a.handle.id)
          return () => h(Child)
        },
      })
      const mounted = mountComponent(Root, (app) =>
        installTerminal(app, terminal)
      )
      disposes.push(mounted.unmount)

      expect(mounted.errors).toHaveLength(1)
      expect(String(mounted.errors[0])).toMatch(
        /cannot be called in a component that calls/
      )
      // 外側のワークスペースの公開面を、例外の前に受け取っていても使われない (部品は作られない)
      void state
    }
  )
})

describe('識別子から公開面を得る', () => {
  test('開いたワークスペースの識別子で、tag の公開面を使える', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)

    const { state, errors } = mountWorkspace(terminal, handle.id, tagDefs)

    expect(errors).toEqual([])
    const current = state.value
    expect(current.status).toBe('ready')
    if (current.status !== 'ready') {
      return
    }
    assertIsNotAny(current.plugins.tag.core.getTagByName).is<
      (name: string) => Promise<{ name: string; color: string } | null>
    >()
    // @ts-expect-error -- 定義の組に無いキーの公開面は無い
    void current.plugins.message
    expect(current.handle).toBe(handle)
    await current.plugins.tag.operator.saveTag('todo', 'red')
    expect(await current.plugins.tag.core.getTagByName('todo')).toMatchObject({
      name: 'todo',
      color: 'red',
    })
  })

  test('読み込んでいない定義の組では、unavailable になる', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)

    const { state } = mountWorkspace(terminal, handle.id, {
      message: messagePluginDef,
    })

    expect(state.value).toEqual({
      status: 'unavailable',
      id: handle.id,
      handle,
    })
  })

  test('開けなかった項目では、一覧の項目の理由を持つ failed になる', async () => {
    const setupped = await setupFileTerminal()
    disposes.push(setupped.dispose)
    const { handle } = await setupped.terminal.open(
      unreachableSettings(),
      tagDefs
    )
    const actorId = firstCreatedActorId(setupped.storage)
    await setupped.host().close()
    await setupped.storage.deleteWorkspaceDb(actorId)
    const restarted = await setupped.restart()

    const { state } = mountWorkspace(restarted, handle.id, tagDefs)

    expect(state.value).toEqual({
      status: 'failed',
      id: handle.id,
      reason: { kind: 'missing' },
    })
  })

  test('識別子が null なら none、一覧に無い識別子なら notFound になる', async () => {
    const { terminal } = await setup()

    expect(mountWorkspace(terminal, null, tagDefs).state.value).toEqual({
      status: 'none',
    })
    expect(mountWorkspace(terminal, 'unknown', tagDefs).state.value).toEqual({
      status: 'notFound',
      id: 'unknown',
    })
  })
})

describe('状態を求め直す', () => {
  test('端末の層でワークスペースを外すと、notFound になる', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const { state } = mountWorkspace(terminal, handle.id, tagDefs)
    expect(state.value.status).toBe('ready')

    await terminal.remove(handle.id)

    expect(state.value).toEqual({ status: 'notFound', id: handle.id })
  })

  test('一覧に後から加わった識別子は、notFound から ready になる', async () => {
    const { terminal, connectAnother } = await setup()
    const another = await connectAnother()
    const id = ref<string | null>(null)
    const { state } = mountWorkspace(another, id, tagDefs)

    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    id.value = handle.id
    // 別の通り道には、開いたことの知らせが非同期に届く
    expect(state.value.status).toBe('notFound')

    await vi.waitFor(() => expect(state.value.status).toBe('ready'))
    expect(state.value).toMatchObject({ id: handle.id })
  })

  test('識別子の ref を変えると、そのワークスペースの状態になる', async () => {
    const { terminal } = await setup()
    const a = await terminal.open(unreachableSettings(), tagDefs)
    const b = await terminal.open(unreachableSettings(), tagDefs)
    const id = ref<string | null>(a.handle.id)
    const { state } = mountWorkspace(terminal, id, tagDefs)
    expect(state.value).toMatchObject({ status: 'ready', id: a.handle.id })

    id.value = b.handle.id

    expect(state.value).toMatchObject({ status: 'ready', id: b.handle.id })
    expect(state.value.status === 'ready' && state.value.handle).toBe(b.handle)
  })

  test.for(['close', 'end'] as const)(
    '本体の端末の層が閉じると (%s)、terminalClosed になる',
    async (how) => {
      const { terminal, host, end } = await setup()
      const { handle } = await terminal.open(unreachableSettings(), tagDefs)
      const { state } = mountWorkspace(terminal, handle.id, tagDefs)
      const closed = new Promise<void>((resolve) => {
        terminal.addEventListener('closed', () => resolve())
      })

      if (how === 'close') {
        await host().close()
      } else {
        await end()
      }
      await closed

      expect(state.value).toEqual({ status: 'terminalClosed' })
    }
  )

  test('部品が外れると、端末の層に足したリスナを外し、状態は変わらない', async () => {
    const { terminal } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    let added = 0
    let aborted = 0
    const counted: ConnectedTerminal = {
      ...terminal,
      addEventListener: ((
        ...args: Parameters<typeof terminal.addEventListener>
      ) => {
        added++
        const listener = terminal.addEventListener(...args)
        return {
          ...listener,
          abort() {
            aborted++
            listener.abort()
          },
        }
      }) as typeof terminal.addEventListener,
    }
    const { state, unmount } = mountWorkspace(counted, handle.id, tagDefs)
    expect(added).toBeGreaterThan(0)
    const before = state.value

    unmount()
    await terminal.remove(handle.id)

    expect(aborted).toBe(added)
    expect(state.value).toBe(before)
  })

  test('本体の端末の層が閉じるとき、同期的な watch にも途中の状態 (notFound) が見えない', async () => {
    const { terminal, host } = await setup()
    const { handle } = await terminal.open(unreachableSettings(), tagDefs)
    const { state } = mountWorkspace(terminal, handle.id, tagDefs)
    const seen: string[] = []
    watch(state, (value) => seen.push(value.status), { flush: 'sync' })
    const closed = new Promise<void>((resolve) => {
      terminal.addEventListener('closed', () => resolve())
    })

    await host().close()
    await closed
    await nextTick()

    expect(seen).toEqual(['terminalClosed'])
  })
})
