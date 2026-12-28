import type { Json } from '@my/util/json/index.ts'
import type { Infer, ObjectSchema, Schema } from '@my/util/json/schema.ts'
import type { ColumnDef } from '@my/util/sql-store/interface.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import type { StampedOperation } from '../core-format.ts'
import type {
  AnyTableDef,
  IndexWriteStore,
  ReadStore,
  TableDefs,
  WriteStore,
} from './store.ts'

export type { StampedOperation }

/** operation の body。キーに名前を持つ JSON のオブジェクトで、形は type ごとの body のスキーマが決める */
export type OperationBody = { [key in string]: Json }

/**
 * 画面と本体の境を越える値の型 (core の関数の引数と戻り値、operation の関数の引数、境のメッセージ)。
 * JSON の値 (null・文字列・真偽値・数と、それだけからなる配列とオブジェクト)。配列とオブジェクトは readonly でもよい。
 * オブジェクトの省略できるプロパティを許すため、プロパティの値は undefined を許す (境は送る前にプロパティの undefined を落とす)。
 * 配列の要素と一番外の値は undefined を許さない。
 * interface の型は暗黙の index signature を持たないので当てはまらない (type の別名で書く)。`any` は当てはまる (境の実行時の検査で落ちる)
 */
export type JsonValue =
  | null
  | string
  | number
  | boolean
  | readonly JsonValue[]
  | { readonly [key in string]?: JsonValue }

export type Operation = {
  plugin: string
  type: string
  body: OperationBody
}

/** プラグインが宣言した、operation の type ごとの版と body のスキーマ */
export type PluginSchema = {
  readonly [type in string]: {
    /** body の版。1 以上の整数 */
    readonly version: number
    readonly body: ObjectSchema
  }
}

/** consumer の第 1 引数。operation の付帯情報のうち consumer に渡すものと、id から導いた作成時刻 */
export type OperationMeta = Pick<
  StampedOperation,
  'id' | 'lamport' | 'actor' | 'user'
> & {
  /** 作成時刻 (unix 時刻のミリ秒)。id (UUIDv7) の先頭 48 bit から導く */
  time: number
}

/** allow の第 1 引数。operation の付帯情報のうち、許可の判定に使う `user` だけ */
export type AllowMeta = Pick<StampedOperation, 'user'>

/** 受信した operation の consume の結果。allow で拒否したら `'ignored'` (consumer は呼ばない) */
export type ConsumeResult = 'applied' | 'ignored'

/** consume に渡す operation。ログに記録した operation から、consume に使わない seq を除いたもの */
export type ConsumedOperation = Omit<StampedOperation, 'seq'>

/** 条件の列。tsutil の列の定義 (列の型と表を持つ)。値は検索の実行器が列の型に合わせて SQL の値に変える */
export type Column = ColumnDef<string>

export type Condition =
  | {
      column: Column
      operator: QueryOperator
      /** 列の型の値。`in` と `not in` は列の型の値の配列 */
      value: unknown
    }
  | {
      connection: 'and' | 'or'
      conditions: Condition[]
    }
export type QueryOperator =
  | 'equal'
  | 'not_equal'
  | 'less_than'
  | 'greater_than'
  | 'in'
  | 'not in'
  /**
   * `string` の列の値が、条件の値を部分に含む (`client-core/src/search.ts` の `buildSearchSql`)。列に tsutil の全文索引があり、
   * 値が 3 文字以上 (`isIndexedContainsValue`) なら全文索引で引く。列の値と条件の値が ASCII の大文字を含まなければ、どちらで引いても同じ一致になる
   */
  | 'contains'
/**
 * query の関数が返す、レコードの一致の条件。要素ごとに、`condition` を満たす行の `idColumn` の値を ID の集合とし、要素の一致の和を表す
 * (prefix を提供する複数のテーブルの条件を or でつなぐため)。空の配列はどのレコードにも一致しない。
 * `condition` の列は `idColumn` と同じ表の列に限る (検索の実行器が検査する。`client-core/src/search.ts`)
 */
export type Queries = {
  idColumn: Column
  condition: Condition
}[]

/** この端末に要る中身。`allowMetered` は、従量制の回線でも取ってよいか */
export type BlobWant = { blob: string; allowMetered: boolean }

/** record が使っている中身 (索引の提供者 `blobRefs` に登録したもの) */
export type BlobRef = {
  recordId: string
  blob: string
  mediaType: string
  size: number
}

/** 端末固有の設定の 1 つの鍵の宣言 (`.deviceLocal`)。`reason` は「この端末だけの設定」の画面に出す */
export type DeviceLocalDecl<S extends Schema<any> = Schema<any>> = {
  readonly schema: S
  readonly reason: string
}

/** 端末固有の設定の宣言 (鍵 → 宣言) */
export type DeviceLocalDecls = { readonly [key in string]: DeviceLocalDecl }

/** 宣言した鍵の値の型 */
export type DeviceLocalValue<
  Decls extends DeviceLocalDecls,
  K extends keyof Decls,
> = Infer<Decls[K]['schema']>

/** 端末固有の設定を読む口。宣言した鍵だけを読める。値が無いか、宣言のスキーマに合わなければ undefined */
export type DeviceLocalReader<Decls extends DeviceLocalDecls> = {
  get<K extends keyof Decls & string>(
    key: K
  ): Promise<DeviceLocalValue<Decls, K> | undefined>
}

/**
 * 端末固有の設定を読み書きする口。ほかの端末には送らない。値 `undefined` は消す。
 * `update` は読んでから書くまでを 1 つのトランザクションで行う (`fn` は同期の関数)
 */
export type DeviceLocalWriter<Decls extends DeviceLocalDecls> =
  DeviceLocalReader<Decls> & {
    set<K extends keyof Decls & string>(
      key: K,
      value: DeviceLocalValue<Decls, K> | undefined
    ): Promise<void>
    update<K extends keyof Decls & string>(
      key: K,
      fn: (
        value: DeviceLocalValue<Decls, K> | undefined
      ) => DeviceLocalValue<Decls, K> | undefined
    ): Promise<void>
  }

/** 端末の部分の読むだけの関数 (`reads`・`wants`・`firings`) が呼ばれるたびに受け取るもの。呼び出しが終わると使えない */
export type DeviceReadContext<
  Decls extends DeviceLocalDecls = DeviceLocalDecls,
  Blob extends boolean = boolean,
> = { deviceLocal: DeviceLocalReader<Decls> } & (Blob extends true
  ? {
      /** 自分の record が使っている中身をすべて読む */
      refs: () => Promise<BlobRef[]>
    }
  : {})

/** 端末の部分の書く関数 (`actions`・`settle`) が呼ばれるたびに受け取るもの。呼び出しが終わると使えない */
export type DeviceWriteContext<
  Decls extends DeviceLocalDecls = DeviceLocalDecls,
  Blob extends boolean = boolean,
> = { deviceLocal: DeviceLocalWriter<Decls> } & (Blob extends true
  ? {
      refs: () => Promise<BlobRef[]>
      /**
       * 中身をこの端末から消す。ほかの端末には聞かない (どこにも無くなることがある)。
       * ほかのプラグインが要ると言っている中身は消さずに、番号を `kept` で返す
       */
      drop: (blobs: readonly string[]) => Promise<{ kept: string[] }>
    }
  : {})

/**
 * この端末で鳴らすもの (鳴らす土台。firing を参照)。`id` はプラグインの中で一意、`at` は epoch ミリ秒。
 * `ring` は `alarm` (音と止める画面) か `notify` (通知だけ)。`countdown` が真なら、鳴るまで残り時間を出す
 */
export type Firing = {
  id: string
  at: number
  title: string
  body: string | null
  ring: 'alarm' | 'notify'
  countdown: boolean
}

/** 鳴らす土台の側で起きたこと。`at` は元の予約の時刻 */
export type FiringEvent = {
  kind: 'fired' | 'cancelled' | 'missed'
  id: string
  at: number
}

/** 端末の部分の関数 (第 1 引数に context、残りが画面から渡す引数) */
export type DeviceFns<Context> = {
  [name in string]: (context: Context, ...args: any[]) => unknown
}

/** context を問わない端末の部分の関数 */
export type DeviceActionFns = DeviceFns<any>

/**
 * 端末の部分。`actions` は画面から呼ぶ書く関数、`reads` は画面が `watch` の中でも呼べる読むだけの関数。
 * `wants` (この端末に要る中身を取る順に) は `blobRefs` を宣言したプラグインだけが書ける。
 * `firings` はこの端末で鳴らすもの、`settle` は鳴らす土台の側で起きたことを受け取る。
 * どれも本体が、プラグインごとに 1 本の列に通して呼ぶ
 */
export type DevicePart<
  Actions extends DeviceActionFns = DeviceActionFns,
  Reads extends DeviceActionFns = DeviceActionFns,
  Decls extends DeviceLocalDecls = DeviceLocalDecls,
  Blob extends boolean = boolean,
> = {
  actions: Actions
  reads?: Reads
  firings?: (
    context: DeviceReadContext<Decls, Blob>
  ) => Promisable<readonly Firing[]>
  settle?: (
    context: DeviceWriteContext<Decls, Blob>,
    events: readonly FiringEvent[]
  ) => Promisable<void>
} & (Blob extends true
  ? {
      wants?: (context: DeviceReadContext<Decls, Blob>) => Promise<BlobWant[]>
    }
  : { wants?: never })

/** 型を問わない端末の部分 (定義が持つ形。本体は context を作って関数を呼ぶ) */
export type AnyDevicePart = {
  actions: DeviceActionFns
  reads?: DeviceActionFns
  firings?: (context: any) => Promisable<readonly Firing[]>
  settle?: (context: any, events: readonly FiringEvent[]) => Promisable<void>
  wants?: (context: any) => Promise<BlobWant[]>
}

/** 書く・読む関数の、context を除いた画面から呼ぶ形 */
export type DeviceFnsWithoutContext<Fns extends DeviceActionFns> = {
  [fn in keyof Fns]: Fns[fn] extends (context: any, ...args: infer P) => infer R
    ? (...args: P) => R
    : never
}

/** `define()` が返す定義の型の情報 */
export type PluginTypes = {
  name: string
  /** 依存先のプラグインの定義 */
  dependencies: { readonly [key in string]: PluginDefinition<any> }
  /** 使う索引の提供者の定義。consumer が書き口を `derived` で受け取る */
  indexes: { readonly [key in string]: IndexDefinition<any> }
  table: TableDefs
  /** operation の関数の、type ごとの引数の型 */
  operationArgs: { [type in string]: any[] }
  core: { [name in string]: (...args: any[]) => unknown }
  query: { [name in string]: (...args: any[]) => Promisable<Queries> }
  /** 端末の部分の、画面から呼ぶ書く関数 (context を除いた形) */
  device: { [name in string]: (...args: any[]) => unknown }
  /** 端末の部分の、画面から呼ぶ読むだけの関数 (context を除いた形) */
  deviceReads: { [name in string]: (...args: any[]) => unknown }
}

/** operation の関数が返すもの。先頭がその type の body で、他のプラグインの operation が続く */
export type RawOperationResult<Body = OperationBody> = Promisable<
  [Body, ...Operation[]]
>

/**
 * `definePlugin()...define()` が返す、プラグインの定義。素のデータで、読み込みは pluginManager が行う。
 * 各部分は、受け取るものを引数にとり、type や名前ごとの関数を返す関数
 */
export interface PluginDefinition<T extends PluginTypes> {
  readonly name: T['name']
  readonly dependencies: T['dependencies']
  readonly indexes: T['indexes']
  readonly table: T['table']
  /** operation の type ごとの版と body のスキーマ (正規化済み) */
  readonly schema: PluginSchema
  readonly repository: {
    readonly read: (context: { store: ReadStore }) => {}
    readonly write: (context: {
      store: WriteStore<AnyTableDef>
      read: any
    }) => {}
  }
  readonly consumer: (context: { repo: any; derived: any }) => {
    [type in string]: (meta: OperationMeta, body: any) => Promise<void>
  }
  /** type ごとの許可の判定。書かない type は許可する */
  readonly allow: (context: { repo: any }) => {
    [type in string]?: (meta: AllowMeta, body: any) => Promisable<boolean>
  }
  readonly operation: (context: { repo: any; plugins: any }) => {
    [type in keyof T['operationArgs']]: (
      ...args: T['operationArgs'][type]
    ) => RawOperationResult
  }
  readonly core: (context: { repo: any; plugins: any }) => T['core']
  readonly query: (context: { repo: any }) => T['query']
  /** 端末固有の設定の宣言 (`.deviceLocal`)。書かないプラグインは空 */
  readonly deviceLocal: DeviceLocalDecls
  /** 端末の部分。受け取るのは自分の core だけで、ほかは呼び出しごとの context で受け取る。書かないプラグインは null */
  readonly device: ((context: { core: any }) => AnyDevicePart) | null
  /**
   * 送り手 (sender-runtime) が送ってよい type の名前 (名前の順)。`.sendable` で宣言する。
   * DB の形式の記録には入らない (変えても作り直さない)
   */
  readonly sendable: readonly string[]
}

/** 定義から生成する operation の関数。テーブルを変えずに operation の配列を返す */
export type Operations<Args extends PluginTypes['operationArgs']> = {
  [type in keyof Args]: (...args: Args[type]) => Promise<Operation[]>
}

/**
 * 読み込んだプラグイン (client-core の内部の型)。runtime 面 (name / schema / consume / query) と
 * 依存先面 (operation / core / table) を平らに持つ
 */
export interface LoadedPlugin<T extends PluginTypes> {
  name: T['name']
  /** operation の type ごとの版と body のスキーマ */
  schema: PluginSchema
  /**
   * `operation.version` を `operation.type` のスキーマの版と比べ、等しければ `operation.body` を body のスキーマで検査し、
   * 合えば consumer を、第 1 引数に付帯情報、第 2 引数に body を渡して呼ぶ。consumer を呼ぶ間だけ書く側の store が書ける。
   * consumer の前に、その type の allow を付帯情報の `user` と body で評価し、偽なら consumer を呼ばずに `'ignored'` を返す。
   * type が無いか版が新しすぎれば `UnsupportedOperationError` になる
   */
  consume: (operation: ConsumedOperation) => Promise<ConsumeResult>
  /**
   * consume と同じ検査 (type・版・body) をしてから、その type の allow を `user` と body で評価する。consumer は呼ばない。
   * allow を書かない type は真
   */
  allow: (
    operation: Pick<ConsumedOperation, 'type' | 'version' | 'body'>,
    user: string | null
  ) => Promise<boolean>
  query: T['query']
  operation: Operations<T['operationArgs']>
  core: T['core']
  table: T['table']
  /** 送り手が送ってよい type の名前 (`.sendable`) */
  sendable: readonly string[]
  /** 端末固有の設定の宣言 */
  deviceLocal: DeviceLocalDecls
  /** 端末の部分を作る関数 (本体が組み立てる) */
  device: PluginDefinition<T>['device']
}

/** 定義から、読み込んだプラグインの型を導く */
export type LoadedPluginOf<Def> =
  Def extends PluginDefinition<infer T> ? LoadedPlugin<T> : never

/** 依存先面。依存元のプラグインの operation と core が受け取る。consume を持たない */
export type DependencyFace<Def> = Pick<
  LoadedPluginOf<Def>,
  'operation' | 'core' | 'table'
>

/**
 * 公開面の core。読み込んだプラグインの core の関数を、1 回の呼び出しごとに operationLog の `exclusive` の中で行うもの。
 * 戻り値は、同期の関数も含めて Promise になる
 */
export type ExposedCore<Plugin extends LoadedPlugin<any>> = {
  [fn in keyof Plugin['core']]: (
    ...args: Parameters<Plugin['core'][fn]>
  ) => Promise<Awaited<ReturnType<Plugin['core'][fn]>>>
}

/** 画面の側の公開面の `device`。端末の部分の `actions` と `reads` を、境を越えて呼ぶもの */
export type ExposedDevice<Plugin extends LoadedPlugin<any>> =
  Plugin extends LoadedPlugin<infer T>
    ? {
        [fn in keyof (T['device'] & T['deviceReads'])]: (
          ...args: Parameters<(T['device'] & T['deviceReads'])[fn]>
        ) => Promise<Awaited<ReturnType<(T['device'] & T['deviceReads'])[fn]>>>
      }
    : never

/** 画面の側の追跡用の面の `device`。端末の部分の `reads` だけ */
export type ExposedDeviceReads<Plugin extends LoadedPlugin<any>> =
  Plugin extends LoadedPlugin<infer T>
    ? {
        [fn in keyof T['deviceReads']]: (
          ...args: Parameters<T['deviceReads'][fn]>
        ) => Promise<Awaited<ReturnType<T['deviceReads'][fn]>>>
      }
    : never

/**
 * 公開面 (`pluginRuntime.expose` の結果)。operator は operation を記録して consume する。
 * can は operator と同じ引数で、生成する operation がすべて現在のユーザに許可されるかを返す。consume と operation と table を持たない
 * (公開面は画面と本体の境を越え、テーブル定義は JSON の値でないため。画面の側は自分で import した定義の table を使う)。
 * core は operation の記録・適用・判定と同じ列で順に読む (`ExposedCore`)
 */
export type ExposedFace<Plugin extends LoadedPlugin<any>> = {
  operator: {
    [type in keyof Plugin['operation']]: (
      ...args: Parameters<Plugin['operation'][type]>
    ) => Promise<void>
  }
  can: {
    [type in keyof Plugin['operation']]: (
      ...args: Parameters<Plugin['operation'][type]>
    ) => Promise<boolean>
  }
  core: ExposedCore<Plugin>
}

/**
 * 読む関数の追跡用の面 (`pluginRuntime.watch` の読む関数が受け取るもの)。プラグインのキーごとに `core` だけを持つ。
 * core は公開面の core と同じく順に読み、呼んだプラグインを取り直しの依存にする。
 * `can` (ログイン中のユーザの変化は `changed` に出ない) と `operator` (読む関数の中で書くと、自分を実行し直し続ける) は持たない
 */
export type TrackedFace<
  Plugins extends { [key in string]: LoadedPlugin<any> },
> = {
  [key in keyof Plugins]: { core: ExposedCore<Plugins[key]> }
}

/**
 * 索引の提供者の `writer` が受け取る、元のプラグイン (書き口を使うプラグイン)。
 * 元のプラグインの名前は書き口の store が行に付けるので、提供者には渡さない
 */
export interface IndexSource {
  /**
   * 元のプラグインの `table` に宣言したテーブル定義から type (テーブル定義の名前) を導く。
   * `table` の値と同じオブジェクトでなければエラー
   */
  typeOf: (tableDef: AnyTableDef) => string
}

/** 索引の提供者の `writer` の引数 (書き口の文脈)。元のプラグインの consume ごとに作る */
export type IndexWriterContext<Tables extends AnyTableDef> = {
  store: IndexWriteStore<Tables>
  source: IndexSource
  /** 元のプラグインが consume している operation の付帯情報 */
  meta: OperationMeta
}

/** `defineIndex()...define()` が返す定義の型の情報 */
export type IndexTypes = {
  name: string
  table: TableDefs
  /** 書き口の関数 (`derived.<key>` の型) */
  writer: { [name in string]: (...args: any[]) => unknown }
  query: { [name in string]: (...args: any[]) => Promisable<Queries> }
}

/**
 * `defineIndex()...define()` が返す、索引の提供者の定義。素のデータで、読み込みは pluginManager が行う。
 * operation、schema、consume を持たず、プラグインの名前の一覧と同期に現れない
 */
export interface IndexDefinition<T extends IndexTypes> {
  readonly name: T['name']
  readonly table: T['table']
  /** 書き口の関数を作る。元のプラグインの consume ごとに、その consume の `meta` で呼ぶ */
  readonly writer: (
    context: IndexWriterContext<T['table'][keyof T['table']]>
  ) => T['writer']
  readonly query: (context: { store: ReadStore }) => T['query']
}

/** 読み込んだ索引の提供者 (client-core の内部の型)。書き口は元のプラグインごとに pluginManager が作る */
export interface LoadedIndex<T extends IndexTypes> {
  name: T['name']
  table: T['table']
  query: T['query']
}

/** 定義から、読み込んだ索引の提供者の型を導く */
export type LoadedIndexOf<Def> =
  Def extends IndexDefinition<infer T> ? LoadedIndex<T> : never
