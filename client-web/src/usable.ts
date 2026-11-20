import * as injectable from '@my/util/di/injectable.ts'
import { initSqlStore, openSqliteWasm } from '@my/util/sql-store/sqlite-wasm.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import { c2cCommunicatorI } from '@nomie/client-core/communicator/interface.ts'
import { initCurrentUser } from '@nomie/client-core/current-user.ts'
import { initOperationLog } from '@nomie/client-core/operation-log.ts'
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
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { initWebsocketClient } from '@pinipi/client/communicator/websocket.ts'
import { inject, provide, type InjectionKey } from 'vue'

export type Nomie = Awaited<ReturnType<typeof createNomie>>

const key: InjectionKey<Promise<Nomie>> = Symbol('nomie-injection-key-symbol')

/** 祖先が provide した nomie を返す。無ければ作って provide する */
export function useNomie() {
  let injected = inject(key, undefined)
  if (injected) {
    return injected
  }

  injected = createNomie()
  provide(key, injected)
  return injected
}

/** 別の端末として新しい nomie を作り、子孫に provide する (1 つの画面で複数の端末を試すとき) */
export function provideNewNomie() {
  const nomie = createNomie()
  provide(key, nomie)
  return nomie
}

/**
 * 1 つのワークスペース (端末) の DI スコープを作り、プラグインを読み込む。まだ接続しない (`useC2c` で接続する)。
 * ワークスペース DB はメモリ上にあり読み込みのたびに新しく作るので、actorId も新しく作る。
 */
async function createNomie() {
  const { pluginManager, pluginRuntime, c2cCommunicator, operationSync } =
    await new Promise<{
      pluginManager: ExtractAnnotatedPropTypes<
        typeof pluginManagerI
      >['instance']
      pluginRuntime: ExtractAnnotatedPropTypes<
        typeof pluginRuntimeI
      >['instance']
      c2cCommunicator: ExtractAnnotatedPropTypes<
        typeof c2cCommunicatorI
      >['instance']
      operationSync: ExtractAnnotatedPropTypes<
        typeof operationSyncI
      >['instance']
    }>((resolve, reject) =>
      injectable
        .main(
          {
            dependencies: {
              pluginManager: pluginManagerI,
              pluginRuntime: pluginRuntimeI,
              c2cCommunicator: c2cCommunicatorI,
              operationSync: operationSyncI,
            },
            async init(scope) {
              // ワークスペース DB はメモリの上 (永続化はまだ無い)。開く処理は DI の外で行い、開いた接続を渡す
              const connection = await openSqliteWasm({ type: 'memory' })
              // 依存されるものから順に init する
              scope
                .init(initSqlStore, connection)
                // 開発時だけ、プラグインの読む範囲を検査する
                .init(initPluginManager, {
                  checkReadScope: import.meta.env.DEV,
                })
                // ログイン中のユーザの初期値は null (永続化はまだ無い)
                .init(initCurrentUser)
                .init(initOperationLog, { actorId: crypto.randomUUID() })
                .init(initPluginRuntime)
                .init(initWebsocketClient(c2cCommunicatorI))
                .init(initOperationSync)
            },
          },
          resolve
        )
        .catch(reject)
    )

  pluginRuntime.addEventListener('broken', ({ detail }) => {
    console.error('failed to consume the received operation', detail)
  })
  operationSync.addEventListener('failed', ({ detail }) => {
    console.warn('failed to communicate with the ally', detail)
  })

  // プラグインを読み込んでから接続する
  const plugins = pluginRuntime.expose(
    await pluginManager.getPlugins(builtinPluginDefs)
  )

  return { plugins, c2c: c2cCommunicator }
}
