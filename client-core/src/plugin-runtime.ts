import * as di from '@my/util/di/injectable.ts'
import { pluginManagerI } from './plugin-manager.ts'
import type { Operation, Plugin } from './plugin/type.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import { c2cCommunicatorI } from './communicator/interface.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'

export const pluginRuntimeI = di.defineInjectable({
  dependencies: {
    pluginManager: pluginManagerI,
    c2cCommunicator: c2cCommunicatorI,
  },
  adapt({ pluginManager, c2cCommunicator }) {
    const pluginRuntime = {
      expose<
        const Plugins extends {
          [key in string]: Plugin<
            string,
            {
              [name in string]: (...args: any[]) => Promisable<Operation[]>
            },
            {},
            {},
            {}
          >
        },
      >(plugins: Plugins) {
        // TODO: だからそもそもオフラインかどうかを plugin-runtime は気にするべきではなくて、synchronizer がそのあたりは考えるべき
        // あとは lamport の管理と actorCounts の管理。いずれも synchronizer で行う
        const allyIdSet = new Set<AllyId>()
        if (!c2cCommunicator.connected) {
          // TODO: オフライン時処理
          throw new Error('invalid state')
        }
        c2cCommunicator.addEventListener(
          'updateAllies',
          ({ detail: infos }) => {
            for (const info of infos) {
              switch (info.type) {
                case 'added': {
                  allyIdSet.add(info.allyId)
                  break
                }
                case 'removed': {
                  allyIdSet.delete(info.allyId)
                  break
                }
                default: {
                  const n: never = info.type
                  throw new Error(`invalid info.type: ${n}`)
                }
              }
            }
          },
          { signal: c2cCommunicator.hac.signal }
        )

        async function broadcast(operations: Operation[]) {
          if (!c2cCommunicator.connected) {
            // TODO: オフライン時処理
            return
          }
          const sender = c2cCommunicator.getSender([...allyIdSet])
          const { relayedDatetime } = await sender.operate(operations)
        }

        return Object.fromEntries(
          Object.entries(plugins).map(([key, plugin]) => {
            return [
              key,
              {
                operator: Object.fromEntries(
                  Object.entries(plugin.operator).map(
                    ([opName, operatorFn]) => {
                      return [
                        opName,
                        async (...args: any[]) => {
                          const operations = await operatorFn(...args)
                          pluginRuntime.consume(operations)
                          // TODO: broadcast (と、まだ書いてないけど同期要求) は別のサービスで行うため、そのサービスの broadcast を呼ぶようにする
                          broadcast(operations)
                        },
                      ]
                    }
                  )
                ),
                core: plugin.core,
                table: plugin.table,
              },
            ]
          })
        ) as {
          [key in keyof Plugins]: {
            operator: {
              [opName in keyof Plugins[key]['operator']]: Plugins[key]['operator'][opName] extends (
                ...args: infer Args
              ) => unknown
                ? (...args: Args) => Promise<void>
                : never
            }
            core: Plugins[key]['core']
            table: Plugins[key]['table']
          }
        }
      },
      async consume(operations: Operation[]) {
        for (const operation of operations) {
          await pluginManager
            .getPluginByName(operation.plugin)
            .consume(operation)
        }
      },
      query(queryString: string) {},
    }
    return pluginRuntime
  },
})

export const initPluginRuntime = pluginRuntimeI.register({
  createInternal({}) {},
})
