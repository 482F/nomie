import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import {
  sqlStoreI,
  type SqlConnection,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import { initWebsocketClient } from '@pinipi/client/communicator/websocket.ts'
import {
  c2cCommunicatorI,
  type C2cConnection,
} from './communicator/interface.ts'
import { currentUserI, initCurrentUser } from './current-user.ts'
import type { DbOpenMode } from './db-format.ts'
import {
  ResultUnknownError,
  WorkspaceClosedError,
  WorkspaceExistsError,
} from './errors.ts'
import { readWorkspaceId, saveWorkspaceId } from './internal-tables.ts'
import { initOperationLog, operationLogI } from './operation-log.ts'
import { initOperationSync, operationSyncI } from './operation-sync.ts'
import { describePluginFormat, type PluginFormat } from './plugin-format.ts'
import { initPluginManager, pluginManagerI } from './plugin-manager.ts'
import { initPluginRuntime, pluginRuntimeI } from './plugin-runtime.ts'
import { userPluginDef } from './plugin/builtin/user/index.ts'
import { isJsonValue } from './terminal-channel/message.ts'
import { login } from './plugin/builtin/user/login.ts'
import type {
  ExposedFace,
  JsonValue,
  LoadedPlugin,
  LoadedPluginOf,
  PluginDefinition,
  StampedOperation,
} from './plugin/type.ts'

/*
 * 本体の側の、ワークスペースを開く関数とハンドル。DI の組み立てと初期化の順をここに閉じ込める。
 * 画面の側は、境 (`terminal-channel/`) の向こうからこのハンドルを使う
 */

/** 接続の設定 */
export type ConnectionSettings = {
  server: { url: string; pass: string }
  workspace: { name: string; pass: string }
}

/** 接続中の段階 (失敗したときの段階)。`workspaceId` は、ワークスペースのログインで、保存した識別子とサーバの識別子が違った */
export type ConnectionStage =
  | 'connect'
  | 'serverLogin'
  | 'workspaceLogin'
  | 'workspaceId'

/**
 * 接続の状態。失敗は、どの段階 (サーバへの接続・サーバのログイン・ワークスペースのログイン・ワークスペースの識別子) で失敗したかを持つ
 */
export type ConnectionState =
  | { status: 'connecting' }
  | { status: 'connected' }
  | { status: 'failed'; stage: ConnectionStage }
  | { status: 'disconnected' }
  | { status: 'closed' }

/** 失敗を、境を越える形 (名前と message) にしたもの */
export type ErrorSummary = { name: string; message: string }

/** 読み込んだプラグインの、画面の側で定義と照合し、追跡用の面を作るのに要るもの */
export type LoadedPluginInfo = {
  name: string
  format: PluginFormat
  /** 自分と推移的な依存先の名前 */
  dependencies: string[]
  /** core の関数の名前 */
  coreFns: string[]
}

/** ハンドルの event。detail はどれも JSON の値 */
export type WorkspaceEvents = {
  /** operation を適用する処理の 1 回の呼び出しで、applied になったプラグインの名前 (plugin-runtime の `changed`) */
  changed: { plugins: string[] }
  /** ログイン中のユーザが変わった */
  userChanged: { user: string | null; previous: string | null }
  /** 接続の状態が変わった */
  connectionChanged: { state: ConnectionState }
  /** 受信した operation の consume が、`WaitingError` 以外の例外で失敗した */
  broken: { operation: StampedOperation; error: ErrorSummary }
  /** ally とのやりとりに失敗した (operationSync の `failed`) */
  syncFailed: { allyId: string; method: string; error: ErrorSummary }
  /** コアの形式の版が合わない ally。`version` は ally の値が JSON の値でなければ null */
  incompatibleAlly: { allyId: string; version: JsonValue }
}

type C2cCommunicator = ExtractAnnotatedPropTypes<
  typeof c2cCommunicatorI
>['instance']

/** 例外を、境を越える形にする */
export function toErrorSummary(error: unknown): ErrorSummary {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

/** 開いた接続を sqlStoreI に登録する (tsutil の両方の実装の `initSqlStore` と同じ) */
const initSqlStoreWithConnection = sqlStoreI.register({
  createInternal({}, connection: SqlConnection) {
    return connection
  },
})

/** 開いた接続を、DI のスコープの外で使う store にする (端末 DB に使う) */
export function openSqlStore(connection: SqlConnection): Promise<SqlStore> {
  return new Promise((resolve, reject) =>
    di
      .main(
        {
          dependencies: { sqlStore: sqlStoreI },
          init(scope) {
            scope.init(initSqlStoreWithConnection, connection)
          },
        },
        ({ sqlStore }) => resolve(sqlStore)
      )
      .catch(reject)
  )
}

/** pinipi の websocket の c2c communicator だけを持つ DI のスコープを作る */
function createCommunicator() {
  return new Promise<C2cCommunicator>((resolve, reject) =>
    di
      .main(
        {
          dependencies: { c2c: c2cCommunicatorI },
          init(scope) {
            scope.init(initWebsocketClient(c2cCommunicatorI))
          },
        },
        ({ c2c }) => resolve(c2c)
      )
      .catch(reject)
  )
}

/** 1 つずつ順に行う列。前の処理が失敗しても、次の処理は行う */
function createQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn)
    tail = result.catch(() => {})
    return result
  }
}

export type OpenedWorkspace = Awaited<ReturnType<typeof openWorkspace>>

/**
 * ワークスペースを開く (本体の側)。DI のスコープを組み立て、渡した定義と user プラグインを読み込み、未適用の operation を再試行し、
 * 同期を用意してから接続を始めて、接続の終わりを待たずにハンドルを返す。operation は渡した actorId で記録する。
 * - 組み立てに失敗したら、`storage` が返した接続を閉じてから reject する
 * - 読み込みか再試行に失敗したら、ログと DB を閉じてから reject し、接続を始めない
 *
 * @param options.storage ワークスペース DB の接続を開いて返す
 * @param options.mode `storage` が返す DB を新しく作ったか、既存の DB を開いたか (開く経路では、空の DB を初期化しない)
 * @param options.actorId operation を記録する actorId。新しく作った DB には新しい actorId を渡す
 * @param options.user ログイン中のユーザの初期値。規則に合わなければ reject する
 * @param options.checkReadScope プラグインの読む範囲を検査するか
 */
export async function openWorkspace({
  connection: settings,
  plugins: pluginDefs,
  storage,
  mode,
  actorId,
  user: initialUser,
  checkReadScope,
}: {
  connection: ConnectionSettings
  plugins: readonly PluginDefinition<any>[]
  storage: () => Promise<SqlConnection>
  mode: DbOpenMode
  actorId: string
  user: string | null
  checkReadScope: boolean
}) {
  const connection = await storage()
  let injecteds: {
    currentUser: ExtractAnnotatedPropTypes<typeof currentUserI>['instance']
    pluginManager: ExtractAnnotatedPropTypes<typeof pluginManagerI>['instance']
    operationLog: ExtractAnnotatedPropTypes<typeof operationLogI>['instance']
    pluginRuntime: ExtractAnnotatedPropTypes<typeof pluginRuntimeI>['instance']
    c2c: C2cCommunicator
    operationSync: ExtractAnnotatedPropTypes<typeof operationSyncI>['instance']
    sqlStore: SqlStore
  }
  try {
    injecteds = await new Promise((resolve, reject) =>
      di
        .main(
          {
            dependencies: {
              currentUser: currentUserI,
              pluginManager: pluginManagerI,
              operationLog: operationLogI,
              pluginRuntime: pluginRuntimeI,
              c2c: c2cCommunicatorI,
              operationSync: operationSyncI,
              sqlStore: sqlStoreI,
            },
            init(scope) {
              // 依存されるものから順に init する
              scope
                .init(initCurrentUser, { initial: initialUser })
                .init(initSqlStoreWithConnection, connection)
                .init(initOperationLog, { actorId, mode })
                .init(initPluginManager, { checkReadScope })
                .init(initPluginRuntime)
                .init(initWebsocketClient(c2cCommunicatorI))
                .init(initOperationSync)
            },
          },
          resolve
        )
        .catch(reject)
    )
  } catch (error) {
    await connection.close()
    throw error
  }
  const {
    currentUser,
    pluginManager,
    operationLog,
    pluginRuntime,
    c2c,
    operationSync,
    sqlStore,
  } = injecteds

  let user: LoadedPluginOf<typeof userPluginDef>
  try {
    // user は常に読み込む。渡した定義のキーは user と重ならない添字にする (同じ名前の別の定義は pluginManager が落とす)
    const loaded = await pluginManager.getPlugins({
      ...Object.fromEntries(pluginDefs.map((def, i) => [String(i), def])),
      user: userPluginDef,
    })
    user = loaded.user
    // 読み込んだプラグインで、未適用の operation を再試行する (同期と接続より前)
    await pluginRuntime.retryUnapplied()
  } catch (error) {
    await operationLog.close()
    // DB は接続で閉じる (登録した後も、接続の close で閉じられる。閉じる経路を 1 つにする)
    await connection.close()
    throw error
  }

  const loadedPlugins = new Map(
    pluginManager
      .getPluginNames()
      .map((name) => [name, pluginManager.getPluginByName(name)!])
  )
  const exposed: { [name in string]: ExposedFace<LoadedPlugin<any>> } =
    pluginRuntime.expose(Object.fromEntries(loadedPlugins))
  const userFace = pluginRuntime.expose({ user }).user
  const loadedPluginInfos: LoadedPluginInfo[] = [...loadedPlugins].map(
    ([name, plugin]) => ({
      name,
      format: describePluginFormat(plugin),
      dependencies: [...pluginManager.getDependencies(name)],
      coreFns: Object.keys(plugin.core),
    })
  )

  const events = createTypedEventTarget<WorkspaceEvents>()
  // 閉じるときに明示的に外すリスナ
  const listenerAborts = [
    pluginRuntime.addEventListener('changed', ({ detail }) => {
      events.dispatchEvent('changed', { detail: { plugins: detail.plugins } })
    }),
    pluginRuntime.addEventListener('broken', ({ detail }) => {
      events.dispatchEvent('broken', {
        detail: {
          operation: detail.operation,
          error: toErrorSummary(detail.error),
        },
      })
    }),
    operationSync.addEventListener('failed', ({ detail }) => {
      events.dispatchEvent('syncFailed', {
        detail: {
          allyId: detail.allyId,
          method: detail.method,
          error: toErrorSummary(detail.error),
        },
      })
    }),
    operationSync.addEventListener('incompatibleAlly', ({ detail }) => {
      // ally が決める値なので、JSON の値でなければ載せない
      const { allyId, version } = detail
      events.dispatchEvent('incompatibleAlly', {
        detail: { allyId, version: isJsonValue(version) ? version : null },
      })
    }),
    currentUser.addEventListener('changed', ({ detail }) => {
      events.dispatchEvent('userChanged', { detail })
    }),
  ]

  // 閉じた印と、閉じ終わり
  let closing = false
  const closed = Promise.withResolvers<void>()
  function assertOpen() {
    if (closing) {
      throw new WorkspaceClosedError()
    }
  }

  // 接続の状態の機械
  let state: ConnectionState = { status: 'connecting' }
  // 接続中の段階 (失敗したときの段階)
  let stage: ConnectionStage = 'connect'
  function setState(next: ConnectionState) {
    state = next
    events.dispatchEvent('connectionChanged', { detail: { state: next } })
  }
  // 今の接続。接続の流れの外 (失敗・閉じる処理) から終えるために持つ (pinipi の connect に打ち切る口が入れば要らなくなる。pinipi の backlog)
  let c2cConnection: C2cConnection | undefined
  function abortConnection() {
    c2cConnection?.hac.abort()
  }
  /** 接続中のまま、その段階で失敗にする (閉じた後と、既に決まった後は何もしない) */
  function fail(cause: unknown) {
    if (state.status !== 'connecting') {
      return
    }
    console.warn(`failed to connect to the workspace (${stage})`, cause)
    setState({ status: 'failed', stage })
    abortConnection()
  }
  listenerAborts.push(
    c2c.addEventListener('disconnect', () => {
      if (state.status === 'connected') {
        setState({ status: 'disconnected' })
      } else {
        // 接続中に終わったら、ここで今の段階の失敗にする。pinipi は応答待ちの要求を SessionEndedError で reject するが、
        // 応答が届いてから connect の続きが次の段階に進むまでの間に終わると、待っている要求が無いので reject では知れない
        // (この分岐が無ければ、続きが接続済みにし、disconnect は発行済みなので接続済みのまま残る)。
        // その間に終わりうるかは、Node で応答と切断を続けて送って試した範囲では起きなかったが (復号のマイクロタスクの段数による)、ブラウザでは確かめていない。
        // 順を決まって起こせないので、この分岐を守るテストは無い
        // (応答の前に終わる場合のテストは、この分岐が無くても reject の経路で通る)。応答待ちの打ち切りの重複ではないので消さない
        fail(new Error('disconnected'))
      }
    })
  )

  /**
   * 接続とログインを、待たずに進める。各段階の後で、閉じたか失敗 (切断) になっていたら次に進まない
   * (閉じている途中に connect が終わったら、ここで接続を終える)。
   * ワークスペースのログインでは保存した識別子を送り、保存していなければ受け取った識別子を保存してから、同期を許して接続済みにする
   */
  async function connect() {
    try {
      // サーバのログインのあとで読むと、exclusive の待ちがサーバの認証の上限に掛かりうるので、接続の前に読む
      const storedWorkspaceId = await operationLog.exclusive(() =>
        readWorkspaceId(sqlStore)
      )
      if (state.status !== 'connecting') {
        return
      }
      const opened = await c2c.connect(settings)
      c2cConnection = opened
      if (state.status !== 'connecting') {
        abortConnection()
        return
      }
      stage = 'serverLogin'
      const serverLoggedIn = await opened.loginServer()
      if (state.status !== 'connecting') {
        return
      }
      if (!serverLoggedIn) {
        fail(new Error('the server rejected the login'))
        return
      }
      stage = 'workspaceLogin'
      const workspaceLogin = await opened.loginWorkspace(storedWorkspaceId)
      if (state.status !== 'connecting') {
        return
      }
      switch (workspaceLogin.result) {
        case 'loggedIn':
          break
        case 'rejected':
          fail(new Error('the workspace rejected the login'))
          return
        case 'workspaceIdMismatch':
          stage = 'workspaceId'
          fail(
            new Error(
              'the workspace on the server is not the one this workspace DB belongs to'
            )
          )
          return
        default: {
          const neverResult: never = workspaceLogin
          throw new Error(`invalid result: ${JSON.stringify(neverResult)}`)
        }
      }
      if (storedWorkspaceId === null) {
        // 途中で閉じても、サーバの照合を通った識別子なので保存は終える (閉じる処理が exclusive の中の書き込みを待つ)
        const { workspaceId } = workspaceLogin
        await operationLog.exclusive(() =>
          saveWorkspaceId(sqlStore, workspaceId)
        )
        if (state.status !== 'connecting') {
          return
        }
      }
      operationSync.allowSync()
      setState({ status: 'connected' })
    } catch (error) {
      fail(error)
    }
  }

  // ログイン中のユーザの切り替え (login と logout) の列
  const userQueue = createQueue()

  /** 読み込んだプラグインの公開面。無ければ例外 */
  function exposedOf(plugin: string) {
    const face = Object.hasOwn(exposed, plugin) ? exposed[plugin] : undefined
    if (!face) {
      throw new Error(`plugin '${plugin}' is not loaded`)
    }
    return face
  }
  /** 公開面の部分 (core・operator・can) の関数。無ければ例外 */
  function fnOf<F>(
    part: { [name in string]: F },
    plugin: string,
    kind: string,
    name: string
  ): F {
    const fn = Object.hasOwn(part, name) ? part[name] : undefined
    if (fn === undefined) {
      throw new Error(`there is no ${kind} named '${name}' in ${plugin} plugin`)
    }
    return fn
  }

  void connect()

  return {
    /** サーバの URL */
    serverUrl: settings.server.url,
    /** ワークスペースの名前 (開いたときの文字列のまま) */
    workspaceName: settings.workspace.name,
    /** 読み込んだプラグイン (依存先として読み込んだものと user を含む)。開いた後は変わらない */
    plugins: loadedPluginInfos,
    addEventListener: events.addEventListener,
    /** 接続の状態 */
    getConnection(): ConnectionState {
      return state
    },
    /** ログイン中のユーザ */
    getUser(): string | null {
      return currentUser.get()
    },
    /** 公開面の core の関数を呼ぶ */
    async callCore(plugin: string, fn: string, args: unknown[]) {
      assertOpen()
      const core = exposedOf(plugin).core as {
        [name in string]: (...args: unknown[]) => Promise<unknown>
      }
      return await fnOf(core, plugin, 'core function', fn)(...args)
    },
    /** 公開面の operator を呼ぶ */
    async operate(plugin: string, type: string, args: unknown[]) {
      assertOpen()
      const operator = exposedOf(plugin).operator as {
        [name in string]: (...args: unknown[]) => Promise<void>
      }
      await fnOf(operator, plugin, 'operator', type)(...args)
    },
    /** 公開面の can を呼ぶ */
    async can(plugin: string, type: string, args: unknown[]) {
      assertOpen()
      const can = exposedOf(plugin).can as {
        [name in string]: (...args: unknown[]) => Promise<boolean>
      }
      return await fnOf(can, plugin, 'operator', type)(...args)
    },
    /**
     * handle でログインする (builtin-user のログイン)。`login` と `logout` は、呼んだ順に 1 つずつ行う
     * (前の呼び出しが終わるまで次を始めない)
     */
    async login(handle: string, displayName: string): Promise<void> {
      assertOpen()
      await userQueue(() =>
        login(
          {
            currentUser,
            getUser: userFace.core.getUser,
            registerAs: (handle, displayName) =>
              pluginRuntime
                .operateAs({ user }, handle)
                .user.register(handle, displayName),
          },
          handle,
          displayName
        )
      )
    },
    /** ログアウトする (ログイン中のユーザを null にする)。`login` と同じ列で行う */
    async logout(): Promise<void> {
      assertOpen()
      await userQueue(async () => currentUser.set(null))
    },
    /**
     * 閉じる。閉じた印を立て (以後の `login` と `logout` は失敗する)、接続の状態を閉じたにして知らせ、接続を終え、
     * それより前に受け付けた `login` と `logout` が終わってから (その変化は知らせる)、足したリスナを外し、
     * 実行中の operation の記録と適用が終わってから、ログと DB を閉じる。2 回目以降は 1 回目と同じ Promise を返す
     */
    close(): Promise<void> {
      if (closing) {
        return closed.promise
      }
      // 閉じた印を、閉じたの知らせを出す前に立てる (知らせのリスナから呼ばれた close が、同じ Promise を返すように)
      closing = true
      setState({ status: 'closed' })
      // connect の途中なら、connect の後で終える (connect の決着は待たない)
      abortConnection()
      void (async () => {
        // 受け付けた login と logout の変化を知らせてから、リスナを外す (外してから終わると、成功した login が知らされない)
        await userQueue(async () => {})
        for (const abort of listenerAborts) {
          abort.abort()
        }
        await operationLog.close()
        await connection.close()
      })().then(closed.resolve, closed.reject)
      return closed.promise
    },
    /** 閉じ終わりを待つ。閉じ始めない (閉じるのは `close`) */
    whenClosed(): Promise<void> {
      return closed.promise
    },
  }
}

/** サーバにワークスペースを作る要求の、既定の上限時間 (ミリ秒) */
export const createWorkspaceTimeoutMs = 30_000

/**
 * サーバにワークスペースを作る (本体の側)。別の DI のスコープの c2c communicator で、接続してサーバにログインし、
 * 同じ名前のワークスペースが無ければ作る。あれば作らずに `WorkspaceExistsError` で reject する。
 * 接続かログインに失敗したら reject する。成否によらず、その接続を終える。ワークスペースは開かない。
 *
 * 始めてから `timeoutMs` が過ぎても終わらなければ、「結果が分からない」(`ResultUnknownError`) で reject し、確立した接続を終える。
 * pinipi の `connect` は握手の前に鍵を導出するので、上限の時点で接続がまだ無いことがある。そのときは、後で確立した接続をすぐ終え、
 * ログインと作る要求を送らない (上限の後で確立した接続が、応答しないサーバを待ち続けないように)。
 * WebSocket の握手の途中で止まった接続は、pinipi に中断する口が無いので終えられない (backlog)
 */
export async function createWorkspaceOnServer(
  settings: ConnectionSettings,
  options: { timeoutMs?: number } = {}
): Promise<void> {
  const c2c = await createCommunicator()
  let timedOut = false
  // 確立した接続。上限の時点で外から終えるために持つ
  let c2cConnection: C2cConnection | undefined
  const abortIfConnected = () => {
    c2cConnection?.hac.abort()
  }

  const running = (async () => {
    try {
      const opened = await c2c.connect(settings)
      c2cConnection = opened
      if (timedOut) {
        return
      }
      if (!(await opened.loginServer())) {
        throw new Error('failed to log in to the server')
      }
      if (!(await opened.createWorkspace())) {
        throw new WorkspaceExistsError()
      }
    } finally {
      abortIfConnected()
    }
  })()

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      abortIfConnected()
      reject(new ResultUnknownError())
    }, options.timeoutMs ?? createWorkspaceTimeoutMs)
  })
  try {
    await Promise.race([running, timeout])
  } finally {
    clearTimeout(timer)
    // 上限で打ち切った後の、続きの失敗 (終えた接続での失敗) を、受け手の無い reject にしない
    running.catch(() => {})
  }
}
