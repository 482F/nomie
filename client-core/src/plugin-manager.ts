import * as di from '@my/util/di/injectable.ts'
import { sqlStoreI, type SqlStore } from '@my/util/sql-store/interface.ts'
import { createConsume } from './plugin/definer/index.ts'
import {
  createIndexWriteStore,
  createReadStore,
  createWriteStore,
  type AnyTableDef,
  type TableDefs,
} from './plugin/store.ts'
import type {
  DependencyFace,
  IndexDefinition,
  IndexSource,
  LoadedIndex,
  LoadedPlugin,
  LoadedPluginOf,
  Operation,
  OperationMeta,
  PluginDefinition,
  PluginTypes,
} from './plugin/type.ts'

type AnyDefinition = PluginDefinition<any>
type AnyLoadedPlugin = LoadedPlugin<any>
type AnyIndexDefinition = IndexDefinition<any>
type AnyLoadedIndex = LoadedIndex<any>
type Dependencies = PluginTypes['dependencies']
type Indexes = PluginTypes['indexes']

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

/**
 * プラグインの `derived` (宣言した索引の提供者の書き口) と、consume の始めと終わりを作る。
 * - `derived.<key>.<fn>` は、consume の間だけ、その consume の `meta` で `writer` を呼んで作った関数に転送する
 * - 書き口の store は、プラグインの「consume 中」の印 (`isConsuming`) を共有する (書き口の関数を持ち出した場合の守り)
 */
function createDerived(
  sqlStore: SqlStore,
  def: AnyDefinition,
  isConsuming: () => boolean
) {
  const { name, table } = def
  const ownTables = new Set<AnyTableDef>(Object.values(table as TableDefs))
  const source: IndexSource = {
    typeOf(tableDef) {
      if (!ownTables.has(tableDef)) {
        throw new Error(
          `${tableDef.name} is not a table declared in ${name} plugin`
        )
      }
      return tableDef.name
    },
  }
  const indexes = Object.entries(def.indexes as Indexes).map(
    ([key, indexDef]) => ({
      key,
      indexDef,
      store: createIndexWriteStore(sqlStore, {
        indexName: indexDef.name,
        sourceName: name,
        tables: indexDef.table,
        isConsuming,
      }),
    })
  )
  // consume の間だけ持つ、キーごとの書き口の関数
  let current: { [key in string]: { [fn in string]: unknown } } | undefined
  const derived = Object.fromEntries(
    indexes.map(({ key }) => [
      key,
      new Proxy(
        {},
        {
          get: (_target, fn) =>
            typeof fn === 'symbol'
              ? undefined
              : (...args: unknown[]) => {
                  const writerFn = current?.[key]?.[fn]
                  if (current === undefined) {
                    throw new Error(
                      `${name} plugin can use derived.${key} only while consuming`
                    )
                  }
                  if (typeof writerFn !== 'function') {
                    throw new Error(`derived.${key}.${fn} is not a function`)
                  }
                  return writerFn(...args)
                },
        }
      ),
    ])
  )
  return {
    derived,
    /** consumer を呼ぶ直前に、その consume の `meta` で書き口の関数を作る。終わりの関数を返す */
    begin(meta: OperationMeta) {
      current = Object.fromEntries(
        indexes.map(({ key, indexDef, store }) => [
          key,
          indexDef.writer({ store, source, meta }),
        ])
      )
      return () => {
        current = undefined
      }
    },
  }
}

/** 定義を 1 つ読み込む。依存先は、読み込み済みの依存先面として受け取る。索引の提供者のテーブルは読み込み済みであること */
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

  const { derived, begin } = createDerived(sqlStore, def, () => consuming)

  const rawOperations = def.operation({ repo: read, plugins })
  const { consume, allow } = createConsume(
    name,
    schema,
    def.consumer({ repo: mergeRepository(name, read, write), derived }),
    // allow は読む側のリポジトリだけを受け取る
    def.allow({ repo: read }),
    (meta) => {
      const end = begin(meta)
      consuming = true
      return () => {
        consuming = false
        end()
      }
    }
  )
  return {
    name,
    schema,
    consume,
    allow,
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
    // 定義 -> 読み込み中・読み込み済みの索引の提供者。同じ定義はいつも同じインスタンスになる
    const loadedIndexes = new Map<AnyIndexDefinition, Promise<AnyLoadedIndex>>()
    // getPlugins で読み込んだ索引の提供者 (名前 -> インスタンス)。プラグインの名前の一覧には出さない
    const indexesByName = new Map<string, AnyLoadedIndex>()

    /** 索引の提供者を読み込む (テーブルを作り、query を作る)。提供者は他に依存しない */
    function loadIndex(def: AnyIndexDefinition): Promise<AnyLoadedIndex> {
      const existing = loadedIndexes.get(def)
      if (existing) {
        return existing
      }
      const promise = (async (): Promise<AnyLoadedIndex> => {
        for (const tableDef of Object.values(def.table as TableDefs)) {
          await sqlStore.table(tableDef).init()
        }
        return {
          name: def.name,
          table: def.table,
          query: def.query({ store: createReadStore(sqlStore) }),
        }
      })()
      loadedIndexes.set(def, promise)
      promise.catch(() => loadedIndexes.delete(def))
      return promise
    }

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
        for (const index of Object.values(def.indexes as Indexes)) {
          await loadIndex(index)
        }
        return await instantiate(sqlStore, def, dependencies)
      })()
      loaded.set(def, promise)
      // 失敗した読み込みは残さない (reject した Promise を抱え続けない)
      promise.catch(() => loaded.delete(def))
      return promise
    }

    /** 読み込んだプラグインと、その依存先 (推移的に)、それらが宣言した索引の提供者を列挙する */
    async function collect(
      plugin: AnyLoadedPlugin,
      def: AnyDefinition,
      into: { plugins: Set<AnyLoadedPlugin>; indexes: Set<AnyLoadedIndex> }
    ) {
      into.plugins.add(plugin)
      for (const index of Object.values(def.indexes as Indexes)) {
        into.indexes.add(await loadIndex(index))
      }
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
       * 宣言した索引の提供者も読み込み、`getIndexByName` で引けるようにする (プラグインの名前の一覧には出さない)。
       * 既に読み込んだプラグインか提供者と同じ名前の、別の定義があれば例外を投げ、名前から引けるものを置き換えない。
       * 同じ定義の再読み込み (他のプラグインの依存としての読み込みを含む) は、同じインスタンスを返す
       */
      async getPlugins<const Defs extends { [key in string]: AnyDefinition }>(
        defs: Defs
      ): Promise<{ [key in keyof Defs]: LoadedPluginOf<Defs[key]> }> {
        const plugins: { [key in string]: AnyLoadedPlugin } = {}
        const all = {
          plugins: new Set<AnyLoadedPlugin>(),
          indexes: new Set<AnyLoadedIndex>(),
        }
        for (const [key, def] of Object.entries(defs)) {
          const plugin = await load(def, [])
          plugins[key] = plugin
          await collect(plugin, def, all)
        }
        // プラグインと提供者の名前を合わせて比べる。1 つでも重なれば何も加えない
        const addedPlugins = new Map(pluginsByName)
        const addedIndexes = new Map(indexesByName)
        type Named = {
          item: AnyLoadedPlugin | AnyLoadedIndex
          kind: 'plugin' | 'index'
        }
        const named = new Map<string, Named>([
          ...[...pluginsByName].map(([name, item]): [string, Named] => [
            name,
            { item, kind: 'plugin' },
          ]),
          ...[...indexesByName].map(([name, item]): [string, Named] => [
            name,
            { item, kind: 'index' },
          ]),
        ])
        for (const [kind, items, added] of [
          ['plugin', all.plugins, addedPlugins],
          ['index', all.indexes, addedIndexes],
        ] as const) {
          for (const item of items) {
            const existing = named.get(item.name)
            if (existing !== undefined && existing.item !== item) {
              throw new Error(
                kind === 'plugin' && existing.kind === 'plugin'
                  ? `another plugin named '${item.name}' is already loaded`
                  : `another plugin or index named '${item.name}' is already loaded`
              )
            }
            named.set(item.name, { item, kind })
            added.set(item.name, item as any)
          }
        }
        for (const [name, plugin] of addedPlugins) {
          pluginsByName.set(name, plugin)
        }
        for (const [name, index] of addedIndexes) {
          indexesByName.set(name, index)
        }
        return plugins as { [key in keyof Defs]: LoadedPluginOf<Defs[key]> }
      },
      getPluginByName(name: string): AnyLoadedPlugin | undefined {
        return pluginsByName.get(name)
      },
      /** getPlugins で読み込んだプラグインが宣言した索引の提供者を、名前から引く */
      getIndexByName(name: string): AnyLoadedIndex | undefined {
        return indexesByName.get(name)
      },
      /** getPlugins で読み込んだプラグインの名前の一覧 (他のプラグインの依存として読み込んだものも含む。索引の提供者は含まない) */
      getPluginNames(): string[] {
        return [...pluginsByName.keys()]
      },
    }
  },
})

export const initPluginManager = pluginManagerI.register({
  createInternal() {},
})
