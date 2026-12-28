import type {
  LoadedPluginOf,
  TrackedFace,
} from '@nomie/client-core/plugin/type.ts'
import type {
  HandleBlobs,
  PluginDefs,
  SearchPage,
  SearchResult,
  SearchTree,
  Selected,
  WatchSearch,
} from '@nomie/client-core/terminal-channel/connect.ts'
import {
  computed,
  onScopeDispose,
  shallowReadonly,
  shallowRef,
  watch,
  type Component,
  type ComputedRef,
  type ShallowRef,
} from 'vue'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import type { RecordTable } from '../shell/record-types.ts'
import {
  recordLocation,
  screenLocation,
  type ScreenTarget,
} from '../shell/url.ts'
import { useHandleStatus, useWorkspace } from '../workspace/use-workspace.ts'

/*
 * UI プラグイン (architecture.md の「UI 側のプラグインと描画用プラグイン」)。
 * `defineUi()` で、名前・使う core のプラグインの組・画面と画面ごとの URL の引数を宣言する (小さなファイルに置く)。
 * 画面の部品は、その宣言の composable (`usePlugins`・`useWatch`・`useParams`・`useCurrentUser`) で今のワークスペースの型付きの公開面を受け取る。
 * composable は、inject した今のワークスペースの識別子から `useWorkspace` で引き、識別子やハンドルの替わりに追従する
 * (ハンドルや公開面を provide しない。architecture.md の「DI と Vue」)。
 * 部品は宣言を import し、宣言は部品を import しない (部品を結びつけるのは `implement`)
 */

/** 画面の宣言。`params` は URL の query の名前 (値は文字列) */
export type ScreenDecl = { readonly params: readonly string[] }
export type ScreenDecls = { readonly [screen in string]: ScreenDecl }

/** 画面の URL の引数 (宣言した名前ごとの文字列。URL に無ければ空文字列) */
export type ScreenParams<Decl extends ScreenDecl> = {
  [key in Decl['params'][number]]: string
}

/** `useWatch` の状態。始め直しの間は前の結果を残す (読み込み中に戻さない) */
export type WatchState<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; error: unknown }

/** 定義の組の追跡用の面 (`useWatch` の読む関数が受け取る) */
export type Tracked<Defs extends PluginDefs> = TrackedFace<{
  [key in keyof Defs]: LoadedPluginOf<Defs[key]>
}>

/**
 * 読むたびに今の状態から求める値 (読んだ部品と watch は、元の状態の変化に追従する)。
 * 求めるときに例外を投げることがあるので computed にしない (Vue の computed は、getter が投げた後に読み直すと例外を投げずに undefined を返す)
 */
export type LiveValue<T> = { readonly value: T }

/** 今のワークスペースが読み込み済みでないときに、`usePlugins` の値や `useWatch` が出す例外 */
export class WorkspaceNotReadyError extends Error {
  readonly ui: string
  readonly status: string
  constructor(ui: string, status: string) {
    super(`the workspace of the UI plugin ${ui} is not ready: ${status}`)
    this.name = 'WorkspaceNotReadyError'
    this.ui = ui
    this.status = status
  }
}

/** UI プラグインの宣言 (`defineUi()...define()` の結果) */
export type UiDefinition<
  Name extends string,
  Defs extends PluginDefs,
  Screens extends ScreenDecls,
> = {
  readonly name: Name
  readonly plugins: Defs
  readonly screens: Screens
  /** 画面の行き先 (外枠の url.ts が route にする)。画面の名前と引数の名前は宣言したものだけ */
  target<S extends keyof Screens & string>(
    screen: S,
    params: ScreenParams<Screens[S]>
  ): ScreenTarget
  /** 今のワークスペースの、宣言した組の公開面 (operator・can・core)。読んだ時点で読み込み済みでなければ例外 */
  usePlugins(): LiveValue<Selected<Defs>['plugins']>
  /**
   * 読む関数をすぐに実行し、依存に当たる変化で実行し直す (ハンドルの `watch`)。部品が外れたら止める。
   * 読む関数の最後の引数の `search` で検索すれば、結果に関わる変化でも実行し直す。
   * ハンドルか `source` (Vue の getter) の値が変わるたびに止めて始め直す (前の結果は次の結果が来るまで残す)
   */
  useWatch<T>(
    fn: (p: Tracked<Defs>, search: WatchSearch) => Promise<T>
  ): Readonly<ShallowRef<WatchState<T>>>
  useWatch<A, T>(
    source: () => A,
    fn: (p: Tracked<Defs>, args: A, search: WatchSearch) => Promise<T>
  ): Readonly<ShallowRef<WatchState<T>>>
  /** 今のワークスペースの検索 (ハンドルの `search`)。読んだ時点で読み込み済みでなければ例外。結果を追うなら `useWatch` の中で検索する */
  useSearch(): LiveValue<
    (tree: SearchTree, page: SearchPage) => Promise<SearchResult>
  >
  /**
   * 今のワークスペースの中身 (blob) の口 (ハンドルの `blobs`。ファイルを入れて番号を得る `import`、中身を読む `open`、この端末での状態の `states` など)。
   * 読んだ時点で読み込み済みでなければ例外
   */
  useBlobs(): LiveValue<HandleBlobs>
  /** 今の URL の、画面の引数。今の route がこの UI プラグインのこの画面でなければ例外 */
  useParams<S extends keyof Screens & string>(
    screen: S
  ): LiveValue<ScreenParams<Screens[S]>>
  /** 今のワークスペースのログイン中のユーザ (ログインしていないか、開いていなければ null) */
  useCurrentUser(): ComputedRef<string | null>
  /**
   * 今の route のワークスペース (サーバの区間と名前) の中の行き先を作る口。部品は返した route を `RouterLink` の `to` に渡す。
   * 識別子を上書きした部品 (横断検索の結果の 1 件など) の中では route のワークスペースと違いうるので使わない (考え直す条件: 横断検索の画面を作るとき)
   */
  useLink(): WorkspaceLink
  /** 画面ごとの部品を結びつけ、外枠に登録する UI プラグインにする */
  implement(components: { [key in keyof Screens]: Component }): UiPlugin
}

/** 今の route のワークスペースの中の行き先 */
export type WorkspaceLink = {
  /** 画面の route */
  screen(target: ScreenTarget): RouteLocationRaw
  /** 1 件へのリンク `r/<type>/<id>` の route */
  record(table: RecordTable, id: string): RouteLocationRaw
}

/** 外枠に登録する UI プラグイン (宣言の型引数を消した形。外枠は名前・組・画面の部品だけを使う) */
export type UiPlugin = {
  readonly name: string
  readonly plugins: PluginDefs
  readonly components: { readonly [screen in string]: Component }
}

/** UI プラグインの宣言を始める */
export function defineUi() {
  return {
    name<const Name extends string>(name: Name) {
      return {
        plugins<const Defs extends PluginDefs>(plugins: Defs) {
          return {
            screens<const Screens extends ScreenDecls>(screens: Screens) {
              return {
                define: () => createDefinition(name, plugins, screens),
              }
            },
          }
        },
      }
    },
  }
}

/** route の query の値の最初の文字列 (無ければ空文字列) */
function firstString(value: unknown): string {
  const first: unknown = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' ? first : ''
}

function createDefinition<
  Name extends string,
  Defs extends PluginDefs,
  Screens extends ScreenDecls,
>(
  name: Name,
  plugins: Defs,
  screens: Screens
): UiDefinition<Name, Defs, Screens> {
  function useWatch<A, T>(
    ...args:
      | [fn: (p: Tracked<Defs>, search: WatchSearch) => Promise<T>]
      | [
          source: () => A,
          fn: (p: Tracked<Defs>, args: A, search: WatchSearch) => Promise<T>,
        ]
  ): Readonly<ShallowRef<WatchState<T>>> {
    const workspace = useWorkspace(plugins)
    const source: () => A | undefined =
      args.length === 1 ? () => undefined : args[0]
    const read = (
      p: Tracked<Defs>,
      value: A | undefined,
      search: WatchSearch
    ) =>
      args.length === 1 ? args[0](p, search) : args[1](p, value as A, search)
    const state = shallowRef<WatchState<T>>({ status: 'loading' })
    let stop: (() => void) | null = null
    const halt = () => {
      stop?.()
      stop = null
    }
    watch(
      [() => workspace.value, source] as const,
      ([current, value]) => {
        halt()
        if (current.status !== 'ready') {
          state.value = {
            status: 'error',
            error: new WorkspaceNotReadyError(name, current.status),
          }
          return
        }
        try {
          stop = current.watch((p, search) => read(p, value, search), {
            next: (result) => {
              state.value = { status: 'ready', value: result }
            },
            error: (error) => {
              state.value = { status: 'error', error }
            },
          })
        } catch (error) {
          // 閉じたワークスペース (WorkspaceClosedError)
          state.value = { status: 'error', error }
        }
      },
      { immediate: true }
    )
    onScopeDispose(halt)
    return shallowReadonly(state)
  }

  /** 今のワークスペースの読み込み済みの状態。読んだ時点で読み込み済みでなければ例外 */
  function useReady() {
    const workspace = useWorkspace(plugins)
    return {
      get value() {
        const current = workspace.value
        if (current.status !== 'ready') {
          throw new WorkspaceNotReadyError(name, current.status)
        }
        return current
      },
    }
  }

  const definition: UiDefinition<Name, Defs, Screens> = {
    name,
    plugins,
    screens,
    target(screen, params) {
      // URL に無い引数は useParams が空文字列として読むので、空の引数は query に入れない
      const query: { [key in string]: string } = {}
      for (const [key, value] of Object.entries<string>(params)) {
        if (value !== '') {
          query[key] = value
        }
      }
      return { ui: name, screen, query }
    },
    usePlugins() {
      const ready = useReady()
      return {
        get value() {
          return ready.value.plugins
        },
      }
    },
    useSearch() {
      const ready = useReady()
      return {
        get value() {
          return ready.value.handle.search
        },
      }
    },
    useBlobs() {
      const ready = useReady()
      return {
        get value() {
          return ready.value.handle.blobs
        },
      }
    },
    useWatch,
    useParams(screen) {
      const route = useRoute()
      const decl = screens[screen]
      if (!decl) {
        throw new Error(`the UI plugin ${name} has no screen ${screen}`)
      }
      return {
        get value() {
          if (
            route.params['ui'] !== name ||
            route.params['screen'] !== screen
          ) {
            throw new Error(
              `the current route is not the screen ${screen} of the UI plugin ${name}`
            )
          }
          const values: { [key in string]: string } = {}
          for (const key of decl.params) {
            values[key] = firstString(route.query[key])
          }
          // 宣言の params の名前ごとに入れたので、ScreenParams の形になっている (Object の型は名前を持たない)
          return values as ScreenParams<Screens[typeof screen]>
        },
      }
    },
    useCurrentUser() {
      const workspace = useWorkspace(plugins)
      const status = useHandleStatus(() =>
        'handle' in workspace.value ? workspace.value.handle : null
      )
      return computed(() => status.value.user)
    },
    useLink() {
      const route = useRoute()
      const address = () => ({
        server: String(route.params['server']),
        ws: String(route.params['ws']),
      })
      return {
        screen(target) {
          const { server, ws } = address()
          return screenLocation(server, ws, target)
        },
        record(table, id) {
          const { server, ws } = address()
          return recordLocation(server, ws, table.name, id)
        },
      }
    },
    implement(components) {
      return { name, plugins, components }
    },
  }
  return definition
}
