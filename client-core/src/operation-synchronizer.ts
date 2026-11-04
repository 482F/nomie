import * as di from '@my/util/di/injectable.ts'
import { c2cCommunicatorI } from './communicator/interface.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'

export const operationSynchronizer = di.defineInjectable({
  dependencies: {
    c2cCommunicator: c2cCommunicatorI,
  },
  adapt({ c2cCommunicator }) {
    const allyIdSet = new Set<AllyId>()

    c2cCommunicator.addEventListener('updateAllies', ({ detail: infos }) => {
      for (const { type, allyId } of infos) {
        switch (type) {
          case 'added': {
            allyIdSet.add(allyId)
            break
          }
          case 'removed': {
            allyIdSet.delete(allyId)
            break
          }
          default: {
            const neverType: never = type
            throw new Error(`invalid type: ${neverType}`)
          }
        }
      }
    })
    c2cCommunicator.addEventListener('disconnect', () => {
      allyIdSet.clear()
    })

    if (c2cCommunicator.connected) {
    }

    // TODO: 他からの operate を受け取って consume する必要があるが、plugin-runtime を dependencies に追加すると循環依存になるのでは
    // synchronizer.addEventListener('operate', ({ detail: operation }) => this.consume(operation)) すれば良いか
    // そもそも c2cCommunicator から operate, getOperationsAfter, getLatestOperatedDate を listen できないので、どうにかして外から渡す必要がある
    // methods も addEventListener できるようにしようかと考えたけど、値を返す都合上そうもいかない。operate は外から synchronizer を叩いてもらうようにし、
    // getOperationsAfter, getLatestOperatedDate なども外から synchronizer に問い合わせてもらうようにする？なんか役割が混ざってるように感じるが・・・
    // まあでも直接の通信には関心せずに同期のロジックだけを考えるのであればこれで良いのか。何なら c2cCommunicator を依存に持つのも不適かも
    //
    // TODO: 以下の方針で実装する
    //
    // このモジュールの責務はオペレーションログの管理（保存・取得）のみ。
    // 通信（c2cCommunicator）・消費（plugin-runtime）は依存に持たない。
    // 循環依存を避けるため、各コンポーネントは合成ルート（c2c-usable.ts）で配線する： -> TODO: c2c-usable だと vue に依存してない？di.defineInjectable で合成されたものを用意するべきかも
    //
    //   // リモートからの operate 受信時
    //   c2cHandlers.operate = (ctx, ops) => {
    //     operationSynchronizer.store(ops)
    //     pluginRuntime.consume(ops)
    //   }
    //
    //   // ローカルでのオペレーション実行後
    //   pluginRuntime.onBroadcast = (ops) => {
    //     operationSynchronizer.store(ops)
    //     c2cCommunicator.operate(ops)
    //   }
    //
    //   // ally からの同期クエリに応答
    //   c2cHandlers.getLatestOperatedDatetime = (ctx, plugin) =>
    //     operationSynchronizer.getLatestOperatedDatetime(plugin)
    //   c2cHandlers.getOperationsAfter = (ctx, plugin, dt) =>
    //     operationSynchronizer.getOperationsAfter(plugin, dt)
    //
    //   // ally 接続時の初期同期も合成ルートの updateAllies ハンドラで行う
    //
    // このモジュールが公開すべき API:
    //   store(operations): ログに保存
    //   getOperationsAfter(plugin, datetime): ログから取得
    //   getLatestOperatedDatetime(plugin): ログから取得
    //
    // c2cCommunicator への依存（現在の allyIdSet 管理）も合成ルートに移すか、
    // ally 管理が同期ロジックに必要な場合のみ残す
    return {
      broadcast() {},
    }
  },
})

export const initOperationSynchronizer = operationSynchronizer.register({
  createInternal({}) {},
})
