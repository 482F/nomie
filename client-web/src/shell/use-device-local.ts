import type {
  DeviceLocalEntry,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'
import { errorLabel } from './labels.ts'

/*
 * 「この端末だけの設定」(端末固有の設定) の一覧と、鍵ごとに消す操作。値そのものは出さず、理由と大きさだけを出す
 */

/** プラグインごとの鍵の一覧と、値の大きさの合計 */
export type DeviceLocalGroup = {
  plugin: string
  entries: DeviceLocalEntry[]
  /** 値のある鍵の大きさの合計 (バイト) */
  bytes: number
}

/** 一覧をプラグインごとにまとめる (プラグインの名前の順は一覧の順) */
export function groupDeviceLocal(
  entries: readonly DeviceLocalEntry[]
): DeviceLocalGroup[] {
  const groups = new Map<string, DeviceLocalGroup>()
  for (const entry of entries) {
    let group = groups.get(entry.plugin)
    if (group === undefined) {
      group = { plugin: entry.plugin, entries: [], bytes: 0 }
      groups.set(entry.plugin, group)
    }
    group.entries.push(entry)
    group.bytes += entry.bytes ?? 0
  }
  return [...groups.values()]
}

/**
 * ハンドルの端末固有の設定の一覧を読み、変化で読み直す。部品が外れたらリスナを外す
 */
export function useDeviceLocal(handle: WorkspaceHandle): {
  groups: Readonly<ShallowRef<DeviceLocalGroup[] | null>>
  error: Readonly<ShallowRef<string | null>>
  clear(plugin: string, key: string): Promise<void>
} {
  const groups = shallowRef<DeviceLocalGroup[] | null>(null)
  const error = shallowRef<string | null>(null)
  let disposed = false
  /** 読み直しの番号 (古い読み直しの結果を捨てる) */
  let generation = 0

  async function reload() {
    const current = ++generation
    try {
      const entries = await handle.deviceLocal.describe()
      if (!disposed && current === generation) {
        groups.value = groupDeviceLocal(entries)
        error.value = null
      }
    } catch (e) {
      if (!disposed && current === generation) {
        error.value = errorLabel(e)
      }
    }
  }

  const stop = handle.deviceLocal.onChanged(() => {
    void reload()
  })
  void reload()
  onScopeDispose(() => {
    disposed = true
    stop()
  })

  return {
    groups,
    error,
    async clear(plugin, key) {
      error.value = null
      try {
        await handle.deviceLocal.clear(plugin, key)
      } catch (e) {
        error.value = errorLabel(e)
      }
      await reload()
    },
  }
}
