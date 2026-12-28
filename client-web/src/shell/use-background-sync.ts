import { inject, onMounted, onUnmounted, readonly, ref } from 'vue'
import {
  backgroundSyncKey,
  type BackgroundSyncApi,
  type BackgroundSyncMode,
  type BackgroundSyncState,
} from './background-sync.ts'

/**
 * 裏での同期の設定の振る舞い。口が無ければ (ブラウザ版・Windows 版) `available` が false のまま。
 * OS の設定の画面から戻ったときに許可が変わっているので、ページが見えるようになるたびに状態を読み直す
 */
export function useBackgroundSync() {
  const pending = inject(backgroundSyncKey, Promise.resolve(null))
  const available = ref(false)
  const state = ref<BackgroundSyncState | null>(null)
  const busy = ref(false)
  const error = ref<string | null>(null)
  let api: BackgroundSyncApi | null = null
  let disposed = false

  /** 1 つずつ行い、失敗は error に出す (前の値は残す) */
  async function run(
    action: (api: BackgroundSyncApi) => Promise<BackgroundSyncState>
  ) {
    if (api === null || busy.value) return
    busy.value = true
    error.value = null
    try {
      const next = await action(api)
      if (!disposed) state.value = next
    } catch (e) {
      if (!disposed) error.value = e instanceof Error ? e.message : String(e)
    } finally {
      busy.value = false
    }
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') void run((a) => a.getState())
  }

  onMounted(() => {
    void pending.then(async (connected) => {
      if (disposed || connected === null) return
      api = connected
      available.value = true
      await run((a) => a.getState())
    })
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', onVisible)
  })
  onUnmounted(() => {
    disposed = true
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', onVisible)
  })

  return {
    available: readonly(available),
    state: readonly(state),
    busy: readonly(busy),
    error: readonly(error),
    setMode: (mode: BackgroundSyncMode) =>
      run((a) =>
        a.setSettings({
          mode,
          unmeteredOnly: state.value?.unmeteredOnly ?? false,
        })
      ),
    setUnmeteredOnly: (unmeteredOnly: boolean) =>
      run((a) =>
        a.setSettings({
          mode: state.value?.mode ?? 'periodic',
          unmeteredOnly,
        })
      ),
    requestNotificationPermission: () =>
      run((a) => a.requestNotificationPermission()),
    requestBatteryExemption: () => run((a) => a.requestBatteryExemption()),
  }
}
