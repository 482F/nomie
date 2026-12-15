import type {
  ConnectionState,
  OpenFailure,
} from '@nomie/client-core/terminal-channel/type.ts'
import type {
  ConnectedTerminal,
  PluginDefs,
  Selected,
  WorkspaceEntry,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import {
  getCurrentInstance,
  inject,
  onScopeDispose,
  provide,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type InjectionKey,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'

/*
 * 画面の部品が、端末の層と今のワークスペースを使う口 (architecture.md の「DI と Vue」)。
 * provide/inject で渡すのは、つないだ端末の層 (外枠が 1 回だけ渡す) と、今のワークスペースの識別子だけ。
 * ワークスペースごとに変わるもの (ハンドル・公開面) は provide せず、部品が識別子から `useWorkspace` で得る
 */

const terminalKey: InjectionKey<ConnectedTerminal> = Symbol('terminal')
const workspaceIdKey: InjectionKey<MaybeRefOrGetter<string | null>> =
  Symbol('workspaceId')

/** `provideWorkspaceId` を呼んだ部品と、`useWorkspace` を呼んだ部品 (同じ部品で両方を呼ぶと、呼んだ順によらず例外にするため) */
const providers = new WeakSet<object>()
const users = new WeakSet<object>()

/** 部品の setup の中で呼んだことを確かめ、その部品を返す */
function currentComponent(name: string) {
  const instance = getCurrentInstance()
  if (!instance) {
    throw new Error(`${name} must be called in the setup of a component`)
  }
  return instance
}

/**
 * つないだ後の画面の側の端末の層を、この部品より下の木に渡す (部品の setup で呼ぶ。外枠がつないだ後に 1 回だけ呼ぶ)。
 * 渡す口はこれだけ (アプリにも部品にも渡せると、どちらが勝つかを考えることになる)
 */
export function provideTerminal(terminal: ConnectedTerminal) {
  currentComponent('provideTerminal')
  provide(terminalKey, terminal)
}

/** 上の木に渡した端末の層。渡していなければ例外 */
export function useTerminal(): ConnectedTerminal {
  const terminal = inject(terminalKey, undefined)
  if (!terminal) {
    throw new Error('no terminal is provided to this component')
  }
  return terminal
}

/**
 * 端末の層の一覧 (登録した順) を、読み取り専用の浅い ref で返す。一覧の変化と端末の層が閉じたことで求め直し、
 * 部品が外れたら端末の層のリスナを外す
 */
export function useEntries(): Readonly<ShallowRef<WorkspaceEntry[]>> {
  const terminal = useTerminal()
  const entries = shallowRef(terminal.list())
  const update = () => {
    entries.value = terminal.list()
  }
  const listeners = [
    terminal.addEventListener('changed', update),
    terminal.addEventListener('closed', update),
  ]
  onScopeDispose(() => {
    for (const { abort } of listeners) {
      abort()
    }
  })
  return shallowReadonly(entries)
}

/** ハンドルのログイン中のユーザと接続の状態。ハンドルが null なら、どちらも null */
export type HandleStatus = {
  user: string | null
  connection: ConnectionState | null
}

/**
 * ハンドル (値・ref・getter。null 可) のログイン中のユーザと接続の状態を、読み取り専用の浅い ref で返す。
 * ハンドルの `userChanged`・`connectionChanged` で更新し、渡したハンドルが替わったらリスナを付け替え、部品が外れたら外す
 */
export function useHandleStatus(
  handle: MaybeRefOrGetter<WorkspaceHandle | null>
): Readonly<ShallowRef<HandleStatus>> {
  const read = (current: WorkspaceHandle | null): HandleStatus =>
    current
      ? { user: current.getUser(), connection: current.getConnection() }
      : { user: null, connection: null }
  const status = shallowRef(read(toValue(handle)))
  let listeners: { abort: () => void }[] = []
  const detach = () => {
    for (const { abort } of listeners) {
      abort()
    }
    listeners = []
  }
  watch(
    () => toValue(handle),
    (current) => {
      detach()
      status.value = read(current)
      if (!current) {
        return
      }
      const update = () => {
        status.value = read(current)
      }
      listeners = [
        current.addEventListener('userChanged', update),
        current.addEventListener('connectionChanged', update),
      ]
    },
    { immediate: true, flush: 'sync' }
  )
  onScopeDispose(detach)
  return shallowReadonly(status)
}

/**
 * 今のワークスペースの識別子 (null は今のワークスペースが無いこと) を、この部品より下の木に渡す。値・ref・getter を受け付け、変化に追従する。
 * 入れ子にしたときは、最も近い provide の値が使われる。
 * `useWorkspace` を呼んだ部品自身で呼ぶと例外 (その部品の `useWorkspace` は、自分で渡した識別子でなく外側の識別子を読むため)
 */
export function provideWorkspaceId(id: MaybeRefOrGetter<string | null>) {
  const component = currentComponent('provideWorkspaceId')
  if (users.has(component)) {
    throw new Error(
      'provideWorkspaceId cannot be called in a component that calls useWorkspace (it would read the outer workspace)'
    )
  }
  providers.add(component)
  provide(workspaceIdKey, id)
}

/** `useWorkspace` の状態。`status` で分ける */
export type WorkspaceState<Defs extends PluginDefs> =
  /** 端末の層が閉じた (他のどの状態よりも先に決まる) */
  | { status: 'terminalClosed' }
  /** 識別子が null (今のワークスペースが無い) */
  | { status: 'none' }
  /** 一覧に識別子の項目が無い (外した、または来ていない) */
  | { status: 'notFound'; id: string }
  /** 開けなかった項目 */
  | { status: 'failed'; id: string; reason: OpenFailure }
  /** 開いた項目で、定義の組を読み込んでいない */
  | { status: 'unavailable'; id: string; handle: WorkspaceHandle }
  /** 開いた項目で、定義の組の公開面と `watch` を使える */
  | ({ status: 'ready'; id: string; handle: WorkspaceHandle } & Selected<Defs>)

/** 2 つの状態の、プロパティの組と各プロパティの値が同じか */
function isSameState(a: object, b: object) {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) =>
      Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key]
      )
    )
  )
}

/**
 * inject した識別子と端末の層から、定義の組 (呼んだ時点のもので固定する) の状態を、読み取り専用の浅い ref で返す
 * (ハンドルと公開面を Vue の proxy で包まない)。
 * 端末の層の一覧の変化 (その識別子のもの)・端末の層が閉じたこと・識別子の変化で求め直し、部品が外れたら端末の層のリスナを外す。
 * 識別子を provide していない部品と、`provideWorkspaceId` を呼んだ部品自身で呼ぶと例外
 */
export function useWorkspace<const Defs extends PluginDefs>(
  defs: Defs
): Readonly<ShallowRef<WorkspaceState<Defs>>> {
  const component = currentComponent('useWorkspace')
  if (providers.has(component)) {
    throw new Error(
      'useWorkspace cannot be called in a component that calls provideWorkspaceId (it would read the outer workspace)'
    )
  }
  users.add(component)
  // provide していなければ undefined (provide する値は undefined にならない。null は「今のワークスペースが無い」)
  const provided = inject(workspaceIdKey, undefined)
  if (provided === undefined) {
    throw new Error('no workspace id is provided to this component')
  }
  const id: MaybeRefOrGetter<string | null> = provided
  const terminal = useTerminal()

  function compute(): WorkspaceState<Defs> {
    if (terminal.isClosed()) {
      return { status: 'terminalClosed' }
    }
    const current = toValue(id)
    if (current === null) {
      return { status: 'none' }
    }
    const entry = terminal.list().find((e) => e.id === current)
    if (!entry) {
      return { status: 'notFound', id: current }
    }
    if (entry.status === 'failed') {
      return { status: 'failed', id: current, reason: entry.reason }
    }
    // 一覧に残る開いた項目のハンドルは閉じていない (閉じる前に一覧から除かれる) ので、WorkspaceClosedError は捕まえない
    const selected = entry.handle.select(defs)
    if (!selected) {
      return { status: 'unavailable', id: current, handle: entry.handle }
    }
    return { status: 'ready', id: current, handle: entry.handle, ...selected }
  }

  const state = shallowRef(compute())
  /** 求め直し、前と変わっていれば (どこかのプロパティが同じ値でなければ) 状態を替える (同じ状態で watch を走らせない) */
  const update = () => {
    const next = compute()
    if (!isSameState(state.value, next)) {
      state.value = next
    }
  }
  watch(() => toValue(id), update, {
    flush: 'sync',
  })
  const listeners = [
    terminal.addEventListener('changed', ({ detail }) => {
      if (detail.id === toValue(id)) {
        update()
      }
    }),
    terminal.addEventListener('closed', update),
  ]
  onScopeDispose(() => {
    for (const { abort } of listeners) {
      abort()
    }
  })
  return shallowReadonly(state)
}
