import type { DeviceHost } from '../device/device-host.ts'
import type { Firing } from '../plugin/type.ts'
import { checkFirings, isSameFirings } from './firing-check.ts'
import type { FiringPort, FiringScope } from './type.ts'

/*
 * 本体が、端末の部分の鳴らす一覧 (`firings`) を、鳴らす土台の保存先の口の予約に写す (ワークスペース 1 つの分)。
 * 鳴らす土台は operation を作らず、ワークスペース DB に書かない
 */

type PluginState = {
  /** 写しの最中か */
  running: Promise<void> | undefined
  /** 写しの最中に来たきっかけ (終わった後の 1 回にまとめる) */
  again: boolean
  /** 最後に渡した一覧 */
  last: Firing[] | undefined
}

export type FiringMirror = ReturnType<typeof createFiringMirror>

/**
 * 写しを始める。読み込んでいないプラグインの予約を消し、鳴らす一覧を持つプラグインをすべて写す。
 * その後は、そのプラグインか依存先の `changed`・そのプラグインの端末固有の設定の変化・保存先の口の出来事の知らせのたびに写す
 *
 * @param options.scope データのフォルダとワークスペースのフォルダ
 * @param options.getDependencies 自分と推移的な依存先の名前
 */
export function createFiringMirror({
  port,
  scope,
  devices,
  getDependencies,
}: {
  port: FiringPort
  scope: Omit<FiringScope, 'plugin'>
  devices: DeviceHost
  getDependencies: (plugin: string) => ReadonlySet<string>
}) {
  let closing = false
  const states = new Map<string, PluginState>(
    devices
      .firingPlugins()
      .map((plugin) => [
        plugin,
        { running: undefined, again: false, last: undefined },
      ])
  )
  const scopeOf = (plugin: string): FiringScope => ({ ...scope, plugin })

  /** 1 回写す: 出来事を `settle` に渡して消し、鳴らす一覧を読んで、前と違えば渡す */
  async function mirrorOnce(plugin: string, state: PluginState) {
    const target = scopeOf(plugin)
    const events = await port.peek(target)
    if (0 < events.length) {
      await devices.settle(plugin, events)
      await port.ack(target, events)
    }
    const checked = checkFirings(await devices.firingsOf(plugin))
    if ('error' in checked) {
      console.error(
        `firings of ${plugin} plugin is invalid: the previous list is kept (${checked.error})`
      )
      return
    }
    if (checked.trimmed) {
      console.error(
        `firings of ${plugin} plugin has more than 64 items: only the earliest 64 are mirrored`
      )
    }
    if (
      state.last !== undefined &&
      isSameFirings(state.last, checked.firings)
    ) {
      return
    }
    await port.replace(target, checked.firings)
    state.last = checked.firings
  }

  /** 写す。写しの最中なら、終わった後にもう 1 回だけ写す */
  function trigger(plugin: string) {
    const state = states.get(plugin)
    if (closing || state === undefined) {
      return
    }
    if (state.running) {
      state.again = true
      return
    }
    state.running = (async () => {
      do {
        state.again = false
        try {
          await mirrorOnce(plugin, state)
        } catch (error) {
          if (!closing) {
            console.error(
              `failed to mirror the firings of ${plugin} plugin`,
              error
            )
          }
        }
      } while (state.again && !closing)
      state.running = undefined
    })()
  }

  const unsubscribe = port.subscribe((changed) => {
    if (
      changed.dataFolder === scope.dataFolder &&
      changed.workspace === scope.workspace
    ) {
      trigger(changed.plugin)
    }
  })

  const ready = (async () => {
    try {
      await port.retainPlugins(scope.dataFolder, scope.workspace, [
        ...states.keys(),
      ])
    } catch (error) {
      console.error('failed to remove the firings of unloaded plugins', error)
    }
    for (const plugin of states.keys()) {
      trigger(plugin)
    }
  })()

  return {
    /** 読み込んだプラグインの変化 (plugin-runtime の `changed`) を受ける */
    onPluginsChanged(names: readonly string[]) {
      for (const plugin of states.keys()) {
        if (
          [...getDependencies(plugin)].some((dependency) =>
            names.includes(dependency)
          )
        ) {
          trigger(plugin)
        }
      }
    },
    /** 端末固有の設定の変化を受ける */
    onDeviceLocalChanged: (plugin: string) => trigger(plugin),
    /** 今の写しが終わるのを待つ (テストと閉じるときに使う) */
    async settled(): Promise<void> {
      await ready
      for (;;) {
        const running = [...states.values()].flatMap(({ running }) =>
          running ? [running] : []
        )
        if (running.length <= 0) {
          return
        }
        await Promise.all(running)
      }
    },
    /** 写しを止め、今の写しが終わるのを待つ (予約は消さない) */
    async close(): Promise<void> {
      closing = true
      unsubscribe()
      await ready
      await Promise.all(
        [...states.values()].flatMap(({ running }) =>
          running ? [running] : []
        )
      )
    },
  }
}
