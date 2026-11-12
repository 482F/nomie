import * as di from '@my/util/di/injectable.ts'
import { sqlStoreI, type SqlStore } from '@my/util/sql-store/interface.ts'
import { createConsume } from './plugin/definer/index.ts'
import {
  createReadStore,
  createWriteStore,
  type TableDefs,
} from './plugin/store.ts'
import type {
  DependencyFace,
  LoadedPlugin,
  LoadedPluginOf,
  Operation,
  PluginDefinition,
  PluginTypes,
} from './plugin/type.ts'

type AnyDefinition = PluginDefinition<any>
type AnyLoadedPlugin = LoadedPlugin<any>
type Dependencies = PluginTypes['dependencies']

/** 2 つのオブジェクトを合わせる。キーが重なればエラー */
function mergeRepository(pluginName: string, read: {}, write: {}) {
  const overlapped = Object.keys(write).filter((key) =>
    Object.hasOwn(read, key)
  )
  if (0 < overlapped.length) {
    throw new Error(
      `read and write of ${pluginName} plugin's repository have the same keys: [${overlapped.join(', ')}]`
    )
  }
  return { ...read, ...write }
}

/** 定義を 1 つ読み込む。依存先は、読み込み済みの依存先面として受け取る */
async function instantiate(
  sqlStore: SqlStore,
  def: AnyDefinition,
  dependencies: { [key in string]: AnyLoadedPlugin }
): Promise<AnyLoadedPlugin> {
  const { name, schema, table } = def
  // 依存先面だけを取り出す (consume などの完全な形を渡さない)
  const plugins = Object.fromEntries(
    Object.entries(dependencies).map(([key, plugin]) => [
      key,
      {
        operation: plugin.operation,
        core: plugin.core,
        table: plugin.table,
      } satisfies DependencyFace<AnyDefinition>,
    ])
  )

  for (const tableDef of Object.values(table as TableDefs)) {
    await sqlStore.table(tableDef).init()
  }

  let consuming = false
  const read = def.repository.read({ store: createReadStore(sqlStore) })
  const write = def.repository.write({
    store: createWriteStore(sqlStore, {
      pluginName: name,
      tables: table,
      isConsuming: () => consuming,
    }),
    read,
  })

  const rawOperations = def.operation({ repo: read, plugins })
  return {
    name,
    schema,
    consume: createConsume(
      name,
      schema,
      def.consumer({ repo: mergeRepository(name, read, write) }),
      (value) => {
        consuming = value
      }
    ),
    query: def.query({ repo: read }),
    operation: Object.fromEntries(
      Object.entries(rawOperations).map(([type, operationFn]) => [
        type,
        async (...args: any[]): Promise<Operation[]> => {
          const [body, ...otherOperations] = await operationFn(...args)
          return [{ plugin: name, type, body }, ...otherOperations]
        },
      ])
    ),
    core: def.core({ repo: read, plugins }),
    table,
  }
}

export const pluginManagerI = di.defineInjectable({
  dependencies: { sqlStore: sqlStoreI },
  adapt({ sqlStore }) {
    // 定義 -> 読み込み中・読み込み済みのプラグイン。同じ定義はいつも同じインスタンスになる
    const loaded = new Map<AnyDefinition, Promise<AnyLoadedPlugin>>()
    // getPlugins で読み込んだプラグイン (名前 -> インスタンス)
    const pluginsByName = new Map<string, AnyLoadedPlugin>()

    /** 依存先から深さ優先で読み込む。`path` は読み込み中の定義の並び (循環の検出に使う) */
    function load(
      def: AnyDefinition,
      path: readonly AnyDefinition[]
    ): Promise<AnyLoadedPlugin> {
      if (path.includes(def)) {
        throw new Error(
          `circular dependency of plugins: ${[...path, def].map((d) => d.name).join(' -> ')}`
        )
      }
      const existing = loaded.get(def)
      if (existing) {
        return existing
      }
      const promise = (async () => {
        const dependencies: { [key in string]: AnyLoadedPlugin } = {}
        for (const [key, dependency] of Object.entries(
          def.dependencies as Dependencies
        )) {
          dependencies[key] = await load(dependency, [...path, def])
        }
        return await instantiate(sqlStore, def, dependencies)
      })()
      loaded.set(def, promise)
      // 失敗した読み込みは残さない (reject した Promise を抱え続けない)
      promise.catch(() => loaded.delete(def))
      return promise
    }

    /** 読み込んだプラグインと、その依存先 (推移的に) を列挙する */
    async function collect(
      plugin: AnyLoadedPlugin,
      def: AnyDefinition,
      into: Set<AnyLoadedPlugin>
    ) {
      into.add(plugin)
      for (const dependency of Object.values(
        def.dependencies as Dependencies
      )) {
        await collect(await load(dependency, []), dependency, into)
      }
    }

    return {
      /**
       * 定義と、その依存先を定義からたどってすべて読み込み、渡したキーごとに読み込んだプラグインを返し、名前から引けるようにする。
       * 読み込むときに、`table` のテーブルを作り、`repository` と各部分の関数を呼ぶ。
       * 既に読み込んだプラグインと同じ名前の、別の定義があれば例外を投げ、名前から引けるプラグインを置き換えない。
       * 同じ定義の再読み込み (他のプラグインの依存としての読み込みを含む) は、同じインスタンスを返す
       */
      async getPlugins<const Defs extends { [key in string]: AnyDefinition }>(
        defs: Defs
      ): Promise<{ [key in keyof Defs]: LoadedPluginOf<Defs[key]> }> {
        const plugins: { [key in string]: AnyLoadedPlugin } = {}
        const all = new Set<AnyLoadedPlugin>()
        for (const [key, def] of Object.entries(defs)) {
          const plugin = await load(def, [])
          plugins[key] = plugin
          await collect(plugin, def, all)
        }
        // 1 つでも重なれば何も加えない
        const added = new Map(pluginsByName)
        for (const plugin of all) {
          const existing = added.get(plugin.name)
          if (existing !== undefined && existing !== plugin) {
            throw new Error(
              `another plugin named '${plugin.name}' is already loaded`
            )
          }
          added.set(plugin.name, plugin)
        }
        for (const [name, plugin] of added) {
          pluginsByName.set(name, plugin)
        }
        return plugins as { [key in keyof Defs]: LoadedPluginOf<Defs[key]> }
      },
      getPluginByName(name: string): AnyLoadedPlugin | undefined {
        return pluginsByName.get(name)
      },
      /** getPlugins で読み込んだプラグインの名前の一覧 (他のプラグインの依存として読み込んだものも含む) */
      getPluginNames(): string[] {
        return [...pluginsByName.keys()]
      },
    }
  },
})

export const initPluginManager = pluginManagerI.register({
  createInternal() {},
})
