import * as di from '@my/util/di/injectable.ts'
import {
  sqlStoreI,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import {
  beginPluginRebuild,
  finishPluginRebuild,
  readFormatRecord,
  reconcileFormats,
  type FormatOwner,
  type OwnerFormat,
  type RecordedFormat,
} from './db-format.ts'
import { internalOwners } from './internal-tables.ts'
import {
  hasOperations,
  hasStaleOperations,
  operationLogI,
} from './operation-log.ts'
import { describePluginFormat } from './plugin-format.ts'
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

/** エラーのメッセージに書く、テーブルの持ち主 */
function describeOwner(owner: FormatOwner | undefined): string {
  if (owner === undefined) {
    return 'no plugin or index'
  }
  switch (owner.kind) {
    case 'log':
      return 'the operation log'
    case 'formats':
      return 'the format records'
    default:
      return `${owner.kind} '${owner.name}'`
  }
}

function isSameOwner(a: FormatOwner, b: FormatOwner): boolean {
  return a.kind === b.kind && a.name === b.name
}

/** 名前で引く、プラグインか索引の提供者の定義 */
export type NamedDefinition =
  | { kind: 'plugin'; def: AnyDefinition }
  | { kind: 'index'; def: AnyIndexDefinition }

/**
 * 定義から、依存先と宣言した索引の提供者を推移的にたどり、名前ごとにまとめる。
 * Map の順は、依存先と宣言した提供者が、それを持つプラグインより先になる。
 * プラグインと提供者を通して、同じ名前の別の定義があれば (`known` にあるものを含む)、名前の重なりの例外を投げる。
 * 依存の循環も例外を投げる。どちらも、読み込みやテーブルの作成の前に検出するため
 */
export function collectDefinitions(
  defs: Iterable<AnyDefinition>,
  known: ReadonlyMap<string, NamedDefinition> = new Map()
): Map<string, NamedDefinition> {
  const collected = new Map<string, NamedDefinition>()
  const add = (entry: NamedDefinition) => {
    const { name } = entry.def
    const existing = collected.get(name) ?? known.get(name)
    if (existing === undefined || existing.def === entry.def) {
      collected.set(name, entry)
      return
    }
    throw new Error(
      entry.kind === 'plugin' && existing.kind === 'plugin'
        ? `another plugin named '${name}' is already loaded`
        : `another plugin or index named '${name}' is already loaded`
    )
  }
  const visit = (def: AnyDefinition, path: readonly AnyDefinition[]) => {
    if (path.includes(def)) {
      throw new Error(
        `circular dependency of plugins: ${[...path, def].map((d) => d.name).join(' -> ')}`
      )
    }
    if (collected.get(def.name)?.def === def) {
      return
    }
    for (const dependency of Object.values(def.dependencies as Dependencies)) {
      visit(dependency, [...path, def])
    }
    for (const index of Object.values(def.indexes as Indexes)) {
      add({ kind: 'index', def: index })
    }
    add({ kind: 'plugin', def })
  }
  for (const def of defs) {
    visit(def, [])
  }
  return collected
}

/** 名前で引く定義の、テーブルの持ち主 */
function ownerOf(entry: NamedDefinition): FormatOwner {
  return { kind: entry.kind, name: entry.def.name }
}

/**
 * プラグインか索引の提供者の、形式の記録に書く形式 (db-format)。
 * 索引の提供者は `describePluginFormat`。プラグインは `describePluginFormat` に、宣言した索引の提供者の名前の一覧
 * (名前の符号単位の順に並べ、重なりを除く。`.indexes({ ... })` のキーの順だけの変化を違いにしない) を足したもの
 * (提供者の行は宣言したプラグインの consume が作るので、宣言の増減は、ログにある operation から作るべき行の増減になる)
 */
export function describeRecordFormat(entry: NamedDefinition): RecordedFormat {
  const format = describePluginFormat(entry.def)
  if (entry.kind === 'index') {
    return format
  }
  const indexes = [
    ...new Set(
      Object.values(entry.def.indexes as Indexes).map(({ name }) => name)
    ),
  ].sort((a, b) => (a < b ? -1 : b < a ? 1 : 0))
  return { ...format, indexes }
}

/** 定義と、その推移的な依存先の定義 (自分が先頭) */
function pluginDefinitionsOf(def: AnyDefinition): AnyDefinition[] {
  return [
    def,
    ...[...collectDefinitions([def]).values()].flatMap((entry) =>
      entry.kind === 'plugin' && entry.def !== def ? [entry.def] : []
    ),
  ]
}

/**
 * プラグインか索引の提供者の `query` の関数 (プラグインは core と operation の関数も) が読めるテーブルの SQL の名前 (spec plugin-read-scope)。
 * プラグインは自分と推移的な依存先のテーブル、提供者は提供者のテーブルだけ。
 * 読む側の store の範囲と、検索の実行器の列の検査 (`getQueryReadableTables`) が同じ求め方を使う
 */
function queryReadableTables(entry: NamedDefinition): readonly string[] {
  if (entry.kind === 'index') {
    return sqlTableNames(entry.def.table)
  }
  return [
    ...new Set(
      pluginDefinitionsOf(entry.def).flatMap((d) =>
        sqlTableNames(d.table as TableDefs)
      )
    ),
  ]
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
 * 定義を 1 つ読み込む。依存先は、読み込み済みの依存先面として受け取る。
 * - DB に触らない (テーブルを作らない。作るのは形式の照合)。store・repository・書き口・各部分の関数を作るだけ
 * - 読む側の store の範囲は `createReadScope` で作る (検査が無効なら undefined)。
 *   consume (consumer) と allow の間は `restricted` の印を立て、自分のテーブルだけを範囲にする。
 *   他 (core・query・operation の関数) は、自分と推移的な依存先のテーブルを範囲にする
 */
function instantiate(
  {
    sqlStore,
    createReadScope,
  }: {
    sqlStore: SqlStore
    createReadScope: (
      subject: string,
      getRange: () => ReadRange
    ) => ReadScopeCheck | undefined
  },
  def: AnyDefinition,
  dependencies: { [key in string]: AnyLoadedPlugin }
): AnyLoadedPlugin {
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

  // 書き込みの許可 (consumer の間)
  let consuming = false
  // 読む範囲を自分のテーブルに限る印 (consumer と allow の間)
  let restricted = false
  const ownRange: ReadRange = {
    readable: sqlTableNames(table),
    context: 'while consuming or allowing',
  }
  const dependencyRange: ReadRange = {
    readable: queryReadableTables({ kind: 'plugin', def }),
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
    sendable: def.sendable,
    deviceLocal: def.deviceLocal,
    device: def.device,
    table,
  }
}

export const pluginManagerI = di.defineInjectable({
  // 照合 (getPlugins) は、同じ DB の内部の持ち主 (形式の記録の表とログ) の照合が済んでいることを前提にする。
  // その順を、ログへの依存で守る (ログの adapt が内部の持ち主を照合する)
  dependencies: { sqlStore: sqlStoreI, operationLog: operationLogI },
  adapt({ sqlStore }, { checkReadScope }: { checkReadScope: boolean }) {
    // 定義 -> 読み込んだプラグイン。同じ定義はいつも同じインスタンスになる
    const loaded = new Map<AnyDefinition, AnyLoadedPlugin>()
    // getPlugins で読み込んだプラグイン (名前 -> インスタンス)
    const pluginsByName = new Map<string, AnyLoadedPlugin>()
    // 定義 -> 読み込んだ索引の提供者。同じ定義はいつも同じインスタンスになる
    const loadedIndexes = new Map<AnyIndexDefinition, AnyLoadedIndex>()
    // getPlugins で読み込んだ索引の提供者 (名前 -> インスタンス)。プラグインの名前の一覧には出さない
    const indexesByName = new Map<string, AnyLoadedIndex>()
    // getPlugins で読み込んだプラグインと提供者の定義 (名前 -> 定義)。名前の重なりの検査と、形式の照合の「それまでに読み込んだ」に使う
    const named = new Map<string, NamedDefinition>()
    // 読み込んだプラグイン -> 自分と推移的な依存先の名前
    const dependencyNames = new WeakMap<AnyLoadedPlugin, ReadonlySet<string>>()
    // SQL のテーブル名 -> 持ち主。内部の表と索引は、どの DB のものも初めから載せる
    // (ほかの DB の内部の表の名前も、作り直しで捨てられない名前なので、プラグインの表に使わせない)
    const tableOwners = new Map<string, FormatOwner>(
      Object.values(internalOwners)
        .flat()
        .flatMap(({ owner, names }) =>
          names.map((name) => [name, owner] as const)
        )
    )
    // 実行中の getPlugins があるか
    let running = false
    // 作り直しを待つプラグイン (名前 -> 始め (表の作り直しと印) を済ませたか)。plugin-runtime が排他の入口で片付ける
    const pendingRebuilds = new Map<string, { begun: boolean }>()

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

    /** 索引の提供者のインスタンスを作る (DB に触らない)。提供者は他に依存しない */
    function instantiateIndex(def: AnyIndexDefinition): AnyLoadedIndex {
      // 提供者の query は、提供者のテーブルだけを読める
      const range: ReadRange = {
        readable: queryReadableTables({ kind: 'index', def }),
      }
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
    }

    /**
     * 持ち主の組のテーブルの SQL の名前を、持ち主の表 (それまでに読み込んだものと内部の表と索引) と組の中で突き合わせ、
     * 別の持ち主と重なれば例外を投げる。組のテーブル名 -> 持ち主を返す (持ち主の表には載せない)
     */
    function checkTableNames(
      entries: readonly NamedDefinition[]
    ): Map<string, FormatOwner> {
      const added = new Map<string, FormatOwner>()
      for (const entry of entries) {
        const owner = ownerOf(entry)
        for (const tableName of sqlTableNames(entry.def.table as TableDefs)) {
          const existing = added.get(tableName) ?? tableOwners.get(tableName)
          if (existing !== undefined && !isSameOwner(existing, owner)) {
            throw new Error(
              `table ${tableName} of ${describeOwner(owner)} is already owned by ${describeOwner(existing)}`
            )
          }
          added.set(tableName, owner)
        }
      }
      return added
    }

    /** 持ち主の、形式の照合に渡す形式と作り方 */
    function ownerFormatOf(entry: NamedDefinition): OwnerFormat {
      return {
        owner: ownerOf(entry),
        format: describeRecordFormat(entry),
        async create(store) {
          for (const tableDef of Object.values(entry.def.table as TableDefs)) {
            await store.table(tableDef).init()
          }
        },
      }
    }

    /**
     * 定義と、その依存先を定義からたどってすべて読み込む (getPlugins の本体)。次の順に行い、1〜4 のどこで失敗しても、
     * 名前から引けるものも持ち主の表も変えず、DB にも書かない (Decision 3)
     * 1. 依存先と宣言した提供者をたどって持ち主の組を集め、名前の重なり (それまでに読み込んだものとも) と依存の循環を検査する
     * 2. テーブル名の重なりを、メモリ上の持ち主の表で検査する
     * 3. まだ読み込んでいない定義を instantiate する (DB に触らない)
     * 4. 組の全体を 1 回で照合し、記録の無い持ち主のテーブルを作って記録する (1 つのトランザクション)
     * 5. 名前と持ち主の表に載せ、読み込んだものとして持つ
     */
    async function loadAll(defs: readonly AnyDefinition[]): Promise<void> {
      // 1.
      const collected = collectDefinitions(defs, named)
      // 2.
      const addedTables = checkTableNames(
        [...collected.values()].filter(
          (entry) => named.get(entry.def.name)?.def !== entry.def
        )
      )
      // 3. collected の順は、依存先と宣言した提供者が、それを持つプラグインより先になる
      const newPlugins = new Map<AnyDefinition, AnyLoadedPlugin>()
      const newIndexes = new Map<AnyIndexDefinition, AnyLoadedIndex>()
      for (const entry of collected.values()) {
        if (entry.kind === 'index') {
          if (!loadedIndexes.has(entry.def)) {
            newIndexes.set(entry.def, instantiateIndex(entry.def))
          }
          continue
        }
        const { def } = entry
        if (loaded.has(def)) {
          continue
        }
        const dependencies = Object.fromEntries(
          Object.entries(def.dependencies as Dependencies).map(
            ([key, dependency]) => {
              const plugin =
                loaded.get(dependency) ?? newPlugins.get(dependency)
              if (plugin === undefined) {
                // collectDefinitions の順から起こらない
                throw new Error(
                  `dependency '${dependency.name}' of plugin '${def.name}' is not instantiated`
                )
              }
              return [key, plugin]
            }
          )
        )
        newPlugins.set(
          def,
          instantiate({ sqlStore, createReadScope }, def, dependencies)
        )
      }
      // 4. 照合を通らなかった定義は「それまでに読み込んだ」に数えない (named に載せるのは照合の後)
      const { rebuilding } = await reconcileFormats(
        sqlStore,
        [...collected.values()].map(ownerFormatOf),
        {
          route: 'loaded',
          known: [...named.values()].map(ownerFormatOf),
          log: { hasOperations, hasStaleOperations },
        }
      )
      for (const name of rebuilding) {
        pendingRebuilds.set(name, { begun: true })
      }
      // 5.
      for (const [tableName, owner] of addedTables) {
        tableOwners.set(tableName, owner)
      }
      for (const [def, index] of newIndexes) {
        loadedIndexes.set(def, index)
      }
      for (const [def, plugin] of newPlugins) {
        loaded.set(def, plugin)
        dependencyNames.set(
          plugin,
          new Set(pluginDefinitionsOf(def).map(({ name }) => name))
        )
      }
      for (const [name, entry] of collected) {
        named.set(name, entry)
        if (entry.kind === 'plugin') {
          pluginsByName.set(name, loadedPlugin(entry.def))
        } else {
          indexesByName.set(name, loadedIndex(entry.def))
        }
      }
    }

    /** 読み込んだプラグインの、形式の照合に渡す形式と作り方。読み込んでいなければ例外 */
    function loadedPluginFormat(name: string): OwnerFormat {
      const entry = named.get(name)
      if (entry?.kind !== 'plugin') {
        throw new Error(`plugin '${name}' is not loaded`)
      }
      return ownerFormatOf(entry)
    }

    function loadedPlugin(def: AnyDefinition): AnyLoadedPlugin {
      const plugin = loaded.get(def)
      if (plugin === undefined) {
        throw new Error(`plugin '${def.name}' is not loaded`)
      }
      return plugin
    }

    function loadedIndex(def: AnyIndexDefinition): AnyLoadedIndex {
      const index = loadedIndexes.get(def)
      if (index === undefined) {
        throw new Error(`index '${def.name}' is not loaded`)
      }
      return index
    }

    return {
      /**
       * 定義と、その依存先を定義からたどってすべて読み込み、渡したキーごとに読み込んだプラグインを返し、名前から引けるようにする。
       * 読み込むときに、`repository` と各部分の関数を呼び、`table` のテーブルを形式の記録 (db-format) に従って作る。
       * 宣言した索引の提供者も読み込み、`getIndexByName` で引けるようにする (プラグインの名前の一覧には出さない)。
       * 既に読み込んだプラグインか提供者と同じ名前の、別の定義があれば例外を投げ、名前から引けるものを置き換えない。
       * 同じ定義の再読み込み (他のプラグインの依存としての読み込みを含む) は、同じインスタンスを返す。
       * 同じ pluginManager で実行中の getPlugins があれば、入口で例外を投げる
       */
      async getPlugins<const Defs extends { [key in string]: AnyDefinition }>(
        defs: Defs
      ): Promise<{ [key in keyof Defs]: LoadedPluginOf<Defs[key]> }> {
        if (running) {
          throw new Error(
            'getPlugins is called while another getPlugins of the same plugin manager is running'
          )
        }
        running = true
        try {
          await loadAll(Object.values(defs))
        } finally {
          running = false
        }
        return Object.fromEntries(
          Object.entries(defs).map(([key, def]) => [key, loadedPlugin(def)])
        ) as { [key in keyof Defs]: LoadedPluginOf<Defs[key]> }
      },
      /**
       * 作り直しを待つプラグインの名前と、始め (表の作り直しと印。table-rebuild の手順 1) を済ませたか。
       * getPlugins の照合で作り直すと決めたもの (始めは照合のトランザクションで済ませる) と、`requireRebuild` で積んだもの
       */
      getPendingRebuilds(): { name: string; begun: boolean }[] {
        return [...pendingRebuilds].map(([name, { begun }]) => ({
          name,
          begun,
        }))
      },
      /** プラグインを作り直しを待つものに積む (始めはまだ)。作り直しが途中で失敗したときに、次の機会にやり直すため */
      requireRebuild(name: string) {
        loadedPluginFormat(name)
        pendingRebuilds.set(name, { begun: false })
      },
      /**
       * プラグインの作り直しの始め (table-rebuild の手順 1)。表を捨てて作り、宣言した提供者から行を消し、記録を印に書き換え、作り直しを待つものに積む。
       * 呼ぶ側がトランザクションの中で呼ぶ (照合と同じ db-format の関数を使う)
       */
      async beginRebuild(name: string) {
        const plugin = loadedPluginFormat(name)
        const providers = new Map(
          [...named.values()].flatMap((entry) =>
            entry.kind === 'index'
              ? [[entry.def.name, ownerFormatOf(entry)] as const]
              : []
          )
        )
        await beginPluginRebuild(
          sqlStore,
          plugin,
          await readFormatRecord(sqlStore, plugin.owner),
          providers
        )
        pendingRebuilds.set(name, { begun: true })
      },
      /** プラグインの作り直しの終わり (手順 4)。今の形式を記録し、作り直しを待つものから外す。呼ぶ側がトランザクションの中で呼ぶ */
      async finishRebuild(name: string) {
        await finishPluginRebuild(sqlStore, loadedPluginFormat(name))
        pendingRebuilds.delete(name)
      },
      getPluginByName(name: string): AnyLoadedPlugin | undefined {
        return pluginsByName.get(name)
      },
      /**
       * getPlugins で読み込んだプラグイン (`plugin`) か索引の提供者 (`index`) の、`query` の関数が読めるテーブルの SQL の名前。
       * 読む側の store の範囲と同じ求め方 (spec plugin-read-scope)。読み込んでいない名前は undefined
       */
      getQueryReadableTables(
        kind: 'plugin' | 'index',
        name: string
      ): readonly string[] | undefined {
        const entry = named.get(name)
        return entry?.kind === kind ? queryReadableTables(entry) : undefined
      },
      /** getPlugins で読み込んだプラグインが宣言した索引の提供者を、名前から引く */
      getIndexByName(name: string): AnyLoadedIndex | undefined {
        return indexesByName.get(name)
      },
      /** getPlugins で読み込んだプラグインが宣言した索引の提供者の名前。読み込んでいない名前は空 */
      getDeclaredIndexes(plugin: string): string[] {
        const entry = named.get(plugin)
        return entry?.kind === 'plugin'
          ? Object.values(entry.def.indexes as Indexes).map(({ name }) => name)
          : []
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
