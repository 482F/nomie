import { expect, vi } from 'vitest'
import * as di from '@my/util/di/injectable.ts'
import { initSqlStore } from './sql-store.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import {
  c2cCommunicatorI,
  type C2cConnection,
} from '@nomie/client-core/communicator/interface.ts'
import {
  currentUserI,
  initCurrentUser,
  type CurrentUser,
} from '@nomie/client-core/current-user.ts'
import {
  initOperationLog,
  operationLogI,
} from '@nomie/client-core/operation-log.ts'
import {
  initOperationSync,
  operationSyncI,
} from '@nomie/client-core/operation-sync.ts'
import {
  initPluginManager,
  pluginManagerI,
} from '@nomie/client-core/plugin-manager.ts'
import {
  initPluginRuntime,
  pluginRuntimeI,
} from '@nomie/client-core/plugin-runtime.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import { initWebsocketClient } from '@pinipi/client/communicator/websocket.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import { initWebsocketServer } from '@pinipi/server/communicator/websocket.ts'
import { controllerI, initController } from '@pinipi/server/controller.ts'
import { createWorkspaceName } from '@pinipi/server/type/workspace-name.ts'
import { initWorkspaceRepository } from '@pinipi/server/workspace/repository/sql.ts'
import { initSerialSqlStore } from '@my/util/sql-store/serial.ts'
import { initSystemClock } from '@pinipi/server/clock.ts'
import { initDropRepository } from '@pinipi/server/drop/repository.ts'
import {
  defaultDropConfig,
  initDropService,
  type DropConfig,
} from '@pinipi/server/drop/service.ts'
import { initWorkspaceService } from '@pinipi/server/workspace/service.ts'
import {
  loadPlugins,
  type OperationLog,
  type PluginManager,
  type PluginRuntime,
} from './client-core.ts'

// 複数の端末 (クライアント) の結合テスト用のハーネス。
// pinipi の中継サーバと、DI のスコープを分けた複数のクライアントを、vitest のプロセスの中に立てる。
// 各端末は currentUser・operationLog・pluginRuntime・operationSync を持ち、接続すると operation を同期する。
//
// @example
// const server = await startRelayServer(48700)
// const workspace = createWorkspace(server)
// const a = await workspace.join(builtinPluginDefs)
// const b = await workspace.join(builtinPluginDefs)
// await workspace.waitForAllies()
// await a.exposed.tag.operator.saveTag('todo', 'red') // b にも届く

export type C2cCommunicator = ExtractAnnotatedPropTypes<
  typeof c2cCommunicatorI
>['instance']
type OperationSync = ExtractAnnotatedPropTypes<
  typeof operationSyncI
>['instance']
export type C2cHandlers = Parameters<C2cCommunicator['handle']>[0]

/** 端末ごとの設定 */
export type ClientOptions = {
  /** 省略すると端末ごとにランダムに作る */
  actorId?: string
  /** 差分の応答の上限の件数 */
  diffLimit?: number
  /** ally の応答を待つ時間の上限 */
  responseTimeoutMs?: number
  /** ログイン中のユーザの初期値。省略すると null。端末の `currentUser.set` で変える */
  user?: string | null
}

/** 接続前から ally の追加・削除を記録する。切断時には removed が届くので、切断後は空になる */
function trackAllies(c2c: C2cCommunicator) {
  const allyIds = new Set<AllyId>()
  c2c.addEventListener('updateAllies', ({ detail }) => {
    for (const { type, allyId } of detail) {
      if (type === 'added') {
        allyIds.add(allyId)
      } else {
        allyIds.delete(allyId)
      }
    }
  })
  return allyIds
}

// サーバのパスワード。hash は pass を salt / stretchingNum / hashAlgorithm でハッシュ化した値
const serverPass = {
  pass: 'pass',
  hash: 'bfb2331151d805c5e7e7d737670239d74815fa655ccfb60a9bd1d8e66bdd39ea80045e3801f7ef494e1b990ee7426f52e32e5b354c7c1da649ccd81de15114df',
  salt: 'salt',
  stretchingNum: 2,
  hashAlgorithm: 'SHA-512',
} as const

export type RelayServer = Awaited<ReturnType<typeof startRelayServer>>

/**
 * pinipi の中継サーバを localhost:port に立てる。サーバのデータは、`fileName` を渡せばそのファイルに、省略するとメモリ上にだけ持つ。
 * vitest は spec ファイルを並列に実行するので、ポートは spec ファイルごとに分ける。
 * `dropConfig` で投函口の設定 (期限など) の一部を替えられる
 */
export function startRelayServer(
  port: number,
  fileName = ':memory:',
  dropConfig: Partial<DropConfig> = {}
) {
  return new Promise<{ url: string; pass: string; close: () => void }>(
    (resolve, reject) =>
      di
        .main(
          {
            dependencies: { controller: controllerI },
            init(scope) {
              scope
                .init(initWebsocketServer, 'localhost', port, false)
                .init(initSqlStore, fileName)
                // pinipi のサーバは、DB の文を 1 本の列に通す (pinipi の change drop-box)
                .init(initSerialSqlStore)
                .init(initWorkspaceRepository)
                .init(initWorkspaceService)
                .init(initSystemClock)
                .init(initDropRepository)
                .init(initDropService, { ...defaultDropConfig, ...dropConfig })
                .init(initController, {
                  hash: serverPass.hash,
                  salt: serverPass.salt,
                  stretchingNum: serverPass.stretchingNum,
                  hashAlgorithm: serverPass.hashAlgorithm,
                })
            },
          },
          async ({ controller }) => {
            const hac = await controller.launch()
            resolve({
              url: `ws://localhost:${port}`,
              pass: serverPass.pass,
              close: () => hac.abort(),
            })
          }
        )
        .catch(reject)
  )
}

/**
 * 中継サーバ上のワークスペースを用意する。名前とパスワードはランダムに作るので、テストごとに作ってよい。
 * `createClient` / `join` のたびに、このワークスペースに参加する別の端末を作る。
 */
export function createWorkspace(server: RelayServer) {
  const connectOptions = {
    server: { url: server.url, pass: server.pass },
    workspace: {
      name: createWorkspaceName(crypto.randomUUID()),
      pass: crypto.randomUUID(),
    },
  } satisfies Parameters<C2cCommunicator['connect']>[0]

  // ワークスペースごとに 1 回だけ作る (pinipi の createWorkspace は既存の名前を上書きせず、偽を返す)
  let created: Promise<boolean> | undefined
  function createOnce(connection: C2cConnection) {
    created ??= connection.createWorkspace().catch((e: unknown) => {
      created = undefined
      throw e
    })
    return created
  }

  const clients: { c2c: C2cCommunicator; allyIds: Set<AllyId> }[] = []
  // communicator ごとの今の接続 (最後の connect が返した値)。disconnect と、テストから接続のメンバを呼ぶのに使う
  const connections = new Map<C2cCommunicator, C2cConnection>()
  function currentConnection(c2c: C2cCommunicator) {
    const connection = connections.get(c2c)
    if (!connection || !c2c.connected) {
      throw new Error('not connected')
    }
    return connection
  }

  /**
   * サーバに接続し、サーバとワークスペースにログインする。切断後に呼べば再び接続する。
   * ワークスペースの識別子は送らない (端末は識別子を保存しない)。ログインの後で `afterLogin` (同期を許す) を呼ぶ
   */
  async function connect(c2c: C2cCommunicator, afterLogin?: () => void) {
    const connection = await c2c.connect(connectOptions)
    connections.set(c2c, connection)
    if (!(await connection.loginServer())) {
      throw new Error('failed to log in to the server')
    }
    await createOnce(connection)
    const login = await connection.loginWorkspace(null)
    if (login.result !== 'loggedIn') {
      throw new Error(`failed to log in to the workspace: ${login.result}`)
    }
    afterLogin?.()
  }

  /** 自身のセッションを終える */
  function disconnect(c2c: C2cCommunicator) {
    connections.get(c2c)?.hac.abort()
  }

  /**
   * 端末を作る。メモリ上の sqlite・プラグイン・operationLog・pluginRuntime・c2c communicator・operationSync を、
   * 端末ごとに別の DI スコープに持つ。プラグインを読み込むが、まだ接続しない (`connect` で接続する)。
   *
   * pinipi のクライアントは物理接続を URL ごとに共有するので、同じサーバの端末は 1 本の WebSocket を使う。
   * 端末ごとの接続 (セッション) は別で、`disconnect` は自身のセッションだけを終える。
   */
  async function createClient<
    const PluginDefs extends { [key in string]: PluginDefinition<any> },
  >(pluginDefs: PluginDefs, options: ClientOptions = {}) {
    const actorId = options.actorId ?? crypto.randomUUID()
    const injecteds = await new Promise<{
      pluginManager: PluginManager
      currentUser: CurrentUser
      operationLog: OperationLog
      pluginRuntime: PluginRuntime
      operationSync: OperationSync
      c2c: C2cCommunicator
    }>((resolve, reject) =>
      di
        .main(
          {
            dependencies: {
              pluginManager: pluginManagerI,
              currentUser: currentUserI,
              operationLog: operationLogI,
              pluginRuntime: pluginRuntimeI,
              operationSync: operationSyncI,
              c2c: c2cCommunicatorI,
            },
            init(scope) {
              // 依存されるものから順に init する
              scope
                .init(initSqlStore, ':memory:')
                .init(initCurrentUser, { initial: options.user })
                .init(initOperationLog, {
                  actorId,
                  // メモリ上の新しい DB
                  mode: 'create',
                  diffLimit: options.diffLimit,
                })
                // テストでは常に読む範囲を検査する
                .init(initPluginManager, { checkReadScope: true })
                .init(initPluginRuntime)
                .init(initWebsocketClient(c2cCommunicatorI))
                .init(initOperationSync, {
                  responseTimeoutMs: options.responseTimeoutMs,
                })
            },
          },
          resolve
        )
        .catch(reject)
    )
    // プラグインを読み込んでから接続する
    const { plugins } = await loadPlugins(injecteds.pluginManager, pluginDefs)
    const { c2c } = injecteds
    const allyIds = trackAllies(c2c)

    const client = {
      ...injecteds,
      actorId,
      plugins,
      /** pluginRuntime で公開したプラグイン。operator はログに記録して consume し、ally に配布する */
      exposed: injecteds.pluginRuntime.expose(plugins),
      /** 同じワークスペースにいる他の端末。接続中の ally の追加・削除を反映する */
      allyIds,
      /** サーバに接続し、サーバとワークスペースにログインして、同期を許す。切断後に呼べば再び接続する */
      connect: () => connect(c2c, () => injecteds.operationSync.allowSync()),
      /** サーバに接続し、サーバとワークスペースにログインするが、同期を許さない (許すのは `operationSync.allowSync`) */
      connectWithoutSync: () => connect(c2c),
      /** 自身のセッションを終える */
      disconnect: () => disconnect(c2c),
    }
    clients.push(client)
    return client
  }

  /**
   * nomie の同期の仕組みを持たない c2c communicator を作り、受信ハンドラを登録して接続する。
   * 同期の相手を、テストで細かく制御したいとき (応答を遅らせる、seq の飛んだ operation を送る、など) に使う。
   * 登録しないハンドラのメソッドは、失敗の応答を返す
   */
  async function joinProbe(handlers: C2cHandlers) {
    const c2c = await new Promise<C2cCommunicator>((resolve, reject) =>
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
    c2c.handle(handlers)
    const allyIds = trackAllies(c2c)
    const probe = {
      c2c,
      allyIds,
      /** ally (1 台) の allyId */
      soleAllyId() {
        const [allyId, ...rest] = allyIds
        if (!allyId || 0 < rest.length) {
          throw new Error(`expected exactly one ally: ${[...allyIds]}`)
        }
        return allyId
      },
      /** ally (1 台) に c2c の RPC を送るクライアント */
      senderToSoleAlly() {
        return currentConnection(c2c).getSender([probe.soleAllyId()])
      },
      /** 今の接続 (接続中だけのメンバを持つ)。接続していなければ throw する */
      connection: () => currentConnection(c2c),
      disconnect: () => disconnect(c2c),
    }
    clients.push(probe)
    await connect(c2c)
    return probe
  }

  return {
    /** このワークスペースの接続の設定 (端末の層で開くときに渡す) */
    settings: connectOptions,
    createClient,
    joinProbe,
    /** 端末を作って接続する */
    async join<
      const PluginDefs extends { [key in string]: PluginDefinition<any> },
    >(pluginDefs: PluginDefs, options: ClientOptions = {}) {
      const client = await createClient(pluginDefs, options)
      await client.connect()
      return client
    },
    /** 接続中の端末が、互いを ally として認識し終えるまで待つ */
    async waitForAllies() {
      await vi.waitFor(() => {
        const connected = clients.filter(({ c2c }) => c2c.connected)
        for (const { allyIds } of connected) {
          expect(allyIds.size).toBe(connected.length - 1)
        }
      })
    },
  }
}
