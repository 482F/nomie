import * as di from '@my/util/di/injectable.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { sqlStoreI, type SqlStore } from '@my/util/sql-store/interface.ts'
import { initSqlStore } from '@my/util/sql-store/node-sqlite.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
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
import type { PluginDef } from '@nomie/client-core/plugin/definer/index.ts'
import type { Operation } from '@nomie/client-core/plugin/type.ts'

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
 * メモリ上の sqlite (sqlStore)・pluginManager・operationLog・pluginRuntime を持つ scope にプラグインを登録し、インスタンスを得る。
 * 通信 (c2c) は使わない。複数の端末で試すときは `./c2c.ts` を使う。
 *
 * - `pluginRuntime.expose(plugins)` の operator は、ログに記録して consume する
 * - `consume` は、ログを介さずに operation を手元で consume する (プラグイン単体のテスト用)
 *
 * @example
 * const { plugins, consume } = await setupPlugins(builtinPluginDefs)
 * await consume(await plugins.tag.operator.saveTag('name', 'red'))
 */
export async function setupPlugins<
  const PluginDefs extends { [key in string]: PluginDef },
>(
  pluginDefs: PluginDefs,
  options: {
    actorId?: string
    diffLimit?: number
    /** 現在のユーザを返す関数。省略すると operation の user は null */
    currentUser?: () => string | null
  } = {}
) {
  const actorId = options.actorId ?? crypto.randomUUID()
  const injecteds = await new Promise<{
    sqlStore: SqlStore
    pluginManager: PluginManager
    operationLog: OperationLog
    pluginRuntime: PluginRuntime
  }>((resolve, reject) =>
    di
      .main(
        {
          dependencies: {
            sqlStore: sqlStoreI,
            pluginManager: pluginManagerI,
            operationLog: operationLogI,
            pluginRuntime: pluginRuntimeI,
          },
          init(scope) {
            // 依存されるものから順に init する
            scope
              .init(initSqlStore, ':memory:')
              .init(initPluginManager, scope)
              .init(initOperationLog, {
                actorId,
                diffLimit: options.diffLimit,
                currentUser: options.currentUser,
              })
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

/** プラグインを登録してインスタンスを得る。consume は operation を手元で順に適用する */
export async function loadPlugins<
  const PluginDefs extends { [key in string]: PluginDef },
>(pluginManager: PluginManager, pluginDefs: PluginDefs) {
  await Promise.all(
    Object.values(pluginDefs).map((def) => pluginManager.registerPlugin(def))
  )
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
