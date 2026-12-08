import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import type { SqlConnection } from '@my/util/sql-store/interface.ts'
import { AlreadyOpenError } from './errors.ts'
import { describePluginFormat, type PluginFormat } from './plugin-format.ts'
import { userPluginDef } from './plugin/builtin/user/index.ts'
import type { PluginDefinition } from './plugin/type.ts'
import {
  openWorkspace,
  type ConnectionSettings,
  type OpenedWorkspace,
} from './workspace.ts'
import { workspaceKey } from './workspace-key.ts'

/** 端末の層の一覧の変化の event */
export type TerminalEvents = {
  /** ハンドルを一覧に加えたか、除いた。event を出す時点で、一覧はその変化を反映している */
  changed: { id: string; type: 'added' | 'removed' }
}

export type Terminal = ReturnType<typeof createTerminal>

/** 定義と、その推移的な依存先を、名前ごとにまとめる。同じ名前の別の定義があれば例外を投げる */
function collectDefinitions(
  defs: readonly PluginDefinition<any>[]
): ReadonlyMap<string, PluginDefinition<any>> {
  const byName = new Map<string, PluginDefinition<any>>()
  const visit = (def: PluginDefinition<any>) => {
    const existing = byName.get(def.name)
    if (existing === def) {
      return
    }
    if (existing !== undefined) {
      throw new Error(
        `another plugin named '${def.name}' is in the plugins that can be opened`
      )
    }
    byName.set(def.name, def)
    for (const dependency of Object.values(
      def.dependencies as { [key in string]: PluginDefinition<any> }
    )) {
      visit(dependency)
    }
  }
  for (const def of defs) {
    visit(def)
  }
  return byName
}

/**
 * 端末の層 (本体の側)。1 つの端末で開いているワークスペースのハンドルを、識別子ごとにまとめて持つ。
 * 開けるプラグインの定義の一覧 (依存先と user を含める) と、ワークスペース DB の保存先を作る手段を受け取る。
 * 同じ名前の別の定義が一覧に含まれるなら、作る時点で例外を投げる。
 *
 * @param options.plugins 開けるプラグインの定義の一覧
 * @param options.storage 開くワークスペースごとに、ワークスペース DB の接続を開いて返す
 * @param options.checkReadScope プラグインの読む範囲を検査するか
 */
export function createTerminal({
  plugins,
  storage,
  checkReadScope,
}: {
  plugins: readonly PluginDefinition<any>[]
  storage: () => Promise<SqlConnection>
  checkReadScope: boolean
}) {
  const definitions = collectDefinitions([...plugins, userPluginDef])
  const formats = new Map(
    [...definitions].map(([name, def]) => [name, describePluginFormat(def)])
  )
  const events = createTypedEventTarget<TerminalEvents>()

  /** 一覧 (開いた順) */
  const entries = new Map<string, { key: string; handle: OpenedWorkspace }>()
  /** 開いている途中のワークスペースのキー (閉じ終わるのを待っているものを含む) */
  const opening = new Set<string>()
  /** 閉じている途中のハンドルの、キーと識別子ごとの閉じ終わり */
  const closingByKey = new Map<string, Promise<void>>()
  const closingById = new Map<string, Promise<void>>()

  /** ハンドルが閉じたになったら、一覧から除いて removed を出し、閉じ終わるまで閉じている途中として持つ */
  function track(id: string, key: string, handle: OpenedWorkspace) {
    const { abort } = handle.addEventListener(
      'connectionChanged',
      ({ detail }) => {
        if (detail.state.status !== 'closed') {
          return
        }
        abort()
        entries.delete(id)
        const closed = handle.close()
        closingByKey.set(key, closed)
        closingById.set(id, closed)
        const forget = () => {
          if (closingByKey.get(key) === closed) {
            closingByKey.delete(key)
          }
          closingById.delete(id)
        }
        closed.then(forget, forget)
        events.dispatchEvent('changed', { detail: { id, type: 'removed' } })
      }
    )
  }

  return {
    addEventListener: events.addEventListener,
    /** 開けるプラグインの形式。一覧に無い名前は undefined */
    formatOf(name: string): PluginFormat | undefined {
      return formats.get(name)
    },
    /**
     * プラグインの名前の一覧でワークスペースを開き、新しい識別子で一覧に加えて `added` を出す。
     * 同じワークスペース (`workspaceKey`) が一覧にあるか開いている途中なら `AlreadyOpenError` で失敗し、
     * 閉じている途中なら閉じ終わるのを待ってから開く (待つ間は開いている途中に数える)。
     * 開けるプラグインの一覧に無い名前があれば、開かずに失敗する
     */
    async open(
      connection: ConnectionSettings,
      names: readonly string[]
    ): Promise<{ id: string; handle: OpenedWorkspace }> {
      const defs = names.map((name) => {
        const def = definitions.get(name)
        if (!def) {
          throw new Error(
            `plugin '${name}' is not in the plugins that can be opened`
          )
        }
        return def
      })
      const key = workspaceKey(connection.server.url, connection.workspace.name)
      if (
        opening.has(key) ||
        [...entries.values()].some((entry) => entry.key === key)
      ) {
        throw new AlreadyOpenError()
      }
      opening.add(key)
      try {
        await closingByKey.get(key)
        const handle = await openWorkspace({
          connection,
          plugins: defs,
          storage,
          checkReadScope,
        })
        const id = crypto.randomUUID()
        entries.set(id, { key, handle })
        track(id, key, handle)
        events.dispatchEvent('changed', { detail: { id, type: 'added' } })
        return { id, handle }
      } finally {
        opening.delete(key)
      }
    },
    /** 識別子のハンドル。一覧に無ければ undefined */
    get(id: string): OpenedWorkspace | undefined {
      return entries.get(id)?.handle
    },
    /** 一覧 (開いた順) */
    list(): { id: string; handle: OpenedWorkspace }[] {
      return [...entries].map(([id, { handle }]) => ({ id, handle }))
    },
    /**
     * 識別子のハンドルを閉じ、閉じ終わったら resolve する (一覧から除くのは閉じ始めた時点)。
     * 閉じている途中の識別子なら、閉じ終わったときに resolve する。開いていた覚えの無い識別子は何もしない
     */
    async close(id: string): Promise<void> {
      const handle = entries.get(id)?.handle
      if (handle) {
        await handle.close()
        return
      }
      await closingById.get(id)
    },
  }
}
