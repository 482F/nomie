import type { SenderListing } from '../workspace.ts'
import type { DropIntakeEvents } from '../drop-intake.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import {
  fromFailure,
  TerminalClosedError,
  TerminalSetupFailedError,
  WorkspaceClosedError,
} from '../errors.ts'
import { describePluginFormat, isSamePluginFormat } from '../plugin-format.ts'
import type {
  ExposedDevice,
  ExposedDeviceReads,
  ExposedFace,
  JsonValue,
  LoadedPluginOf,
  PluginDefinition,
  StampedOperation,
  TrackedFace,
} from '../plugin/type.ts'
import type { SearchPage, SearchResult, SearchTree } from '../search.ts'
import { watchReads, type WatchReceivers, type WatchSearch } from '../watch.ts'
import type { LocalConnectInput } from '../local-workspace.ts'
import type { LoadedPluginInfo } from '../workspace.ts'
import type { DeviceLocalEntry } from '../device/device-local.ts'
import type { FiringScope } from '../firing/type.ts'
import {
  createHandleBlobs,
  type BlobRequester,
  type BlobsEvents,
} from './blobs.ts'
import {
  assertJsonArgs,
  assertJsonValue,
  decodeMessage,
  encodeMessage,
} from './message.ts'
import type {
  ConnectionChange,
  ConnectionSettings,
  ConnectionState,
  EntryState,
  ErrorSummary,
  HandleState,
  HostMessage,
  Notification,
  OpenFailure,
  Request,
  RingingItem,
  TerminalPort,
  SecretStoreState,
} from './type.ts'

/** プラグインの定義の組 (キー → 定義) */
export type PluginDefs = { readonly [key in string]: PluginDefinition<any> }

/** 定義の組の公開面と、その組の追跡用の面で読む `watch` */
export type Selected<Defs extends PluginDefs> = {
  /** 定義の組のキーごとの公開面 (operator・can・core・device)。どの関数も Promise を返す */
  plugins: {
    [key in keyof Defs]: ExposedFace<LoadedPluginOf<Defs[key]>> & {
      /** 端末の部分の関数。ワークスペースのデータは変えず、この端末だけに効く */
      device: ExposedDevice<LoadedPluginOf<Defs[key]>>
    }
  }
  /**
   * 読む関数をすぐに実行し、依存に当たる変化で実行し直す (change-notification の `watch`)。止める関数を返す。
   * 閉じたワークスペースでは `WorkspaceClosedError` を投げる
   */
  watch: <T>(
    fn: (
      p: {
        [key in keyof Defs]: TrackedFace<{
          [key in keyof Defs]: LoadedPluginOf<Defs[key]>
        }>[key] & {
          /** 端末の部分の読むだけの関数 (`reads`)。呼んだら、端末固有の設定の変化でも実行し直す */
          device: ExposedDeviceReads<LoadedPluginOf<Defs[key]>>
        }
      },
      search: WatchSearch
    ) => Promisable<T>,
    receivers: WatchReceivers<T>
  ) => () => void
}

/** 画面の側が使う、検索の型 (実行器の module は本体のものなので、ここから渡す) */
export type {
  SearchCursor,
  SearchPage,
  SearchRecord,
  SearchResult,
  SearchTree,
} from '../search.ts'
export type { WatchSearch } from '../watch.ts'
export type {
  BlobAmount,
  BlobFilter,
  BlobListItem,
  BlobProgress,
  BlobRecords,
  BlobState,
  BlobTarget,
} from '../blob/type.ts'
export type { HandleBlobs } from './blobs.ts'
export type { DeviceLocalEntry } from '../device/device-local.ts'
export type { RingingItem } from './type.ts'
export type { FiringScope } from '../firing/type.ts'
export type { SenderListing } from '../workspace.ts'

/** 画面の側のハンドルの event */
export type WorkspaceHandleEvents = {
  userChanged: { user: string | null; previous: string | null }
  connectionChanged: { state: ConnectionState }
  broken: { operation: StampedOperation; error: ErrorSummary }
  syncFailed: { allyId: string; method: string; error: ErrorSummary }
  incompatibleAlly: { allyId: string; version: JsonValue }
  /** 投函口から取り出した投函を捨てた (change sender) */
  dropRejected: DropIntakeEvents['dropRejected']
  /** この端末が読めなかった投函がある (change sender) */
  dropsMissed: DropIntakeEvents['dropsMissed']
}

export type WorkspaceHandle = ReturnType<typeof createHandle>['handle']

/**
 * 画面の側の一覧の項目。開いた項目はハンドルを、開けなかった項目は理由を持つ。
 * 登録を読めない項目 (フォルダの端末固有の DB が無い・読めない) は、サーバの URL と名前が null
 */
export type WorkspaceEntry = { id: string } & (
  | {
      status: 'opened'
      /** つながない項目は null */
      serverUrl: string | null
      workspaceName: string
      /** サーバにつながない項目か (change user-plugins) */
      local: boolean
      handle: WorkspaceHandle
    }
  | {
      status: 'failed'
      serverUrl: string | null
      workspaceName: string | null
      local: boolean
      reason: OpenFailure
    }
)
export type ConnectedTerminal = Awaited<ReturnType<typeof connectTerminal>>

/** 写しを更新した後に呼ぶ、event を出す処理 */
type Dispatch = () => void

/** 開いた項目のハンドルが受ける知らせ */
type HandleNotification = Extract<
  Notification,
  {
    type:
      | 'changed'
      | 'userChanged'
      | 'connectionChanged'
      | 'broken'
      | 'syncFailed'
      | 'incompatibleAlly'
      | 'dropRejected'
      | 'dropsMissed'
      | 'deviceLocalChanged'
      | 'blobsChanged'
  }
>

/**
 * 画面の側のハンドルと、本体からの知らせで写しを更新する口を作る。
 * 更新する口は、写し (読み込んだプラグイン・ログイン中のユーザ・接続の状態) を更新し、event を出す処理を返す
 * (呼ぶ側が、1 つのメッセージの知らせをすべて写してから出す)
 */
function createHandle(state: HandleState, requester: BlobRequester) {
  const { id } = state
  const { request } = requester
  const plugins = new Map<string, LoadedPluginInfo>(
    state.plugins.map((info) => [info.name, info])
  )
  let user = state.user
  let connection = state.connection
  const events = createTypedEventTarget<WorkspaceHandleEvents>()
  /** 本体の `changed` と `deviceLocalChanged` (watch が購読する) */
  const changes = createTypedEventTarget<{
    changed: { plugins: string[] }
    deviceLocalChanged: { plugin: string }
  }>()
  const blobsEvents = createTypedEventTarget<BlobsEvents>()
  /** 動いている watch の止める関数 */
  const watches = new Set<() => void>()

  function isClosed() {
    return connection.status === 'closed'
  }
  function assertOpen() {
    if (isClosed()) {
      throw new WorkspaceClosedError()
    }
  }

  /** 読み込んだプラグインの core の関数を、境の要求で呼ぶ */
  async function callCore(plugin: string, fn: string, args: unknown[]) {
    assertOpen()
    assertJsonArgs(args)
    return await request({ type: 'core', workspace: id, plugin, fn, args })
  }

  /** 端末の部分の関数を、境の要求で呼ぶ */
  async function callDevice(
    plugin: string,
    fn: string,
    read: boolean,
    args: unknown[]
  ) {
    assertOpen()
    assertJsonArgs(args)
    return await request({
      type: 'device',
      workspace: id,
      plugin,
      fn,
      read,
      args,
    })
  }

  /** 検索を、境の要求で行う。`signal` が中止されたら、本体に打ち切りの要求 (`cancelSearch`) を送る */
  async function search(
    tree: SearchTree,
    page: SearchPage,
    signal?: AbortSignal
  ): Promise<SearchResult> {
    assertOpen()
    signal?.throwIfAborted()
    const args: unknown[] = [tree, page]
    assertJsonArgs(args)
    const searchId = signal === undefined ? undefined : crypto.randomUUID()
    const cancel = () => {
      // 打ち切りの要求の失敗 (閉じた後など) は無視する。検索の要求の結果が決着を知らせる
      request({
        type: 'cancelSearch',
        workspace: id,
        searchId: searchId!,
      }).catch(() => {})
    }
    signal?.addEventListener('abort', cancel)
    try {
      // 応答は本体の検索の結果 (同じ版の本体が JSON の値にして送ったもの)
      return (await request({
        type: 'search',
        workspace: id,
        tree,
        page,
        ...(searchId === undefined ? {} : { searchId }),
      })) as SearchResult
    } finally {
      // リスナは明示的に外す
      signal?.removeEventListener('abort', cancel)
    }
  }

  /** 定義の組が、読み込んだプラグインと名前と形式で等しいか */
  function isLoaded(defs: PluginDefs) {
    return Object.values(defs).every((def) => {
      const info = plugins.get(def.name)
      return (
        info !== undefined &&
        isSamePluginFormat(info.format, describePluginFormat(def))
      )
    })
  }

  function select<const Defs extends PluginDefs>(
    defs: Defs
  ): Selected<Defs> | null {
    assertOpen()
    if (!isLoaded(defs)) {
      return null
    }
    const operation = (type: 'operator' | 'can', def: PluginDefinition<any>) =>
      Object.fromEntries(
        Object.keys(def.schema).map((name) => [
          name,
          async (...args: unknown[]) => {
            assertOpen()
            assertJsonArgs(args)
            return await request({
              type,
              workspace: id,
              plugin: def.name,
              operation: name,
              args,
            })
          },
        ])
      )
    // キーごとの公開面。型は定義の組から決まる (plugin-runtime の expose と同じく、組み立てた値に型を当てる)
    const faces: { [key in string]: unknown } = Object.fromEntries(
      Object.entries(defs).map(([key, def]) => [
        key,
        {
          operator: operation('operator', def),
          can: operation('can', def),
          core: Object.fromEntries(
            plugins
              .get(def.name)!
              .coreFns.map((fn) => [
                fn,
                (...args: unknown[]) => callCore(def.name, fn, args),
              ])
          ),
          device: Object.fromEntries([
            ...plugins
              .get(def.name)!
              .deviceFns.map((fn) => [
                fn,
                (...args: unknown[]) => callDevice(def.name, fn, false, args),
              ]),
            ...plugins
              .get(def.name)!
              .deviceReads.map((fn) => [
                fn,
                (...args: unknown[]) => callDevice(def.name, fn, true, args),
              ]),
          ]),
        },
      ])
    )
    const watched = Object.fromEntries(
      Object.entries(defs).map(([key, def]) => [
        key,
        {
          name: def.name,
          coreFns: plugins.get(def.name)!.coreFns,
          deviceReads: plugins.get(def.name)!.deviceReads,
        },
      ])
    )
    return {
      plugins: faces as Selected<Defs>['plugins'],
      watch(fn, receivers) {
        assertOpen()
        const stop = watchReads(
          {
            callCore,
            getDependencies: (name) => plugins.get(name)?.dependencies ?? [],
            search,
            getPluginNames: () => plugins.keys(),
            subscribeChanged(listener) {
              const { abort } = changes.addEventListener(
                'changed',
                ({ detail }) => listener(detail.plugins)
              )
              return abort
            },
            device: {
              callRead: (plugin, fn, args) =>
                callDevice(plugin, fn, true, args),
              subscribeDeviceLocalChanged(listener) {
                const { abort } = changes.addEventListener(
                  'deviceLocalChanged',
                  ({ detail }) => listener(detail.plugin)
                )
                return abort
              },
            },
          },
          watched,
          fn,
          receivers
        )
        const stopAndForget = () => {
          watches.delete(stopAndForget)
          stop()
        }
        watches.add(stopAndForget)
        return stopAndForget
      },
    }
  }

  const handle = {
    /** 識別子 (端末の層の中で一意。接続の設定から導かない) */
    id,
    workspaceName: state.workspaceName,
    addEventListener: events.addEventListener,
    /**
     * 定義の組で、公開面と `watch` を引く。どの定義も、名前と形式が読み込んだプラグイン (依存先として読み込んだものを含む) と等しければ返し、
     * 1 つでも等しいものが無ければ null を返す。同期的に返し、プラグインを読み込まない
     */
    select,
    /**
     * 検索する (search-executor)。定義の組によらない: 木は葉を名前で指し、読み込んでいないものの葉は `unresolved` に返る
     */
    search,
    /** 中身 (blob。添付ファイルなど) の口 */
    blobs: createHandleBlobs(
      id,
      requester,
      assertOpen,
      blobsEvents.addEventListener
    ),
    /** 読み込んだプラグイン (依存先を含む) の名前 (写し) */
    getPluginNames(): string[] {
      return [...plugins.keys()]
    },
    /** 読み込んだプラグインが、送り手が送ってよいと宣言した type (写し。プラグインの名前の順、その中は宣言の順。change sender) */
    getSendableTypes(): { plugin: string; type: string }[] {
      return (
        [...plugins.values()]
          // プラグインの名前は重ならない (同じ名前の別のプラグインは読み込めない) ので、等しい場合は無い
          .toSorted((a, b) => (a.name < b.name ? -1 : 1))
          .flatMap(({ name, sendable }) =>
            sendable.map((type) => ({ plugin: name, type }))
          )
      )
    },
    /** ログイン中のユーザ (写し) */
    getUser(): string | null {
      return user
    },
    /** 接続の状態 (写し) */
    getConnection(): ConnectionState {
      return connection
    },
    /** 端末固有の設定 (「この端末だけの設定」の画面)。プラグインの公開面とは別 */
    deviceLocal: {
      /** 読み込んだプラグインの宣言の鍵ごとの、理由と今の値の大きさ (バイト。値が無ければ null) */
      async describe(): Promise<DeviceLocalEntry[]> {
        assertOpen()
        return (await request({
          type: 'describeDeviceLocal',
          workspace: id,
        })) as DeviceLocalEntry[]
      },
      /** 鍵の値を消す */
      async clear(plugin: string, key: string): Promise<void> {
        assertOpen()
        await request({ type: 'clearDeviceLocal', workspace: id, plugin, key })
      },
      /** 端末固有の設定の変化を購読し、止める関数を返す */
      onChanged(listener: (plugin: string) => void): () => void {
        const { abort } = changes.addEventListener(
          'deviceLocalChanged',
          ({ detail }) => listener(detail.plugin)
        )
        return abort
      },
    },
    /** handle でログインする。`login` と `logout` は、どの通り道から呼んでも、本体に届いた順に 1 つずつ行う */
    async login(handle: string, displayName: string): Promise<void> {
      assertOpen()
      assertJsonArgs([handle, displayName])
      await request({ type: 'login', workspace: id, handle, displayName })
    },
    /** ログアウトする */
    async logout(): Promise<void> {
      assertOpen()
      await request({ type: 'logout', workspace: id })
    },
    /**
     * 送り手を登録し、送り手に渡す資格の文字列を返す (change sender)。資格は署名の秘密鍵を含むので、画面で 1 度だけ見せ、保存しない
     */
    async registerSender(sender: {
      handle: string
      displayName: string
      allowed: { plugin: string; type: string }[]
    }): Promise<string> {
      assertOpen()
      const allowed = sender.allowed.map(({ plugin, type }) => ({
        plugin,
        type,
      }))
      assertJsonArgs([sender.handle, sender.displayName, allowed])
      return (await request({
        type: 'registerSender',
        workspace: id,
        handle: sender.handle,
        displayName: sender.displayName,
        allowed,
      })) as string
    },
    /** 送り手を取り消す (change sender) */
    async revokeSender(senderId: string): Promise<void> {
      assertOpen()
      assertJsonArgs([senderId])
      await request({ type: 'revokeSender', workspace: id, senderId })
    },
    /**
     * 投函を取り込めるか (change sender)。接続して確かめるまでは `unknown`、投函の暗号の無い実行環境では `unsupported`
     * (取り込まれた operation は端末どうしの同期で受け取る)
     */
    async dropIntakeState(): Promise<'unknown' | 'supported' | 'unsupported'> {
      assertOpen()
      return (await request({
        type: 'dropIntakeState',
        workspace: id,
      })) as 'unknown' | 'supported' | 'unsupported'
    },
    /** 送り手の一覧に、投函口に登録が残っているかを添えて返す (change sender) */
    async listSenders(): Promise<SenderListing> {
      assertOpen()
      return (await request({
        type: 'listSenders',
        workspace: id,
      })) as SenderListing
    },
  }

  return {
    handle,
    /** 本体からの、このハンドルの知らせで写しを更新し、event を出す処理を返す */
    notify(notification: HandleNotification): Dispatch {
      switch (notification.type) {
        case 'changed':
          return () =>
            changes.dispatchEvent('changed', {
              detail: { plugins: notification.plugins },
            })
        case 'userChanged':
          user = notification.user
          return () =>
            events.dispatchEvent('userChanged', {
              detail: {
                user: notification.user,
                previous: notification.previous,
              },
            })
        case 'connectionChanged':
          connection = notification.state
          return () =>
            events.dispatchEvent('connectionChanged', {
              detail: { state: notification.state },
            })
        case 'broken': {
          const { operation, error } = notification
          return () =>
            events.dispatchEvent('broken', { detail: { operation, error } })
        }
        case 'syncFailed': {
          const { allyId, method, error } = notification
          return () =>
            events.dispatchEvent('syncFailed', {
              detail: { allyId, method, error },
            })
        }
        case 'incompatibleAlly': {
          const { allyId, version } = notification
          return () =>
            events.dispatchEvent('incompatibleAlly', {
              detail: { allyId, version },
            })
        }
        case 'dropRejected': {
          const { reason, dropperId, seq } = notification
          return () =>
            events.dispatchEvent('dropRejected', {
              detail: { reason, dropperId, seq },
            })
        }
        case 'dropsMissed': {
          const { missed } = notification
          return () => events.dispatchEvent('dropsMissed', { detail: missed })
        }
        case 'deviceLocalChanged': {
          const { plugin } = notification
          return () =>
            changes.dispatchEvent('deviceLocalChanged', { detail: { plugin } })
        }
        case 'blobsChanged': {
          const { blobs } = notification
          return () =>
            blobsEvents.dispatchEvent('changed', { detail: { blobs } })
        }
        default: {
          const neverNotification: never = notification
          throw new Error(
            `invalid notification: ${JSON.stringify(neverNotification)}`
          )
        }
      }
    },
    /** 閉じたにし、watch をすべて止め、event を出す処理を返す */
    markClosed(): Dispatch {
      connection = { status: 'closed' }
      for (const stop of [...watches]) {
        stop()
      }
      const state = connection
      return () =>
        events.dispatchEvent('connectionChanged', { detail: { state } })
    },
  }
}

/**
 * 通り道の向こうの本体の端末の層を使う (画面の側)。本体から今の状態の全体を受け取ってから resolve する。
 * 状態の前に、用意の失敗を受けたら `TerminalSetupFailedError` (原因を持つ) で、閉じたことを受けたら `TerminalClosedError` で reject し、
 * その後に届いた知らせは捨てる。
 * resolve の後は、本体からの知らせで写し (開いているワークスペースの一覧と、各ハンドルの状態) を更新してから、画面の側の event を出す。
 * 本体の端末の層が閉じたことか最後の知らせを受けると閉じた状態になり、`closed` を出す。閉じた後の要求は、送らずに `TerminalClosedError` で失敗する。
 * 最後の知らせを受けると、応答を待っているすべての要求も `TerminalClosedError` で reject する
 */
export async function connectTerminal(port: TerminalPort) {
  let nextId = 0
  const pending = new Map<
    number,
    {
      resolve: (response: {
        value: JsonValue | undefined
        bytes: Uint8Array | undefined
      }) => void
      reject: (error: Error) => void
    }
  >()
  /** 写しの一覧 (登録した順)。開いた項目はハンドルと写しを更新する口を持つ */
  const entries = new Map<
    string,
    | {
        status: 'opened'
        serverUrl: string | null
        local: boolean
        replica: ReturnType<typeof createHandle>
      }
    | { status: 'failed'; state: Extract<EntryState, { status: 'failed' }> }
  >()
  const events = createTypedEventTarget<{
    /** 項目を一覧に加えたか、除いたか、項目のサーバの URL を替えた。event を出す時点で、一覧はその変化を反映している */
    changed: { id: string; type: 'added' | 'removed' | 'updated' }
    /** 本体の端末の層が閉じた (か、境の本体の側を終えた)。1 回だけ出す */
    closed: undefined
    /** 鳴っている予約が変わった (web 版)。event を出す時点で、`ringing()` はその変化を反映している */
    ringingChanged: undefined
  }>()
  /** 鳴っている予約 (知らせで受け取る) */
  let ringing: RingingItem[] = []
  const ready = Promise.withResolvers<void>()
  /** 状態を受け取った */
  let connected = false
  /** 登録のパスワードの保管庫の状態 (状態の知らせで受け取る) */
  let secretStore: SecretStoreState = { status: 'available' }
  /** 状態の前に失敗の知らせを受けて reject した (以後の知らせを捨てる) */
  let failed = false
  /** 閉じた状態 */
  let closed = false

  /**
   * 要求を送り、結果を待つ。閉じた後は送らずに `TerminalClosedError` で、JSON の値でなければ送らずに `NotJsonError` で reject する。
   * `bytes` を渡せるのは、中身のかたまりを運ぶ要求だけ (`requester.requestChunk`)
   */
  function post(
    request: Request,
    bytes?: Uint8Array
  ): Promise<{ value: JsonValue | undefined; bytes: Uint8Array | undefined }> {
    if (closed) {
      return Promise.reject(new TerminalClosedError())
    }
    const id = nextId++
    let packet: ReturnType<typeof encodeMessage>
    try {
      packet = encodeMessage({ kind: 'request', id, request }, bytes)
    } catch (error) {
      return Promise.reject(error)
    }
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      port.postMessage(packet)
    })
  }

  async function request(request: Request): Promise<JsonValue | undefined> {
    return (await post(request)).value
  }

  const requester: BlobRequester = {
    request,
    requestChunk: async (request, bytes) => (await post(request, bytes)).bytes,
  }

  /** 開く要求を送り、開いた項目のハンドルと、渡した定義の組の公開面を返す (`open` と `openLocal`) */
  async function openWith<const Defs extends PluginDefs>(
    target:
      | { type: 'open'; connection: ConnectionSettings }
      | { type: 'openLocal'; name: string },
    defs: Defs
  ): Promise<{ handle: WorkspaceHandle } & Selected<Defs>> {
    const value = await request({
      ...target,
      plugins: Object.values(defs).map((def) => ({
        name: def.name,
        format: describePluginFormat(def),
      })),
    })
    if (typeof value !== 'string') {
      throw new Error('invalid response of open')
    }
    // added の知らせは応答より先に届く。無ければ、応答までの間に外した
    const entry = entries.get(value)
    if (entry?.status !== 'opened') {
      throw new WorkspaceClosedError()
    }
    const { handle } = entry.replica
    const selected = handle.select(defs)
    if (!selected) {
      throw new Error('the opened plugins are not loaded')
    }
    return { handle, ...selected }
  }

  function addOpened(state: HandleState) {
    entries.set(state.id, {
      status: 'opened',
      serverUrl: state.serverUrl,
      local: state.local,
      replica: createHandle(state, requester),
    })
  }

  /** 状態の前の失敗で、つなぐ処理を reject する */
  function fail(error: Error) {
    failed = true
    ready.reject(error)
  }

  /**
   * 閉じた状態にし、`closed` を出す処理を `later` に渡す。状態の前なら、つなぐ処理を `TerminalClosedError` で reject する
   */
  function markClosed(later: (dispatch: Dispatch) => void) {
    if (!connected) {
      fail(new TerminalClosedError())
      return
    }
    if (closed) {
      return
    }
    closed = true
    later(() => events.dispatchEvent('closed', { detail: undefined }))
  }

  /** 知らせで写しを更新し、event を出す処理を `later` に渡す */
  function onNotification(
    notification: Notification,
    later: (dispatch: Dispatch) => void
  ) {
    switch (notification.type) {
      case 'state':
        secretStore = notification.secretStore
        for (const state of notification.workspaces) {
          if (state.status === 'opened') {
            addOpened(state)
          } else {
            entries.set(state.id, { status: 'failed', state })
          }
        }
        connected = true
        ready.resolve()
        return
      case 'setupFailed':
        fail(new TerminalSetupFailedError({ reason: notification.reason }))
        return
      case 'ringing':
        ringing = notification.ringing
        later(() =>
          events.dispatchEvent('ringingChanged', { detail: undefined })
        )
        return
      case 'terminalClosed':
        markClosed(later)
        return
      case 'terminalEnded': {
        // 本体はこれより後に応答しない。残る要求は本体が実行していない
        const waiting = [...pending.values()]
        pending.clear()
        markClosed(later)
        for (const { reject } of waiting) {
          reject(new TerminalClosedError())
        }
        return
      }
      case 'added': {
        addOpened(notification.workspace)
        const { id } = notification.workspace
        later(() =>
          events.dispatchEvent('changed', { detail: { id, type: 'added' } })
        )
        return
      }
      case 'updated': {
        const entry = entries.get(notification.workspace)
        if (entry?.status !== 'opened') {
          return
        }
        entry.serverUrl = notification.address.serverUrl
        entry.local = notification.address.local
        const id = notification.workspace
        later(() =>
          events.dispatchEvent('changed', { detail: { id, type: 'updated' } })
        )
        return
      }
      case 'removed': {
        const entry = entries.get(notification.workspace)
        if (!entry) {
          return
        }
        // 開いた項目なら閉じたにして watch を止め、一覧から除き、removed を出す (この順で)
        if (entry.status === 'opened') {
          later(entry.replica.markClosed())
        }
        entries.delete(notification.workspace)
        const id = notification.workspace
        later(() =>
          events.dispatchEvent('changed', { detail: { id, type: 'removed' } })
        )
        return
      }
      case 'changed':
      case 'userChanged':
      case 'connectionChanged':
      case 'broken':
      case 'syncFailed':
      case 'incompatibleAlly':
      case 'dropRejected':
      case 'dropsMissed':
      case 'deviceLocalChanged':
      case 'blobsChanged': {
        const entry = entries.get(notification.workspace)
        if (entry?.status === 'opened') {
          later(entry.replica.notify(notification))
        }
        return
      }
      default: {
        const neverNotification: never = notification
        throw new Error(
          `invalid notification: ${JSON.stringify(neverNotification)}`
        )
      }
    }
  }

  port.onmessage = (event) => {
    if (failed) {
      return
    }
    const { message, bytes } = decodeMessage<HostMessage>(event.data)
    if (message.kind === 'notifications') {
      // すべて写してから event を出す (どのリスナにも、本体のある処理が終わった時点の写しが見える)
      const dispatches: Dispatch[] = []
      for (const notification of message.notifications) {
        if (failed) {
          break
        }
        onNotification(notification, (dispatch) => dispatches.push(dispatch))
      }
      for (const dispatch of dispatches) {
        dispatch()
      }
      return
    }
    const waiting = pending.get(message.id)
    pending.delete(message.id)
    if (!waiting) {
      return
    }
    if (message.result.succeeded) {
      waiting.resolve({ value: message.result.value, bytes })
    } else {
      waiting.reject(fromFailure(message.result.failure))
    }
  }

  await ready.promise

  return {
    addEventListener: events.addEventListener,
    /** 登録のパスワードの保管庫の状態 (用意の後は変わらない) */
    secretStore(): SecretStoreState {
      return secretStore
    },
    /** 閉じた状態か (本体の端末の層が閉じたか、境の本体の側を終えた) */
    isClosed(): boolean {
      return closed
    },
    /** 鳴らす土台 (web 版): 鳴っている予約と、止める口 */
    firing: {
      ringing: (): RingingItem[] => ringing,
      /** 鳴っている予約を止める */
      async stop(scope: FiringScope, id: string, at: number): Promise<void> {
        await request({ type: 'stopFiring', scope, id, at })
      },
    },
    /**
     * 接続の設定とプラグインの定義の組でワークスペースを開き、ハンドルと、渡した定義の組の公開面と `watch` を返す。
     * 本体で、開けるプラグインの一覧から名前で定義を引き、形式を照合してから開く (違えば `FormatMismatchError`)。接続の終わりは待たない
     */
    async open<const Defs extends PluginDefs>(
      connection: ConnectionSettings,
      defs: Defs
    ): Promise<{ handle: WorkspaceHandle } & Selected<Defs>> {
      assertJsonValue(connection)
      return await openWith({ type: 'open', connection }, defs)
    },
    /**
     * サーバにつながないワークスペース (change user-plugins) を、名前とプラグインの定義の組で登録して開く。ほかは `open` と同じ
     */
    async openLocal<const Defs extends PluginDefs>(
      name: string,
      defs: Defs
    ): Promise<{ handle: WorkspaceHandle } & Selected<Defs>> {
      return await openWith({ type: 'openLocal', name }, defs)
    },
    /** サーバにワークスペースを作る (本体で行う)。開かない */
    async createWorkspaceOnServer(connection: ConnectionSettings) {
      assertJsonValue(connection)
      await request({ type: 'createWorkspaceOnServer', connection })
    },
    /** 識別子の開いた項目のハンドル (写し)。一覧に無いか、開けなかった項目なら null */
    get(id: string): WorkspaceHandle | null {
      const entry = entries.get(id)
      return entry?.status === 'opened' ? entry.replica.handle : null
    },
    /** 一覧の項目 (写し。登録した順) */
    list(): WorkspaceEntry[] {
      return [...entries.values()].map((entry): WorkspaceEntry => {
        if (entry.status === 'failed') {
          const { id, serverUrl, workspaceName, local, reason } = entry.state
          return {
            id,
            serverUrl,
            workspaceName,
            local,
            status: 'failed',
            reason,
          }
        }
        const { handle } = entry.replica
        return {
          id: handle.id,
          serverUrl: entry.serverUrl,
          workspaceName: handle.workspaceName,
          local: entry.local,
          status: 'opened',
          handle,
        }
      })
    },
    /**
     * 開いた項目の、保存した接続の設定を変えて接続し直す (パスワードの null は今のまま)。
     * resolve した時点で、一覧の項目のサーバの URL は新しい。登録・ワークスペース DB・ハンドルは変わらない。
     * 接続の結果は待たない (ハンドルの接続の状態で知る)。変えた先のワークスペースが一覧に既にあれば `AlreadyOpenError` で失敗する
     */
    async changeConnection(
      id: string,
      change: ConnectionChange
    ): Promise<void> {
      await request({ type: 'changeConnection', workspace: id, change })
    },
    /**
     * つながない開いた項目を、サーバに新しく作ったワークスペースにつなぐ (change connect-local-workspace)。名前は項目の名前のまま。
     * resolve した時点で、一覧の項目はつながる項目で、サーバの URL を持つ。接続の結果は待たない。
     * サーバに同じ名前があれば `WorkspaceExistsError`、作れたか分からなければ `ResultUnknownError` で、何も変えずに失敗する
     */
    async connectLocal(
      id: string,
      connection: LocalConnectInput
    ): Promise<void> {
      await request({ type: 'connectLocal', workspace: id, connection })
    },
    /**
     * この端末の回線が従量制かを、本体に知らせる (中身の取り寄せが使う)。変わるたびに呼ぶ。
     * 知る手段があるとした本体は、最初に知らされるまで従量制とみなす
     */
    async setMetered(metered: boolean): Promise<void> {
      await request({ type: 'setMetered', metered })
    },
    /**
     * 識別子の項目を外す: 本体で、一覧から除き、開いた項目ならハンドルを閉じ、登録とワークスペース DB と中身の DB を消してから resolve する
     * (同期していない operation は失われる)。一覧に無い識別子は何もしない
     */
    async remove(id: string): Promise<void> {
      await request({ type: 'remove', workspace: id })
    },
  }
}
