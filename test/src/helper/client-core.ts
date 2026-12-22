import * as di from '@my/util/di/injectable.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  sqlStoreI,
  type SqlConnection,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { initSqlStore, initSqlStoreWithConnection } from './sql-store.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import {
  currentUserI,
  initCurrentUser,
  type CurrentUser,
} from '@nomie/client-core/current-user.ts'
import type { DbOpenMode } from '@nomie/client-core/db-format.ts'
import {
  initOperationLog,
  operationLogI,
} from '@nomie/client-core/operation-log.ts'
import {
  initPluginManager,
  pluginManagerI,
} from '@nomie/client-core/plugin-manager.ts'
import {
  initPluginRuntime,
  pluginRuntimeI,
} from '@nomie/client-core/plugin-runtime.ts'
import type {
  Operation,
  PluginDefinition,
} from '@nomie/client-core/plugin/type.ts'

export type PluginManager = ExtractAnnotatedPropTypes<
  typeof pluginManagerI
>['instance']
export type OperationLog = ExtractAnnotatedPropTypes<
  typeof operationLogI
>['instance']
export type PluginRuntime = ExtractAnnotatedPropTypes<
  typeof pluginRuntimeI
>['instance']

/**
 * メモリ上の sqlite (sqlStore)・pluginManager・ログイン中のユーザ (currentUser)・operationLog・pluginRuntime を持つ scope でプラグインを読み込む。
 * 通信 (c2c) は使わない。複数の端末で試すときは `./c2c.ts` を使う。
 *
 * - `pluginRuntime.expose(plugins)` の operator は、ログに記録して consume する
 * - `consume` は、ログを介さずに operation を手元で consume する (プラグイン単体のテスト用)
 * - operator が生成する operation の user は、`currentUser` の operator を呼んだ時点の値 (`currentUser.set` で変える)
 *
 * @example
 * const { plugins, consume } = await setupPlugins(builtinPluginDefs)
 * await consume(await plugins.tag.operation.saveTag('name', 'red'))
 */
export async function setupPlugins<
  const PluginDefs extends { [key in string]: PluginDefinition<any> },
>(
  pluginDefs: PluginDefs,
  options: {
    actorId?: string
    diffLimit?: number
    /** ログイン中のユーザの初期値。省略すると null */
    user?: string | null
    /** sqlite のファイル名。省略するとメモリ上の新しい DB */
    fileName?: string
    /** ワークスペース DB を新しく作るか、既存の DB を開くか。省略すると新しく作る */
    mode?: DbOpenMode
    /** ワークスペース DB の接続 (sqlite-wasm など)。渡すと `fileName` は使わない */
    connection?: SqlConnection
  } = {}
) {
  const actorId = options.actorId ?? crypto.randomUUID()
  const connection = options.connection
  const injecteds = await new Promise<{
    sqlStore: SqlStore
    pluginManager: PluginManager
    currentUser: CurrentUser
    operationLog: OperationLog
    pluginRuntime: PluginRuntime
  }>((resolve, reject) =>
    di
      .main(
        {
          dependencies: {
            sqlStore: sqlStoreI,
            pluginManager: pluginManagerI,
            currentUser: currentUserI,
            operationLog: operationLogI,
            pluginRuntime: pluginRuntimeI,
          },
          init(scope) {
            // 依存されるものから順に init する
            ;(connection
              ? scope.init(initSqlStoreWithConnection, connection)
              : scope.init(initSqlStore, options.fileName ?? ':memory:')
            )
              .init(initCurrentUser, { initial: options.user })
              .init(initOperationLog, {
                actorId,
                mode: options.mode ?? 'create',
                diffLimit: options.diffLimit,
              })
              // テストでは常に読む範囲を検査する
              .init(initPluginManager, { checkReadScope: true })
              .init(initPluginRuntime)
          },
        },
        resolve
      )
      .catch(reject)
  )

  return {
    ...injecteds,
    ...(await loadPlugins(injecteds.pluginManager, pluginDefs)),
  }
}

/** プラグインを読み込む。consume は operation を手元で順に適用する */
export async function loadPlugins<
  const PluginDefs extends { [key in string]: PluginDefinition<any> },
>(pluginManager: PluginManager, pluginDefs: PluginDefs) {
  const plugins = await pluginManager.getPlugins(pluginDefs)

  // ログを介さないので、付帯情報は仮の値 (ランダムな id、増えていく lamport、null の user) と、読み込んだスキーマの版を付ける
  const actor = crypto.randomUUID()
  let lamport = 0

  return {
    plugins,
    /** operation を順に consume する (ログや同期を介さない、ローカルでの適用)。body は JSON で往復させる */
    async consume(operations: Operation[]) {
      for (const operation of operations) {
        const plugin = pluginManager.getPluginByName(operation.plugin)
        if (!plugin) {
          throw new Error(`plugin '${operation.plugin}' is not loaded`)
        }
        lamport++
        await plugin.consume({
          ...operation,
          // ログを介す場合と同じく、JSON で往復させた body を consume する
          body: JSON.parse(JSON.stringify(operation.body)) as Operation['body'],
          id: uuidv7(),
          lamport,
          actor,
          user: null,
          version: Object.hasOwn(plugin.schema, operation.type)
            ? plugin.schema[operation.type]!.version
            : 1,
        })
      }
    },
  }
}
