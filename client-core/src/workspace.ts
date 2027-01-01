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
import type { BlobDevice } from './blob/blob-device.ts'
import { defaultBlobOptions, type BlobOptions } from './blob/blob-options.ts'
import { createBlobReferences } from './blob/blob-references.ts'
import type { BlobState } from './blob/type.ts'
import {
  createWorkspaceBlobs,
  type BlobStorage,
} from './blob/workspace-blobs.ts'
import type { LocalDb } from './local-db.ts'
import { createDropIntake, type DropIntakeEvents } from './drop-intake.ts'
import { isValidHandle } from './handle.ts'
import type { SenderView } from './plugin/builtin/sender/index.ts'
import {
  encodeSenderCredential,
  type SenderAllowedType,
} from './sender-credential.ts'
import {
  createDeviceLocalStore,
  pruneDeviceLocal,
  type DeviceLocalEntry,
} from './device/device-local.ts'
import { createDeviceHost } from './device/device-host.ts'
import { createFiringMirror } from './firing/firing-mirror.ts'
import type { FiringPort, FiringScope } from './firing/type.ts'
import { currentUserI, initCurrentUser } from './current-user.ts'
import type { DbOpenMode } from './db-format.ts'
import {
  AlreadyConnectedError,
  LocalWorkspaceError,
  ResultUnknownError,
  WorkspaceClosedError,
  WorkspaceExistsError,
} from './errors.ts'
import { isLocalConnection, type LocalConnection } from './local-workspace.ts'
import { failureOf, toErrorSummary } from './open-failure.ts'
import { readWorkspaceId, saveWorkspaceId } from './internal-tables.ts'
import { initOperationLog, operationLogI } from './operation-log.ts'
import { initOperationSync, operationSyncI } from './operation-sync.ts'
import { describePluginFormat, type PluginFormat } from './plugin-format.ts'
import { initPluginManager, pluginManagerI } from './plugin-manager.ts'
import { initPluginRuntime, pluginRuntimeI } from './plugin-runtime.ts'
import { createQueue } from './queue.ts'
import type { SearchPage, SearchResult, SearchTree } from './search.ts'
import type { ErrorSummary } from './terminal-channel/type.ts'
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

/**
 * 保存した接続の設定。パスワードの null は、保存したパスワードを読めないこと (change `os-secret-store`)。
 * パスワードの無い設定では接続を試さない (接続の状態は段階 `password` の失敗)
 */
export type StoredConnection = {
  server: { url: string; pass: string | null }
  workspace: { name: string; pass: string | null }
}

/** 保存した設定のパスワードが両方あれば接続の設定にし、どちらかが無ければ null */
export function connectionSettingsOf(
  stored: StoredConnection
): ConnectionSettings | null {
  const { server, workspace } = stored
  return server.pass === null || workspace.pass === null
    ? null
    : {
        server: { url: server.url, pass: server.pass },
        workspace: { name: workspace.name, pass: workspace.pass },
      }
}

/** 保存した接続の設定の変更。パスワードの null は、保存したものを変えないこと */
export type ConnectionChange = {
  serverUrl: string
  serverPass: string | null
  workspacePass: string | null
}

/**
 * 接続中の段階 (失敗したときの段階)。`workspaceId` は、ワークスペースのログインで、保存した識別子とサーバの識別子が違った。
 * `password` は、保存したパスワードを読めないので接続を試さなかった
 */
export type ConnectionStage =
  | 'password'
  | 'connect'
  | 'serverLogin'
  | 'workspaceLogin'
  | 'workspaceId'

/**
 * 接続の状態。失敗は、どの段階 (サーバへの接続・サーバのログイン・ワークスペースのログイン・ワークスペースの識別子) で失敗したかと、
 * 接続し直す予定があるか (`retrying`。サーバが拒否したなら false) を持つ。切断のあとは常に接続し直す
 */
export type ConnectionState =
  | { status: 'connecting' }
  | { status: 'connected' }
  | { status: 'failed'; stage: ConnectionStage; retrying: boolean }
  | { status: 'disconnected' }
  /** サーバにつながないワークスペース (接続を試さない) */
  | { status: 'local' }
  | { status: 'closed' }

/**
 * 接続し直す間隔と、1 回の接続の試行の上限 (ミリ秒)。n 回目の再試行の前に `min(initialIntervalMs × 2^(n-1), maxIntervalMs)` 待ち、
 * 接続済みになったら n を数え直す。試行の上限は、サーバへの接続からワークスペースのログインの応答まで
 */
export type ReconnectOptions = {
  initialIntervalMs: number
  maxIntervalMs: number
  attemptTimeoutMs: number
}

/** 接続し直す間隔と試行の上限の既定 (2026-12-16 に決めた値) */
export const defaultReconnectOptions: ReconnectOptions = {
  initialIntervalMs: 1000,
  maxIntervalMs: 30_000,
  attemptTimeoutMs: 15_000,
}

/** n 回目 (1 から) の再試行の前に待つ時間 */
export function reconnectIntervalMs(
  n: number,
  { initialIntervalMs, maxIntervalMs }: ReconnectOptions
): number {
  return Math.min(initialIntervalMs * 2 ** (n - 1), maxIntervalMs)
}

/**
 * pinipi の connect に signal を渡して接続し、接続が返ったあとも signal の中断で接続を終えるように結び付ける。
 * 呼ぶ側は signal を中断するだけで、握手の途中でもログインの途中でも接続を終えられる (接続の値を外に持たなくてよい)
 */
async function connectUntil(
  c2c: C2cCommunicator,
  settings: ConnectionSettings,
  signal: AbortSignal
): Promise<C2cConnection> {
  const connection = await c2c.connect({ ...settings, signal })
  // pinipi は connect が返る前に signal のリスナを外すので、その間の中断はここで拾う
  if (signal.aborted) {
    connection.hac.abort()
    throw signal.reason
  }
  const abortConnection = () => connection.hac.abort()
  signal.addEventListener('abort', abortConnection, { once: true })
  connection.hac.signal.addEventListener(
    'abort',
    () => signal.removeEventListener('abort', abortConnection),
    { once: true }
  )
  return connection
}

/** signal が中断されるまで待つ */
function waitAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
    } else {
      signal.addEventListener('abort', () => resolve(), { once: true })
    }
  })
}

/** 読み込んだプラグインの、画面の側で定義と照合し、追跡用の面を作るのに要るもの */
export type LoadedPluginInfo = {
  name: string
  format: PluginFormat
  /** 自分と推移的な依存先の名前 */
  dependencies: string[]
  /** core の関数の名前 */
  coreFns: string[]
  /** 端末の部分の、画面から呼ぶ書く関数の名前 */
  deviceFns: string[]
  /** 端末の部分の、画面から呼ぶ読むだけの関数の名前 */
  deviceReads: string[]
  /** 送り手が送ってよい type の名前 (`.sendable`。change sender) */
  sendable: string[]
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
  /** プラグインの端末固有の設定が変わった */
  deviceLocalChanged: { plugin: string }
  /** この端末での状態が変わった中身 (blob) */
  blobsChanged: { blobs: { blob: string; state: BlobState }[] }
  /** コアの形式の版が合わない ally。`version` は ally の値が JSON の値でなければ null */
  incompatibleAlly: { allyId: string; version: JsonValue }
  /** 投函口から取り出した投函を捨てた (change sender) */
  dropRejected: DropIntakeEvents['dropRejected']
  /** この端末が読めなかった投函がある (change sender) */
  dropsMissed: DropIntakeEvents['dropsMissed']
}

/** ハンドルの `listSenders` の結果 (change sender の Decision 2) */
export type SenderListing = {
  /**
   * 送り手の一覧に、投函口に登録が残っているか (`onServer`) を添えたもの。
   * 接続していなければ `onServer` は null
   */
  senders: (SenderView & { onServer: boolean | null })[]
  /** 投函口にあって送り手の一覧に無い投函者 (ほかの端末の登録がまだ届いていないだけのこともある)。接続していなければ null */
  serverOnly: { dropperId: string; registeredAt: number }[] | null
}

type C2cCommunicator = ExtractAnnotatedPropTypes<
  typeof c2cCommunicatorI
>['instance']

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

/** 読み込んだプラグインの端末固有の設定の宣言 (プラグインの名前 → 宣言) */
function deviceLocalDecls(pluginManager: {
  getPluginNames(): string[]
  getPluginByName(name: string): LoadedPlugin<any> | undefined
}) {
  return new Map(
    pluginManager
      .getPluginNames()
      .map((name) => [name, pluginManager.getPluginByName(name)!.deviceLocal])
  )
}

export type OpenedWorkspace = Awaited<ReturnType<typeof openWorkspace>>

/**
 * ワークスペースを開く (本体の側)。DI のスコープを組み立て、渡した定義と user プラグインを読み込み、未適用の operation を再試行し、
 * 同期を用意してから接続を始めて、接続の終わりを待たずにハンドルを返す。operation は渡した actorId で記録する。
 * 中身 (blob) の DB は、読み込みと再試行に成功した後で開き始め、待たない (開けなくても、`blobs` の口だけが失敗する)。
 * - 組み立てに失敗したら、`storage` が返した接続を閉じてから reject する
 * - 読み込みか再試行に失敗したら、ログと DB を閉じてから reject し、接続を始めない
 *
 * @param options.storage ワークスペース DB の接続を開いて返す
 * @param options.mode `storage` が返す DB を新しく作ったか、既存の DB を開いたか (開く経路では、空の DB を初期化しない)
 * @param options.actorId operation を記録する actorId。新しく作った DB には新しい actorId を渡す
 * @param options.user ログイン中のユーザの初期値。規則に合わなければ reject する
 * @param options.checkReadScope プラグインの読む範囲を検査するか
 * @param options.blobs 中身の DB の保存先と、端末に 1 つの取り寄せの列
 * @param options.firing 鳴らす土台の保存先の口と、このワークスペースの予約の範囲。null なら鳴らす一覧を写さない
 */
export async function openWorkspace({
  connection: initialSettings,
  plugins: pluginDefs,
  storage,
  mode,
  actorId,
  user: initialUser,
  checkReadScope,
  reconnect = defaultReconnectOptions,
  blobs: {
    storage: blobStorage,
    values: deviceValuesDb,
    device: blobDevice,
    options: blobOptions,
  },
  firing = null,
}: {
  /** 接続の設定。パスワードの無い (読めない) 設定なら、`reconnectWith` まで接続を試さない。つながない設定なら、接続を試さない */
  connection: StoredConnection | LocalConnection
  plugins: readonly PluginDefinition<any>[]
  storage: () => Promise<SqlConnection>
  mode: DbOpenMode
  actorId: string
  user: string | null
  checkReadScope: boolean
  /** 接続し直す間隔と試行の上限。省略すると既定 */
  reconnect?: ReconnectOptions
  blobs: {
    storage: BlobStorage
    /** プラグインの端末固有の設定を置く端末固有の DB (持ち主は呼ぶ側。ハンドルは閉じない) */
    values: LocalDb
    device: BlobDevice
    options?: BlobOptions
  }
  firing?: {
    port: FiringPort
    scope: Omit<FiringScope, 'plugin'>
  } | null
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
    // 端末の部分を作る前に、使われない端末固有の設定を消す
    await pruneDeviceLocal(deviceValuesDb, deviceLocalDecls(pluginManager))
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
  const events = createTypedEventTarget<WorkspaceEvents>()
  const references = createBlobReferences({
    sqlStore,
    pluginManager,
    pluginRuntime,
    operationLog,
  })
  const deviceLocal = createDeviceLocalStore({
    db: deviceValuesDb,
    decls: deviceLocalDecls(pluginManager),
    onChanged(plugin) {
      if (closing) {
        return
      }
      events.dispatchEvent('deviceLocalChanged', { detail: { plugin } })
      firings?.onDeviceLocalChanged(plugin)
      blobs.onDeviceLocalChanged(plugin).catch((error: unknown) => {
        console.error('failed to resume fetching blobs', error)
      })
    },
  })
  const devices = createDeviceHost({
    plugins: [...loadedPlugins.values()],
    usesBlobs: (name) => references.plugins.has(name),
    coreOf: ({ name }) => exposed[name]!.core,
    deviceLocal,
    blobs: () => blobs,
  })
  const blobs = createWorkspaceBlobs({
    storage: blobStorage,
    devices,
    openSqlStore,
    describeFailure: failureOf,
    c2c,
    device: blobDevice,
    references,
    getDependencies: (name) => pluginManager.getDependencies(name),
    search: pluginRuntime.search,
    options: blobOptions ?? defaultBlobOptions,
    onChanged(changes) {
      events.dispatchEvent('blobsChanged', { detail: { blobs: changes } })
    },
  })
  const firings = firing
    ? createFiringMirror({
        port: firing.port,
        scope: firing.scope,
        devices,
        getDependencies: (name) => pluginManager.getDependencies(name),
      })
    : undefined
  const loadedPluginInfos: LoadedPluginInfo[] = [...loadedPlugins].map(
    ([name, plugin]) => ({
      name,
      format: describePluginFormat(plugin),
      dependencies: [...pluginManager.getDependencies(name)],
      coreFns: Object.keys(plugin.core),
      deviceFns: devices.fnsOf(name).actions,
      deviceReads: devices.fnsOf(name).reads,
      sendable: [...plugin.sendable],
    })
  )

  // 投函口からの取り込み (change sender)。取り出しと照らし直しを 1 本の列で行う
  const dropIntake = createDropIntake({
    applyDropped: (drops) => pluginRuntime.applyDropped(drops),
    local: deviceValuesDb,
    now: () => Date.now(),
    dispatch(type, detail) {
      if (closing) {
        return
      }
      if (type === 'dropRejected') {
        events.dispatchEvent('dropRejected', {
          detail: detail as DropIntakeEvents['dropRejected'],
        })
      } else {
        events.dispatchEvent('dropsMissed', {
          detail: detail as DropIntakeEvents['dropsMissed'],
        })
      }
    },
  })
  /** 接続していて同期を許した接続 (投函を取り出してよい接続)。無ければ undefined */
  let dropConnection: C2cConnection | undefined
  /** `dropConnection` のサーバの URL (送り手の資格に入れる) */
  let dropServerUrl: string | undefined
  /** sender を読み込んでいなければ、投函の取り込みも送り手の登録の後追いもしない (送り手の一覧を読めないため) */
  const senderLoaded = pluginManager.getPluginByName('sender') !== undefined
  /**
   * 投函を取り込めるか (change sender の Decision 9)。接続して確かめるまでは `unknown`。
   * 投函の暗号の無い実行環境では `unsupported` で、端末どうしの同期で取り込まれた operation を受け取る
   */
  let dropIntakeState: 'unknown' | 'supported' | 'unsupported' = 'unknown'
  /** 今の接続で投函を取り出す。投函の暗号の無い実行環境では取り出さない (Decision 9) */
  function pullDrops(connection: C2cConnection) {
    if (!senderLoaded) {
      return
    }
    void (async () => {
      if (connection !== dropConnection) {
        return
      }
      const supported = await connection.dropSupported()
      dropIntakeState = supported ? 'supported' : 'unsupported'
      if (!supported || connection !== dropConnection) {
        return
      }
      await dropIntake.pull(connection)
    })().catch((error: unknown) => {
      if (!closing && connection === dropConnection) {
        console.warn('failed to take in the drops', error)
      }
    })
  }
  function recheckDrops() {
    if (!senderLoaded) {
      return
    }
    dropIntake.recheck().catch((error: unknown) => {
      if (!closing) {
        console.warn('failed to recheck the pending drops', error)
      }
    })
  }
  const senderCore = () =>
    exposedOf('sender').core as {
      listSenders(): Promise<SenderView[]>
    }
  // 取り消しの後追いの列 (同時に 1 つだけ)
  const revocationQueue = createQueue()
  /**
   * `sender` で取り消し済みなのに投函口に残る投函者を、投函口でも取り消す (後追い)。
   * 接続して同期を許したあとと、接続中に `sender` が変わったときに行う
   */
  function followUpRevocations(connection: C2cConnection) {
    if (!senderLoaded) {
      return
    }
    revocationQueue(async () => {
      if (connection !== dropConnection) {
        return
      }
      const revoked = new Set(
        (await senderCore().listSenders())
          .filter(({ revoked }) => revoked)
          .map(({ senderId }) => senderId)
      )
      if (revoked.size <= 0) {
        return
      }
      for (const { dropperId } of await connection.listDroppers()) {
        if (revoked.has(dropperId)) {
          await connection.revokeDropper(dropperId)
        }
      }
    }).catch((error: unknown) => {
      if (!closing && connection === dropConnection) {
        console.warn('failed to revoke the droppers of revoked senders', error)
      }
    })
  }

  // 閉じるときに明示的に外すリスナ
  const listenerAborts = [
    pluginRuntime.addEventListener('changed', ({ detail }) => {
      events.dispatchEvent('changed', { detail: { plugins: detail.plugins } })
      // 送り手の登録か取り消しが届いたら、保留した投函を照らし直す
      if (detail.plugins.includes('sender')) {
        recheckDrops()
        if (dropConnection) {
          followUpRevocations(dropConnection)
        }
      }
      blobs.onPluginsChanged(detail.plugins)
      firings?.onPluginsChanged(detail.plugins)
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
    c2c.addEventListener('dropsAvailable', ({ detail }) => {
      if (detail.connection === dropConnection) {
        pullDrops(detail.connection)
      }
    }),
  ]
  recheckDrops()

  // 閉じた印と、閉じ終わり
  let closing = false
  const closed = Promise.withResolvers<void>()
  function assertOpen() {
    if (closing) {
      throw new WorkspaceClosedError()
    }
  }

  // 接続の状態
  /** パスワードの無い設定の失敗の状態 */
  const passwordMissing: ConnectionState = {
    status: 'failed',
    stage: 'password',
    retrying: false,
  }
  let state: ConnectionState = isLocalConnection(initialSettings)
    ? { status: 'local' }
    : connectionSettingsOf(initialSettings) === null
      ? passwordMissing
      : { status: 'connecting' }
  function setState(next: ConnectionState) {
    state = next
    events.dispatchEvent('connectionChanged', { detail: { state: next } })
  }
  // 今の接続の設定。替えるたびに新しい値にし、試行は自分が始まったときの値と同じかで、設定を替えられたかを見分ける
  // つながないワークスペースは設定を持たず (null)、接続の試行のループを始めない (`runConnection`)。
  // つながないかは、この値の 1 つから導く (`startConnection` で設定を持つと、普通のハンドルと同じになる。change connect-local-workspace)
  let settings: StoredConnection | null = isLocalConnection(initialSettings)
    ? null
    : { ...initialSettings }
  // 今の試行の AbortController と、次の試行までの待ちを終える関数。閉じる処理と設定を替える処理だけが外から使う
  let currentAttempt: AbortController | undefined
  let endWait: (() => void) | undefined

  type AttemptOutcome = { retry: boolean; connected: boolean }

  /**
   * 1 回の接続の試行。始まったときの設定を最後まで使う。識別子を読み、接続してログインし、接続済みになったら、その接続が終わるまで続く。
   * ワークスペースのログインでは保存した識別子を送り、保存していなければ受け取った識別子を保存してから、同期を許して接続済みにする。
   * 接続し直すかを返す (サーバの拒否なら接続し直さない)。試行を終える手段は signal の中断だけで、上限・閉じる処理・設定を替える処理がそれを使う。
   * 打ち切られても、pinipi の connect の決着を待ってから終わる (導出は途中で止まらず、その間の次の connect は失敗するため)。
   * 試行が終わったあとに残る処理は無い (接続は finally で終える) ので、前の試行の後始末が次の試行の状態を書くことは無い
   */
  async function attempt(
    controller: AbortController,
    own: StoredConnection,
    usable: ConnectionSettings
  ): Promise<AttemptOutcome> {
    const { signal } = controller
    // 試行の中から状態を書く口。閉じたあとと、設定を替えられたあとは何もしない (閉じたと、次の試行の接続中を上書きしない)
    const isCurrent = () => !closing && settings === own
    const report = (next: ConnectionState) => {
      if (isCurrent()) {
        setState(next)
      }
    }
    let stage: ConnectionStage = 'connect'
    let connection: C2cConnection | undefined
    const failed = (retry: boolean, cause: unknown): AttemptOutcome => {
      if (isCurrent()) {
        console.warn(`failed to connect to the workspace (${stage})`, cause)
      }
      report({ status: 'failed', stage, retrying: retry })
      return { retry, connected: false }
    }
    // 応答を受けてから次の段階に進むまでの間に接続が終わっても、待っている要求が無いので reject では知れない。各段階の後で確かめる
    const assertConnectionAlive = () => {
      if (connection?.hac.signal.aborted) {
        throw new Error('disconnected')
      }
    }
    try {
      // サーバのログインのあとで読むと、exclusive の待ちがサーバの認証の上限に掛かりうるので、接続の前に読む。
      // 端末の中の待ちなので、試行の上限には含めない
      const storedWorkspaceId = await operationLog.exclusive(() =>
        readWorkspaceId(sqlStore)
      )
      // 読む間に閉じていたら、下の connect が (signal が中断済みなので) 接続を開かずに reject する
      let workspaceId: string
      const timer = setTimeout(
        () => controller.abort(new Error('the connection attempt timed out')),
        reconnect.attemptTimeoutMs
      )
      try {
        connection = await connectUntil(c2c, usable, signal)
        stage = 'serverLogin'
        const serverLoggedIn = await connection.loginServer()
        assertConnectionAlive()
        if (!serverLoggedIn) {
          return failed(false, new Error('the server rejected the login'))
        }
        stage = 'workspaceLogin'
        const workspaceLogin =
          await connection.loginWorkspace(storedWorkspaceId)
        assertConnectionAlive()
        switch (workspaceLogin.result) {
          case 'loggedIn':
            workspaceId = workspaceLogin.workspaceId
            break
          case 'rejected':
            return failed(false, new Error('the workspace rejected the login'))
          case 'workspaceIdMismatch':
            stage = 'workspaceId'
            return failed(
              false,
              new Error(
                'the workspace on the server is not the one this workspace DB belongs to'
              )
            )
          default: {
            const neverResult: never = workspaceLogin
            throw new Error(`invalid result: ${JSON.stringify(neverResult)}`)
          }
        }
      } finally {
        clearTimeout(timer)
      }
      if (storedWorkspaceId === null) {
        // 途中で閉じても、サーバの照合を通った識別子なので保存は終える (閉じる処理が exclusive の中の書き込みを待つ)
        await operationLog.exclusive(async () => {
          // 待つ間に設定を替えられていたら、替える前のサーバの識別子を残さない
          if (settings !== own) {
            throw new Error('the connection settings were changed')
          }
          await saveWorkspaceId(sqlStore, workspaceId)
        })
        assertConnectionAlive()
      }
      operationSync.allowSync()
      blobs.allowSync()
      report({ status: 'connected' })
      dropConnection = connection
      dropServerUrl = usable.server.url
      pullDrops(connection)
      followUpRevocations(connection)
      await waitAbort(connection.hac.signal)
      report({ status: 'disconnected' })
      return { retry: true, connected: true }
    } catch (error) {
      return failed(true, error)
    } finally {
      if (dropConnection === connection) {
        dropConnection = undefined
        dropServerUrl = undefined
      }
      connection?.hac.abort()
    }
  }

  /**
   * 試行を 1 本ずつ繰り返す。前の試行が終わり切ってから、接続し直すなら間隔を待って次の試行を始める。
   * 接続し直さない失敗のあとは、設定を替えられるまで待つ。設定を替えられたら、待たずに、間隔を最初に戻して始める。閉じたら止める
   */
  async function runConnection() {
    let retries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    for (;;) {
      const own = settings
      if (own === null) {
        return
      }
      const usable = connectionSettingsOf(own)
      if (usable === null) {
        // パスワードの無い設定では接続を試さず、設定を替えられるか閉じるまで待つ
        if (state !== passwordMissing) {
          setState(passwordMissing)
        }
        await new Promise<void>((resolve) => {
          endWait = resolve
        })
        endWait = undefined
        if (closing) {
          return
        }
        retries = 0
        continue
      }
      if (state.status !== 'connecting') {
        setState({ status: 'connecting' })
      }
      const controller = new AbortController()
      currentAttempt = controller
      const outcome = await attempt(controller, own, usable)
      currentAttempt = undefined
      if (closing) {
        return
      }
      if (settings === own) {
        retries = outcome.connected ? 1 : retries + 1
        // 接続し直さない失敗でもループは終えず、設定を替えられるか閉じるまで待つ
        await new Promise<void>((resolve) => {
          endWait = resolve
          if (outcome.retry) {
            timer = setTimeout(resolve, reconnectIntervalMs(retries, reconnect))
          }
        })
        endWait = undefined
        clearTimeout(timer)
        if (closing) {
          return
        }
      }
      if (settings !== own) {
        retries = 0
      }
    }
  }

  // ログイン中のユーザの切り替え (login と logout) の列
  const userQueue = createQueue()
  /** handle を user にした `user.register` を記録する (ログインと送り手の登録が使う。operation の user は handle) */
  function registerUserAs(handle: string, displayName: string) {
    return pluginRuntime
      .operateAs({ user }, handle)
      .user.register(handle, displayName)
  }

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

  if (settings !== null) {
    runConnection().catch((e: unknown) => console.error(e))
  }

  return {
    /** ワークスペースの名前 (開いたときの文字列のまま) */
    workspaceName: isLocalConnection(initialSettings)
      ? initialSettings.local.name
      : initialSettings.workspace.name,
    /** 読み込んだプラグイン (依存先として読み込んだものと user を含む)。開いた後は変わらない */
    plugins: loadedPluginInfos,
    addEventListener: events.addEventListener,
    /** 接続の状態 */
    getConnection(): ConnectionState {
      return state
    },
    /**
     * 接続の設定を替え、今の接続か試行を終えて、新しい設定ですぐに接続し直す (接続し直さない失敗のあとでも)。
     * 返る時点で接続の状態は接続中。DB・公開面・ログイン中のユーザは変わらない。閉じたあとは何もしない
     */
    reconnectWith(next: ConnectionSettings): void {
      if (closing) {
        return
      }
      if (settings === null) {
        throw new LocalWorkspaceError()
      }
      settings = { ...next }
      setState({ status: 'connecting' })
      currentAttempt?.abort(new Error('the connection settings were changed'))
      endWait?.()
    },
    /**
     * つながないハンドルに接続の設定を持たせ、接続を始める (本体の側だけの口。端末の層の `connectLocal` だけが使う)。
     * 返る時点で接続の状態は接続中で、その後は最初から設定を持って開いたハンドルと同じに振る舞う。
     * つながないハンドルでなければ `AlreadyConnectedError`。閉じたあとは何もしない
     */
    startConnection(next: ConnectionSettings): void {
      if (closing) {
        return
      }
      if (settings !== null) {
        throw new AlreadyConnectedError()
      }
      settings = { ...next }
      setState({ status: 'connecting' })
      runConnection().catch((e: unknown) => console.error(e))
    },
    /** ワークスペース DB がサーバのワークスペースの識別子を持つか (本体の側だけの口。`connectLocal` が、作る前に確かめる) */
    async hasWorkspaceId(): Promise<boolean> {
      assertOpen()
      return (
        (await operationLog.exclusive(() => readWorkspaceId(sqlStore))) !== null
      )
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
    /** 検索する (`pluginRuntime.search`) */
    async search(
      tree: SearchTree,
      page: SearchPage,
      signal?: AbortSignal
    ): Promise<SearchResult> {
      assertOpen()
      return await pluginRuntime.search(tree, page, signal)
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
            registerAs: registerUserAs,
          },
          handle,
          displayName
        )
      )
    },
    /** 端末の部分の関数を呼ぶ (`actions` は書く関数、`reads` は読むだけの関数) */
    device: {
      async call(plugin: string, fn: string, args: unknown[]) {
        assertOpen()
        return await devices.call(plugin, fn, args)
      },
      async read(plugin: string, fn: string, args: unknown[]) {
        assertOpen()
        return await devices.read(plugin, fn, args)
      },
    },
    /** 端末固有の設定 (「この端末だけの設定」の画面) */
    deviceLocal: {
      /** 読み込んだプラグインの宣言の鍵ごとの、理由と今の値の大きさ */
      async describe(): Promise<DeviceLocalEntry[]> {
        assertOpen()
        return await deviceLocal.describe()
      },
      /** 鍵の値を消す */
      async clear(plugin: string, key: string): Promise<void> {
        assertOpen()
        await deviceLocal.clear(plugin, key)
      },
    },
    /**
     * 送り手を登録し、送り手に渡す資格の文字列を返す (change sender の Decision 2)。資格は署名の秘密鍵を含むので、端末は保存しない。
     * ログインしていない・接続していない・投函の暗号が無い・handle が規則に合わないか、人か取り消されていない送り手に使われている・
     * `allowed` が空か、読み込んでいないか送ってよいと宣言されていない type がある、のどれかなら、何も登録せずに失敗する。
     * 投函口に投函者を登録してから `sender.register` を記録し、handle が user の一覧に無ければ handle を user にした `user.register` を記録する。
     * 記録に失敗したら、`sender.register` を記録できていれば `sender.revoke` を記録し、投函者の取り消しを試みて失敗する。
     * `login` と `logout` と同じ列で行う (途中でログイン中のユーザが変わらないため)
     */
    async registerSender(request: {
      handle: string
      displayName: string
      allowed: SenderAllowedType[]
    }): Promise<string> {
      assertOpen()
      return await userQueue(async () => {
        if (currentUser.get() === null) {
          throw new Error('log in before registering a sender')
        }
        const connection = dropConnection
        const url = dropServerUrl
        if (!connection || url === undefined) {
          throw new Error('connect to the server before registering a sender')
        }
        if (!(await connection.dropSupported())) {
          throw new Error('this runtime cannot use the drop box')
        }
        const { handle, displayName } = request
        if (!isValidHandle(handle)) {
          throw new Error(`invalid handle: ${handle}`)
        }
        const allowed = request.allowed.map(({ plugin, type }) => ({
          plugin,
          type,
        }))
        if (allowed.length <= 0) {
          throw new Error('a sender needs at least one type to send')
        }
        for (const { plugin, type } of allowed) {
          if (!pluginManager.getPluginByName(plugin)?.sendable.includes(type)) {
            throw new Error(`${plugin}.${type} is not declared as sendable`)
          }
        }
        const senders = await senderCore().listSenders()
        if (
          senders.some((sender) => sender.handle === handle && !sender.revoked)
        ) {
          throw new Error(`the handle ${handle} is used by another sender`)
        }
        // 取り消した送り手の handle は使い回せる (user の一覧には残る)
        const userExists = (await userFace.core.getUser(handle)) !== null
        if (userExists && !senders.some((sender) => sender.handle === handle)) {
          throw new Error(`the handle ${handle} is used by a person`)
        }
        const dropper = await connection.registerDropper()
        const actor = crypto.randomUUID()
        const senderFace = exposedOf('sender').operator as {
          register(body: {
            senderId: string
            publicKey: string
            actor: string
            handle: string
            displayName: string
            allowed: SenderAllowedType[]
          }): Promise<void>
          revoke(senderId: string): Promise<void>
        }
        let registered = false
        try {
          await senderFace.register({
            senderId: dropper.dropperId,
            publicKey: dropper.publicKey,
            actor,
            handle,
            displayName,
            allowed,
          })
          registered = true
          if (!userExists) {
            await registerUserAs(handle, displayName)
          }
        } catch (error) {
          if (registered) {
            await senderFace.revoke(dropper.dropperId).catch((e: unknown) => {
              console.warn('failed to revoke the half-registered sender', e)
            })
          }
          await connection
            .revokeDropper(dropper.dropperId)
            .catch((e: unknown) => {
              console.warn('failed to revoke the dropper', e)
            })
          throw error
        }
        return encodeSenderCredential({
          url,
          dropper: dropper.credential,
          actor,
          handle,
          allowed,
        })
      })
    },
    /**
     * 送り手を取り消す。`sender.revoke` を記録してから、投函者の登録の取り消しを試みる (失敗しても、operation で全端末が取り込みをやめ、
     * 接続したときの後追いで投函口からも取り消す)
     */
    async revokeSender(senderId: string): Promise<void> {
      assertOpen()
      const senderFace = exposedOf('sender').operator as {
        revoke(senderId: string): Promise<void>
      }
      await senderFace.revoke(senderId)
      const connection = dropConnection
      if (connection) {
        await connection.revokeDropper(senderId).catch((e: unknown) => {
          console.warn('failed to revoke the dropper', e)
        })
      }
    },
    /** 投函を取り込めるか。接続して確かめるまでは `unknown`、投函の暗号の無い実行環境では `unsupported` */
    getDropIntake(): 'unknown' | 'supported' | 'unsupported' {
      return dropIntakeState
    },
    /** 送り手の一覧に、投函口に登録が残っているかを添えて返す。投函口にあって一覧に無い投函者も返す */
    async listSenders(): Promise<SenderListing> {
      assertOpen()
      const senders = await senderCore().listSenders()
      const connection = dropConnection
      const droppers = connection ? await connection.listDroppers() : null
      const onServer = new Set(droppers?.map(({ dropperId }) => dropperId))
      const known = new Set(senders.map(({ senderId }) => senderId))
      return {
        senders: senders.map((sender) => ({
          ...sender,
          onServer: droppers ? onServer.has(sender.senderId) : null,
        })),
        serverOnly: droppers
          ? droppers
              .filter(({ dropperId }) => !known.has(dropperId))
              .map(({ dropperId, registeredAt }) => ({
                dropperId,
                registeredAt,
              }))
          : null,
      }
    },
    /** 中身 (blob) の口 */
    blobs: {
      beginImport: blobs.beginImport,
      appendImport: blobs.appendImport,
      finishImport: blobs.finishImport,
      abortImport: blobs.abortImport,
      open: blobs.open,
      readChunk: blobs.readChunk,
      states: blobs.states,
      list: blobs.list,
      progress: blobs.progress,
      discard: blobs.discard,
    },
    /** ログアウトする (ログイン中のユーザを null にする)。`login` と同じ列で行う */
    async logout(): Promise<void> {
      assertOpen()
      await userQueue(async () => currentUser.set(null))
    },
    /**
     * 閉じる。閉じた印を立て (以後の `login` と `logout` は失敗する)、接続の状態を閉じたにして知らせ、接続を終え、
     * それより前に受け付けた `login` と `logout` が終わってから (その変化は知らせる)、足したリスナを外し、中身の口と中身の DB を閉じ、
     * 実行中の operation の記録と適用が終わってから、ログと DB を閉じる。2 回目以降は 1 回目と同じ Promise を返す
     */
    close(): Promise<void> {
      if (closing) {
        return closed.promise
      }
      // 閉じた印を、閉じたの知らせを出す前に立てる (知らせのリスナから呼ばれた close が、同じ Promise を返すように)
      closing = true
      setState({ status: 'closed' })
      // 今の試行と再試行の待ちを打ち切る (試行の決着は待たない)
      currentAttempt?.abort(new WorkspaceClosedError())
      endWait?.()
      // 待っている `open` と、入れている途中のものを、ここで決着させる
      const blobsClosed = Promise.allSettled([blobs.close(), firings?.close()])
      void (async () => {
        // 受け付けた login と logout の変化を知らせてから、リスナを外す (外してから終わると、成功した login が知らされない)
        await userQueue(async () => {})
        for (const abort of listenerAborts) {
          abort.abort()
        }
        // 中身の口はログの列を使うので、ログより先に閉じる
        const [blobsResult] = await blobsClosed
        // 取り込みはログの列と端末固有の DB を使うので、ログより先に止める (端末固有の DB は呼ぶ側が閉じる)
        await dropIntake.close()
        await operationLog.close()
        await connection.close()
        if (blobsResult.status === 'rejected') {
          throw blobsResult.reason
        }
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
 * 始めてから `timeoutMs` が過ぎても終わらなければ、接続を (握手の途中でも) 打ち切り、「結果が分からない」(`ResultUnknownError`) で reject する
 */
export async function createWorkspaceOnServer(
  settings: ConnectionSettings,
  options: { timeoutMs?: number } = {}
): Promise<void> {
  const c2c = await createCommunicator()
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new ResultUnknownError()),
    options.timeoutMs ?? createWorkspaceTimeoutMs
  )
  let connection: C2cConnection | undefined
  try {
    connection = await connectUntil(c2c, settings, controller.signal)
    if (!(await connection.loginServer())) {
      throw new Error('failed to log in to the server')
    }
    if (!(await connection.createWorkspace())) {
      throw new WorkspaceExistsError()
    }
  } catch (error) {
    // 上限で打ち切ったなら、続きの失敗 (終えた接続での失敗) でなく、結果が分からないとして reject する
    if (controller.signal.aborted) {
      throw controller.signal.reason
    }
    throw error
  } finally {
    clearTimeout(timer)
    connection?.hac.abort()
  }
}
