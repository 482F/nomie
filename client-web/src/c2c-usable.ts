import * as injectable from '@my/util/di/injectable.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import { c2cCommunicatorI } from '@nomie/client-core/communicator/interface.ts'
import { initWebsocketClient } from '@pinipi/client/communicator/websocket.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import type { WorkspaceName } from '@pinipi/server/type/workspace-name.ts'
import { computed, ref, watch, type Ref } from 'vue'

export function useC2c(
  enable: Ref<boolean>,
  serverUrl: Ref<string>,
  serverPass: Ref<string>,
  wsName: Ref<WorkspaceName>,
  wsPass: Ref<string>
) {
  type C2c = ExtractAnnotatedPropTypes<typeof c2cCommunicatorI>['instance'] & {
    connected: true
  }
  const messages = ref<{ rdt: number; msg: string }[]>([])

  const c2c = ref<C2c | null>(null)
  watch(
    [enable, serverUrl, serverPass, wsName, wsPass],
    async ([enable, serverUrl, serverPass, wsName, wsPass], _, onCleanup) => {
      c2c.value = await (async () => {
        if (!enable) {
          return null
        }
        return new Promise<C2c>((resolve) => {
          injectable.main(
            {
              dependencies: { c2cCommunicator: c2cCommunicatorI },
              init: (scope) =>
                scope.init(initWebsocketClient(c2cCommunicatorI)),
            },
            async ({ c2cCommunicator }) => {
              await c2cCommunicator.connect({
                server: { url: serverUrl, pass: serverPass },
                workspace: {
                  name: wsName,
                  pass: wsPass,
                  passStretchingNum: 100,
                  cryptoOpt: {
                    hashAlgorithm: 'SHA-512',
                    salt: 'c2c-usable-workspace-pass-salt',
                    stretchingNum: 10_000,
                  },
                },
                c2cServerHandlers: {
                  operate(context, operations) {},
                  getOperationsAfter(context, pluginName, baseDatetime) {},
                  getLatestOperatedDatetime(context, pluginName) {},
                },
              })
              if (!c2cCommunicator.connected) {
                throw new Error('invalid state')
              }
              onCleanup(() => c2cCommunicator.hac.abort())
              c2cCommunicator.hac.waitAbort().then(() => {
                c2c.value = null
              })
              resolve(c2cCommunicator)
            }
          )
        })
      })()
    }
  )

  const allyIds = ref(new Set<AllyId>())
  watch(c2c, (c2c, _, onCleanup) => {
    if (!c2c) {
      allyIds.value.clear()
      return
    }

    onCleanup(() => c2c.hac.abort())
    c2c.addEventListener(
      'updateAllies',
      ({ detail }) => {
        const funcs = {
          added: (allyId) => allyIds.value.add(allyId),
          removed: (allyId) => allyIds.value.delete(allyId),
        } satisfies {
          [key in (typeof detail)[number]['type']]: (allyId: AllyId) => unknown
        }
        for (const { allyId, type } of detail) {
          funcs[type](allyId)
        }
      },
      { signal: c2c.hac.signal }
    )
  })

  return {
    messages,
    c2c,
    allyIds,
  }
}
