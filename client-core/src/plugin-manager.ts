import * as di from '@my/util/di/injectable.ts'
import {
  sqlStoreI,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { createConsume } from './plugin/definer/index.ts'
import {
  createIndexWriteStore,
  createReadStore,
  createReadTableFinder,
  createWriteStore,
  type AnyTableDef,
  type ReadScopeCheck,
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

/** 読む側の store の、1 つの文脈の範囲。`context` はエラーのメッセージに書く文脈 */
type ReadRange = { readable: readonly string[]; context?: string }

/** テーブルの持ち主。ログの `operations` は `log` */
type TableOwner = { kind: 'plugin' | 'index'; name: string } | { kind: 'log' }

/** エラーのメッセージに書く、テーブルの持ち主 */
function describeOwner(owner: TableOwner | undefined): string {
  if (owner === undefined) {
    return 'no plugin or index'
  }
  return owner.kind === 'log'
    ? 'the operation log'
    : `${owner.kind} '${owner.name}'`
}

function isSameOwner(a: TableOwner, b: TableOwner): boolean {
  return a.kind === 'log'
    ? b.kind === 'log'
    : b.kind === a.kind && b.name === a.name
}

/** 定義と、その推移的な依存先の定義 (自分が先頭)。依存の循環は読み込みが先に検出する */
function collectDefinitions(
  def: AnyDefinition,
  into = new Set<AnyDefinition>()
): Set<AnyDefinition> {
  if (!into.has(def)) {
    into.add(def)
    for (const dependency of Object.values(def.dependencies as Dependencies)) {
      collectDefinitions(dependency, into)
    }
  }
  return into
}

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

/** テーブル定義の SQL の名前 (宣言の順) */
function sqlTableNames(tables: TableDefs): string[] {
  return Object.values(tables).map(sqlTableName)
}

/**
 * 定義を 1 つ読み込む。依存先は、読み込み済みの依存先面として受け取る。索引の提供者のテーブルは読み込み済みであること。
 * - テーブルは `initTables` で作る (名前の重なりを調べてから作る)
 * - 読む側の store の範囲は `createReadScope` で作る (検査が無効なら undefined)。
 *   consume (consumer) と allow の間は `restricted` の印を立て、自分のテーブルだけを範囲にする。
 *   他 (core・query・operation の関数) は、自分と推移的な依存先のテーブルを範囲にする
 */
async function instantiate(
  {
    sqlStore,
    initTables,
    createReadScope,
  }: {
    sqlStore: SqlStore
    initTables: (owner: TableOwner, tables: TableDefs) => Promise<void>
    createReadScope: (
      subject: string,
      getRange: () => ReadRange
    ) => ReadScopeCheck | undefined
  },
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

  await initTables({ kind: 'plugin', name }, table)

  // 書き込みの許可 (consumer の間)
  let consuming = false
  // 読む範囲を自分のテーブルに限る印 (consumer と allow の間)
  let restricted = false
  const ownRange: ReadRange = {
    readable: sqlTableNames(table),
    context: 'while consuming or allowing',
  }
  const dependencyRange: ReadRange = {
    readable: [
      ...new Set(
        [...collectDefinitions(def)].flatMap((d) =>
          sqlTableNames(d.table as TableDefs)
        )
      ),
    ],
    context: 'outside consume and allow',
  }
  const read = def.repository.read({
    store: createReadStore(
      sqlStore,
      createReadScope(`${name} plugin`, () =>
        restricted ? ownRange : dependencyRange
      )
    ),
  })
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
      restricted = true
      return () => {
        consuming = false
        restricted = false
        end()
      }
    },
    () => {
      restricted = true
      return () => {
        restricted = false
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
  adapt({ sqlStore }, { checkReadScope }: { checkReadScope: boolean }) {
    // 定義 -> 読み込み中・読み込み済みのプラグイン。同じ定義はいつも同じインスタンスになる
    const loaded = new Map<AnyDefinition, Promise<AnyLoadedPlugin>>()
    // getPlugins で読み込んだプラグイン (名前 -> インスタンス)
    const pluginsByName = new Map<string, AnyLoadedPlugin>()
    // 定義 -> 読み込み中・読み込み済みの索引の提供者。同じ定義はいつも同じインスタンスになる
    const loadedIndexes = new Map<AnyIndexDefinition, Promise<AnyLoadedIndex>>()
    // getPlugins で読み込んだ索引の提供者 (名前 -> インスタンス)。プラグインの名前の一覧には出さない
    const indexesByName = new Map<string, AnyLoadedIndex>()
    // 読み込んだプラグイン -> 自分と推移的な依存先の名前
    const dependencyNames = new WeakMap<AnyLoadedPlugin, ReadonlySet<string>>()
    // SQL のテーブル名 -> 持ち主。ログの operations は初めから載せる
    const tableOwners = new Map<string, TableOwner>([
      ['operations', { kind: 'log' }],
    ])

    /**
     * 持ち主のテーブルを作る。作る前にテーブルの SQL の名前を持ち主の表と突き合わせ、別の持ち主かログと重なれば、
     * どれも作らずに例外を投げる。同じ名前の持ち主 (同じ名前の別の定義) は通す (名前の重なりのエラーに任せる)
     */
    async function initTables(owner: TableOwner, tables: TableDefs) {
      const tableDefs = Object.values(tables)
      for (const tableDef of tableDefs) {
        const tableName = sqlTableName(tableDef)
        const existing = tableOwners.get(tableName)
        if (existing !== undefined && !isSameOwner(existing, owner)) {
          throw new Error(
            `table ${tableName} of ${describeOwner(owner)} is already owned by ${describeOwner(existing)}`
          )
        }
      }
      // 待つ前に載せる (並行に読み込む別の持ち主との重なりも見つけるため)
      for (const tableDef of tableDefs) {
        tableOwners.set(sqlTableName(tableDef), owner)
      }
      for (const tableDef of tableDefs) {
        await sqlStore.table(tableDef).init()
      }
    }

    // 文の読むテーブルを求める部品。検査が無効なら作らない
    const finder = checkReadScope ? createReadTableFinder(sqlStore) : undefined

    /**
     * 読む側の store の範囲の検査を作る (検査が無効なら undefined)。`getRange` は、文を呼んだ時点の文脈の範囲を返す。
     * 範囲の外のテーブルを読む文は、読んだ主体 (`subject`)、テーブルとその持ち主、文脈、範囲を書いた例外にする
     */
    function createReadScope(
      subject: string,
      getRange: () => ReadRange
    ): ReadScopeCheck | undefined {
      if (finder === undefined) {
        return undefined
      }
      return {
        finder,
        capture() {
          const { readable, context } = getRange()
          return (tables) => {
            const readableSet = new Set(readable)
            const outside = [...tables].filter((t) => !readableSet.has(t))
            if (outside.length <= 0) {
              return
            }
            const described = outside
              .map(
                (t) => `${t} (owned by ${describeOwner(tableOwners.get(t))})`
              )
              .join(', ')
            throw new Error(
              `${subject} cannot read ${described}${context === undefined ? '' : ` ${context}`}: ` +
                `it can read ${0 < readable.length ? readable.join(', ') : 'no tables'}`
            )
          }
        },
      }
    }

    /** 索引の提供者を読み込む (テーブルを作り、query を作る)。提供者は他に依存しない */
    function loadIndex(def: AnyIndexDefinition): Promise<AnyLoadedIndex> {
      const existing = loadedIndexes.get(def)
      if (existing) {
        return existing
      }
      const promise = (async (): Promise<AnyLoadedIndex> => {
        await initTables({ kind: 'index', name: def.name }, def.table)
        // 提供者の query は、提供者のテーブルだけを読める
        const range: ReadRange = { readable: sqlTableNames(def.table) }
        return {
          name: def.name,
          table: def.table,
          query: def.query({
            store: createReadStore(
              sqlStore,
              createReadScope(`${def.name} index`, () => range)
            ),
          }),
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
        const plugin = await instantiate(
          { sqlStore, initTables, createReadScope },
          def,
          dependencies
        )
        dependencyNames.set(
          plugin,
          new Set([...collectDefinitions(def)].map(({ name }) => name))
        )
        return plugin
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
      /**
       * getPlugins で読み込んだプラグインの、自分と推移的な依存先の名前の集合。
       * 読み込んでいない名前 (索引の提供者の名前を含む) は例外を投げる
       */
      getDependencies(name: string): ReadonlySet<string> {
        const plugin = pluginsByName.get(name)
        const names = plugin && dependencyNames.get(plugin)
        if (names === undefined) {
          throw new Error(`plugin '${name}' is not loaded`)
        }
        return names
      },
    }
  },
})

/**
 * `checkReadScope` が真なら、プラグインと索引の提供者の読む側の store が、文の読むテーブルを文脈ごとの範囲と比べ、
 * 外れたら実行の前に例外を投げる (開発中とテスト用。既定は無効)
 */
export const initPluginManager = pluginManagerI.register({
  createInternal(
    {},
    { checkReadScope = false }: { checkReadScope?: boolean } = {}
  ) {
    return { checkReadScope }
  },
})
