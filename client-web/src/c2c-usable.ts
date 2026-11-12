import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import type { WorkspaceName } from '@pinipi/server/type/workspace-name.ts'
import { ref, shallowRef, watch, type Ref } from 'vue'
import type { Nomie } from './usable'

type ConnectedC2c = Extract<Nomie['c2c'], { connected: true }>

/**
 * nomie の c2c communicator を、enable が真の間だけ接続する。設定が変わったら接続し直す。
 * ログイン (loginServer / loginWorkspace) は画面の操作で行う。同期は operationSync が接続に反応して行う。
 */
export function useC2c(
  nomie: Promise<Nomie>,
  enable: Ref<boolean>,
  serverUrl: Ref<string>,
  serverPass: Ref<string>,
  wsName: Ref<WorkspaceName>,
  wsPass: Ref<string>
) {
  /** 接続中の c2c communicator。切断すると null */
  const c2c = shallowRef<ConnectedC2c | null>(null)
  const allyIds = ref(new Set<AllyId>())

  void nomie.then(({ c2c: communicator }) => {
    // 登録は再接続をまたいで有効。切断時には removed が届くので、切断後は空になる
    communicator.addEventListener('updateAllies', ({ detail }) => {
      for (const { allyId, type } of detail) {
        if (type === 'added') {
          allyIds.value.add(allyId)
        } else {
          allyIds.value.delete(allyId)
        }
      }
    })
    communicator.addEventListener('disconnect', () => {
      c2c.value = null
    })

    watch(
      [enable, serverUrl, serverPass, wsName, wsPass],
      async ([enable, serverUrl, serverPass, wsName, wsPass], _, onCleanup) => {
        if (!enable) {
          return
        }
        let cancelled = false
        onCleanup(() => {
          cancelled = true
          if (communicator.connected) {
            communicator.hac.abort()
          }
        })

        try {
          await communicator.connect({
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
          })
        } catch (e) {
          console.error('failed to connect', e)
          return
        }
        if (!communicator.connected) {
          return
        }
        // 接続の途中で無効にされた
        if (cancelled) {
          communicator.hac.abort()
          return
        }
        c2c.value = communicator
      },
      { immediate: true }
    )
  })

  return {
    c2c,
    allyIds,
  }
}
