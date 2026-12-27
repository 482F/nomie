import { invoke } from '@tauri-apps/api/core'
import { onBackButtonPress } from '@tauri-apps/api/app'
import type { PluginListener } from '@tauri-apps/api/core'
import type { BackKeyHost } from '../shell/tabs/back-key.ts'

/*
 * Android の戻るキー (試作 tab-ui)。選んでいるタブが戻れる間だけ listener を付け、戻れなくなったら外して Tauri の既定に任せる。
 * ページを読み直すと前のページの listener が Kotlin の表に残るので、付けた channel の id を sessionStorage に書き、
 * 読み直した後のページが最初に外す
 */

const storageKey = 'nomie:back-listener'

/** 前のページが残した listener を外す */
async function removeStale() {
  const stale = sessionStorage.getItem(storageKey)
  if (stale === null) {
    return
  }
  sessionStorage.removeItem(storageKey)
  try {
    await invoke('plugin:app|remove_listener', {
      event: 'back-button',
      channelId: Number(stale),
    })
    console.info('removed the stale back-button listener', stale)
  } catch (error) {
    console.warn('failed to remove the stale back-button listener', error)
  }
}

export function createBackKeyHost(): BackKeyHost {
  let listener: PluginListener | null = null
  let onBack: (() => void) | null = null
  // 付け外しを順に行う
  let queue: Promise<void> = removeStale()
  const run = (step: () => Promise<void>) => {
    queue = queue.then(step).catch((error: unknown) => {
      console.warn('back-button listener', error)
    })
  }
  const detach = async () => {
    if (listener) {
      const current = listener
      listener = null
      sessionStorage.removeItem(storageKey)
      await current.unregister()
    }
  }
  return {
    setCanGoBack(canGoBack, back) {
      onBack = back
      run(async () => {
        if (canGoBack && !listener) {
          listener = await onBackButtonPress(() => onBack?.())
          sessionStorage.setItem(storageKey, String(listener.channelId))
        } else if (!canGoBack) {
          await detach()
        }
      })
    },
    dispose() {
      run(detach)
    },
  }
}
