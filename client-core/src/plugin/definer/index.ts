import { uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import {
  findMismatch,
  formatSchemaPath,
  schemaTypes,
  type Infer,
  type ObjectSchema,
  type Schema,
  type SchemaNode,
} from '@my/util/json/schema.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import type {
  AllowMeta,
  ConsumedOperation,
  ConsumeResult,
  DependencyFace,
  DeviceActionFns,
  DeviceFns,
  DeviceFnsWithoutContext,
  DeviceLocalDecls,
  DevicePart,
  DeviceReadContext,
  DeviceWriteContext,
  IndexDefinition,
  JsonValue,
  OperationMeta,
  PluginDefinition,
  PluginSchema,
  PluginTypes,
  RawOperationResult,
} from '../type.ts'
import type { AnyTableDef, ReadStore, TableDefs, WriteStore } from '../store.ts'

export {
  assertOwnReferences,
  createIndexTableDef,
  defineIndex,
  isIndexDefinition,
} from './define-index.ts'
import { assertOwnReferences, isIndexDefinition } from './define-index.ts'
import { blobRefsIndexDef } from '../builtin/blobRefs/index.ts'

/** `.schema` の関数が引数で受け取る型の作り手 */
type SchemaTypes = typeof schemaTypes

/** `.schema` に書く body のスキーマ。`object(...)` か、一番外側の `object` を省いたキーのレコード */
type BodySchemaDef =
  | ObjectSchema<any>
  | { readonly [key in string]: Schema<any> }

/** `.schema` に書く、operation の type ごとの版と body のスキーマ */
type SchemaDef = {
  readonly [type in string]: {
    readonly version: number
    readonly body: BodySchemaDef
  }
}

/** body のスキーマが表す body の型 */
type BodyOf<Body extends BodySchemaDef> =
  Body extends ObjectSchema<infer T>
    ? T
    : {
        -readonly [key in keyof Body]: Body[key] extends Schema<any>
          ? Infer<Body[key]>
          : never
      }

/** schema の type ごとの consumer。引数の型は schema から決まるので、注釈を書かずに型が付く */
type Consumers<S extends SchemaDef> = {
  [type in keyof S]: (
    meta: OperationMeta,
    body: BodyOf<S[type]['body']>
  ) => Promise<void>
}

/** schema の type ごとの許可の判定 (どの type も任意)。引数の型は schema から決まる */
type Allows<S extends SchemaDef> = {
  [type in keyof S]?: (
    meta: AllowMeta,
    body: BodyOf<S[type]['body']>
  ) => Promisable<boolean>
}

/** schema の type ごとの operation の関数 */
type RawOperations<S extends SchemaDef> = {
  [type in keyof S]: (
    ...args: any[]
  ) => RawOperationResult<BodyOf<S[type]['body']>>
}

/**
 * operation の関数が返す body に、schema に無いキーがあれば、そのキーを never にした関数の型 (無ければ unknown)。
 * 関数の戻り値の型は推論の結果なので、object literal の余分なキーの検査が効かないため、型で落とす
 */
type RejectExtraBodyKeys<Fn, Body> = Fn extends (
  ...args: infer Args
) => RawOperationResult<infer Actual>
  ? Exclude<keyof Actual, keyof Body> extends never
    ? unknown
    : (
        ...args: Args
      ) => RawOperationResult<
        Body & { [key in Exclude<keyof Actual, keyof Body>]: never }
      >
  : unknown

/** 型が JSON の値 (`JsonValue`) か。`any` は真 */
type IsJsonValue<T> = [T] extends [JsonValue] ? true : false

/** JSON の値でない型の手がかり (型エラーの文言に出る) */
type NotJsonHint =
  'Date・undefined・void・省略できる引数・interface の型は画面と本体の境を越えない。型は type の別名で書き、無いことは null で表す'

/** 引数が JSON の値でない関数の型エラーにする型。JSON の値なら unknown */
type CheckJsonArgs<Fn> = Fn extends (...args: infer Args) => unknown
  ? IsJsonValue<Args> extends true
    ? unknown
    : { 引数が_JSON_の値でない: NotJsonHint }
  : unknown

/** 戻り値 (Promise なら解決する値) が JSON の値でない関数の型エラーにする型。JSON の値なら unknown */
type CheckJsonReturn<Fn> = Fn extends (...args: any[]) => infer Return
  ? IsJsonValue<Awaited<Return>> extends true
    ? unknown
    : { 戻り値が_JSON_の値でない: NotJsonHint }
  : unknown

/**
 * core の関数ごとに、引数と戻り値が JSON の値なら関数のまま、そうでなければ型エラーの手がかりを交差した型。
 * `.core()` の型引数の制約に使う (callback の戻り値の型に交差すると、メソッドの書き方の core で型引数の推論が崩れるため)
 */
type CheckedCore<Core> = {
  [fn in keyof Core]: Core[fn] &
    CheckJsonArgs<Core[fn]> &
    CheckJsonReturn<Core[fn]>
}

/** プラグインの定義の途中の状態 */
interface DefType {
  name?: string
  dependencies?: PluginTypes['dependencies']
  indexes?: PluginTypes['indexes']
  table?: TableDefs
  /** リポジトリの読む関数 */
  read?: {}
  /** リポジトリの書く関数 */
  write?: {}
  schema?: SchemaDef
  consumer?: true
  /** operation の関数の、type ごとの引数の型 */
  operationArgs?: PluginTypes['operationArgs']
  core?: PluginTypes['core']
  query?: PluginTypes['query']
  /** 端末固有の設定の宣言 */
  deviceLocal?: DeviceLocalDecls
  /** 端末の部分の、画面から呼ぶ書く関数 (context を除いた形) */
  device?: PluginTypes['device']
  /** 端末の部分の、画面から呼ぶ読むだけの関数 (context を除いた形) */
  deviceReads?: PluginTypes['deviceReads']
}

type DependenciesOf<Def extends DefType> = Def extends {
  dependencies: infer D extends PluginTypes['dependencies']
}
  ? D
  : {}
type IndexesOf<Def extends DefType> = Def extends {
  indexes: infer I extends PluginTypes['indexes']
}
  ? I
  : {}
type TablesOf<Def extends DefType> = Def extends {
  table: infer T extends TableDefs
}
  ? T
  : {}
type ReadRepositoryOf<Def extends DefType> = Def extends { read: infer R }
  ? R
  : {}
type WriteRepositoryOf<Def extends DefType> = Def extends { write: infer W }
  ? W
  : {}

/** 依存先の依存先面 */
type DependencyFaces<Def extends DefType> = {
  [key in keyof DependenciesOf<Def>]: DependencyFace<DependenciesOf<Def>[key]>
}

/** 宣言した索引の提供者の書き口 (`writer` が返す関数) */
type DerivedWriters<Def extends DefType> = {
  [key in keyof IndexesOf<Def>]: IndexesOf<Def>[key] extends IndexDefinition<
    infer T
  >
    ? T['writer']
    : never
}

/** consumer が受け取るもの。自分のリポジトリの読む関数と書く関数、宣言した索引の提供者の書き口 */
type ConsumerContext<Def extends DefType> = {
  repo: ReadRepositoryOf<Def> & WriteRepositoryOf<Def>
  derived: DerivedWriters<Def>
}
/** operation と core が受け取るもの。自分のリポジトリの読む関数と、依存先の依存先面 */
type OperationContext<Def extends DefType> = {
  repo: ReadRepositoryOf<Def>
  plugins: DependencyFaces<Def>
}
/** allow が受け取るもの。自分のリポジトリの読む関数 */
type AllowContext<Def extends DefType> = {
  repo: ReadRepositoryOf<Def>
}
/** 端末の部分が受け取るものの `core`。画面向けの公開と同じく、どの関数も Promise を返す */
type DeviceCore<Def extends DefType> = Def extends {
  core: infer Core extends PluginTypes['core']
}
  ? {
      [fn in keyof Core]: (
        ...args: Parameters<Core[fn]>
      ) => Promise<Awaited<ReturnType<Core[fn]>>>
    }
  : {}
/** 端末固有の設定の宣言。無ければ空 */
type DeviceLocalOf<Def extends DefType> = Def extends {
  deviceLocal: infer D extends DeviceLocalDecls
}
  ? D
  : {}
/** 索引の提供者 `blobRefs` を宣言したか (端末の部分の `refs`・`drop`・`wants` の有無を決める) */
type HasBlobRefs<Def extends DefType> = [
  Extract<IndexesOf<Def>[keyof IndexesOf<Def>], typeof blobRefsIndexDef>,
] extends [never]
  ? false
  : true
/** 端末の部分の関数ごとに、画面から渡す引数と戻り値が JSON の値でなければ型エラーにする */
type CheckedDeviceFns<Fns extends DeviceActionFns> = {
  [fn in keyof Fns]: Fns[fn] &
    CheckJsonArgs<DeviceFnsWithoutContext<Fns>[fn]> &
    CheckJsonReturn<Fns[fn]>
}
/** `.deviceLocal` の関数が引数で受け取る型の作り手 */
type DeviceLocalDeclsOf<Decls> = Decls & {
  [key in keyof Decls]: { schema: Schema<any>; reason: string }
}

/** query が受け取るもの。自分のリポジトリの読む関数 */
type QueryContext<Def extends DefType> = {
  repo: ReadRepositoryOf<Def>
}

interface DefinerBase<Def extends DefType> {
  name: <const Name extends string>(name: Name) => Definer<Def & { name: Name }>
  /** 依存先のプラグインの定義。operation と core が、依存先面を `plugins` で受け取る */
  dependencies: <const Dependencies extends PluginTypes['dependencies']>(
    dependencies: Dependencies
  ) => Definer<Def & { dependencies: Dependencies }>
  /**
   * 使う索引の提供者の定義 (`defineIndex()` の定義)。consumer が書き口を `derived.<key>` で受け取る。
   * `.dependencies` とは別に書く (依存先面と書き口の出どころを分ける)
   */
  indexes: <const Indexes extends PluginTypes['indexes']>(
    indexes: Indexes
  ) => Definer<Def & { indexes: Indexes }>
  /** プラグインが持つテーブルの定義。読み込むときに pluginManager が作り、書く側の store はこれだけを受け付ける */
  table: <const Table extends TableDefs>(
    table: Table
  ) => Definer<Def & { table: Table }>
  /**
   * 自分のテーブルを読む関数 (`read`) と書く関数 (`write`) を作る。`table` の後に書く。
   * `write` は書く側の store と、`read` が返した関数を受け取る
   */
  repository: <Read extends {} = {}, Write extends {} = {}>(repository: {
    read?: (context: { store: ReadStore }) => Read
    write?: (context: {
      store: WriteStore<
        Extract<TablesOf<Def>[keyof TablesOf<Def>], AnyTableDef>
      >
      read: NoInfer<Read>
    }) => Write
  }) => Definer<Def & { read: Read; write: Write }>
  /**
   * operation の type ごとに、版と body のスキーマを宣言する。`consumer` と `operation` はこの後でしか書けない。
   * body は `object(...)` か、一番外側の `object` を省いたキーのレコードで書く
   */
  schema: <S extends SchemaDef>(
    schema: (types: SchemaTypes) => S
  ) => Definer<Def & { schema: S }>
  /**
   * 自身のテーブルを読むなど、operation を介さない処理。
   * 関数の引数と戻り値は JSON の値 (`JsonValue`) に限る (画面と本体の境を越えるため)
   */
  core: <Core extends PluginTypes['core'] & CheckedCore<Core>>(
    core: (context: OperationContext<Def>) => Core
  ) => Definer<Def & { core: Core }>
  /** 自身のレコードを検索する条件 (Queries) を返す関数 */
  query: <Query extends PluginTypes['query']>(
    query: (context: QueryContext<Def>) => Query
  ) => Definer<Def & { query: Query }>
  /**
   * この端末だけに持つ設定 (端末固有の設定) の鍵を宣言する (`.device` の前に書く)。鍵ごとに値のスキーマと、
   * 「この端末だけの設定」の画面に出す理由を書く。鍵は `[a-z][a-z0-9-]*` で 32 文字まで、16 個まで。理由は 1〜200 文字。
   * 値は JSON の値で、一番外側を null にできない (無いことは鍵が無いことで表す)
   */
  deviceLocal: <const Decls extends DeviceLocalDecls>(
    deviceLocal: (types: SchemaTypes) => DeviceLocalDeclsOf<Decls>
  ) => Definer<Def & { deviceLocal: Decls }>
  /**
   * 端末の部分 (`core` と `deviceLocal` の後に書く)。本体の側で動き、ワークスペース DB に書けず、operation も作らない。
   * 受け取るのは自分の core だけで、端末固有の設定などは、関数が呼ばれるたびに第 1 引数の context で受け取る
   * (context は呼び出しの間だけ使える)。`actions` は画面から呼ぶ書く関数、`reads` は画面が `watch` の中でも呼べる読むだけの関数。
   * `wants` (この端末に要る中身) は索引の提供者 `blobRefs` を宣言したプラグインだけが書ける。
   * `actions` と `reads` の画面から渡す引数と戻り値は JSON の値 (`JsonValue`) に限る (画面と本体の境を越えるため)
   */
  device: <
    Actions extends DeviceFns<
      DeviceWriteContext<DeviceLocalOf<Def>, HasBlobRefs<Def>>
    > &
      CheckedDeviceFns<Actions>,
    Reads extends DeviceFns<
      DeviceReadContext<DeviceLocalOf<Def>, HasBlobRefs<Def>>
    > &
      CheckedDeviceFns<Reads>,
  >(
    device: (context: {
      core: DeviceCore<Def>
    }) => DevicePart<Actions, Reads, DeviceLocalOf<Def>, HasBlobRefs<Def>>
  ) => Definer<
    Def & {
      device: DeviceFnsWithoutContext<Actions>
      deviceReads: DeviceFnsWithoutContext<Reads>
    }
  >
  define: () => [Def['name'], Def['consumer'], Def['operationArgs']] extends [
    infer N extends string,
    true,
    infer Args extends PluginTypes['operationArgs'],
  ]
    ? PluginDefinition<{
        name: N
        dependencies: DependenciesOf<Def>
        indexes: IndexesOf<Def>
        table: TablesOf<Def>
        operationArgs: Args
        core: Def['core'] extends {} ? Def['core'] : {}
        query: Def['query'] extends {} ? Def['query'] : {}
        device: Def['device'] extends {} ? Def['device'] : {}
        deviceReads: Def['deviceReads'] extends {} ? Def['deviceReads'] : {}
      }>
    : never
}

/** `.schema` の後で書けるもの */
interface SchemaDefiner<Def extends DefType, S extends SchemaDef> {
  /** schema の type ごとに、付帯情報と body を受け取ってテーブルを更新する関数 */
  consumer: <C extends Consumers<S>>(
    consumer: (context: ConsumerContext<Def>) => C & {
      // schema に無い type を落とす (関数の戻り値では余分なキーの検査が効かないため)
      [type in Exclude<keyof NoInfer<C>, keyof S>]: never
    }
  ) => Definer<Def & { consumer: true }>
  /**
   * schema の type ごとに、operation を出してよいかを判定する関数。第 1 引数は付帯情報の `user` だけ、第 2 引数は body。
   * どの type も書かなくてよく、書かない type は許可する。参照先が未着なら `WaitingError` を投げる
   */
  allow: <A extends Allows<S>>(
    allow: (context: AllowContext<Def>) => A & {
      // schema に無い type を落とす (関数の戻り値では余分なキーの検査が効かないため)
      [type in Exclude<keyof NoInfer<A>, keyof S>]: never
    }
  ) => Definer<Def>
  /**
   * 送り手 (sender-runtime) が送ってよい自分の type を宣言する (`{ <type>: true }`)。自分の type でない名前は型エラー。
   * 宣言する type は、新しい record を作るだけで既存の record を書き換えず、operation の関数を通らないスキーマに合うだけの body でも
   * consume と allow が壊れず、body に中身 (blob) の番号を持たないものに限る。中身の番号を持つ type の宣言は、定義の時点で例外になる。
   * ほかの 2 つは検査では守れず、プラグインの点検で守る。DB の形式の記録には入らない
   */
  sendable: <const Sendable extends { [type in keyof S]?: true }>(
    sendable: Sendable & {
      // schema に無い type を落とす
      [type in Exclude<keyof Sendable, keyof S>]: never
    }
  ) => Definer<Def>
  /**
   * schema の type ごとに、引数から body (と、他のプラグインの operation) を生成する関数。
   * 引数の型は type ごとに推論し、operator の引数になる。引数は JSON の値 (`JsonValue`) に限る (画面と本体の境を越えるため)
   */
  operation: <Ops extends RawOperations<S>>(
    operation: (context: OperationContext<Def>) => Ops & {
      [type in keyof NoInfer<Ops>]: type extends keyof S
        ? RejectExtraBodyKeys<NoInfer<Ops>[type], BodyOf<S[type]['body']>> &
            CheckJsonArgs<NoInfer<Ops>[type]>
        : // schema に無い type を落とす (型引数の推論では余分なキーの検査が効かないため)
          never
    }
  ) => Definer<
    Def & {
      operationArgs: {
        [type in keyof Ops]: Ops[type] extends (...args: infer Args) => unknown
          ? Args
          : never
      }
    }
  >
}

type Definer<Def extends DefType> = DefinerBase<Def> &
  (Def extends { schema: infer S extends SchemaDef }
    ? SchemaDefiner<Def, S>
    : {})

/** 実行時に持つ、定義の途中の状態 */
type RuntimeDef = {
  name?: string
  dependencies?: PluginTypes['dependencies']
  indexes?: PluginTypes['indexes']
  table?: TableDefs
  repository?: {
    read?: PluginDefinition<any>['repository']['read']
    write?: PluginDefinition<any>['repository']['write']
  }
  schema?: { [type in string]: { version?: unknown; body?: unknown } }
  consumer?: PluginDefinition<any>['consumer']
  allow?: PluginDefinition<any>['allow']
  operation?: PluginDefinition<any>['operation']
  core?: PluginDefinition<any>['core']
  query?: PluginDefinition<any>['query']
  deviceLocal?: unknown
  device?: PluginDefinition<any>['device']
  sendable?: { [type in string]?: unknown }
}

function isSchemaNode(value: unknown): value is SchemaNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { kind?: unknown }).kind === 'string'
  )
}

/**
 * 読み込んでいるスキーマより新しい operation (プラグインに無い type か、スキーマより大きい版) の consume のエラー。
 * 送った端末のプラグインが新しいことを表す (形式の検査が type の削除を許さないので、知らない type も新しい側のもの)
 */
export class UnsupportedOperationError extends Error {
  override name = 'UnsupportedOperationError'
  readonly plugin: string
  readonly type: string
  readonly version: number

  constructor({
    plugin,
    type,
    version,
    reason,
  }: {
    plugin: string
    type: string
    version: number
    reason: string
  }) {
    super(
      `unsupported operation ${plugin}.${type} version ${version}: ${reason}`
    )
    this.plugin = plugin
    this.type = type
    this.version = version
  }
}

/**
 * consumer か allow が、判定や更新に要る record がまだ届いていないことを示すエラー。`throw new WaitingError(reason)` と書く。
 * 受信した operation の consume でこれ (または派生) が投げられると、その operation は waiting になり、
 * 新しい operation を適用できたときに再試行される。外部キーの違反などの他の例外は waiting にならない (broken)
 */
export class WaitingError extends Error {
  override name = 'WaitingError'
  /** 待っている理由 */
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}

/**
 * consumer が、ログの順で前の operation が後から届いたので、そのプラグインを作り直さなければ状態が届く順によってしまうことを示すエラー。
 * `throw new RebuildRequiredError(reason)` と書く (allow が読む、一度書いたら変わらない事実を、ログの順で前の operation が書き換えるとき)。
 * 受信した operation の consume でこれが投げられると、plugin-runtime は、その consume をロールバックしてプラグインをログから作り直す。
 * 作り直しの中で投げられたもの、allow が投げたもの、手元の operator の consume で投げられたものは、ふつうの例外として扱う
 */
export class RebuildRequiredError extends Error {
  override name = 'RebuildRequiredError'
  /** 作り直す理由 */
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}

/** スキーマの中の、種類が `kinds` のどれかの最初の位置。無ければ undefined */
function findKind(
  node: SchemaNode,
  kinds: readonly SchemaNode['kind'][],
  path: (string | number)[] = []
): { kind: SchemaNode['kind']; path: (string | number)[] } | undefined {
  if (kinds.includes(node.kind)) {
    return { kind: node.kind, path }
  }
  switch (node.kind) {
    case 'nullable':
    case 'array':
      return findKind(node.of, kinds, path)
    case 'object':
      for (const [key, entry] of Object.entries(node.entries)) {
        const found = findKind(entry, kinds, [...path, key])
        if (found) {
          return found
        }
      }
      return undefined
    default:
      return undefined
  }
}

/** schema の版と body を確かめ、レコードで書いた body を `object` で包む */
function normalizeSchema(
  pluginName: string,
  schema: NonNullable<RuntimeDef['schema']>
): PluginSchema {
  return Object.fromEntries(
    Object.entries(schema).map(([type, entry]) => {
      const version = entry?.version
      if (
        typeof version !== 'number' ||
        !Number.isSafeInteger(version) ||
        version < 1
      ) {
        throw new Error(
          `version of ${pluginName}.${type} must be a positive integer: ${String(version)}`
        )
      }
      const body = entry?.body
      if (typeof body !== 'object' || body === null) {
        throw new Error(`body of ${pluginName}.${type} is not defined`)
      }
      const bodySchema = isSchemaNode(body)
        ? body
        : schemaTypes.object(body as { [key in string]: Schema<any> })
      if (bodySchema.kind !== 'object') {
        throw new Error(`body of ${pluginName}.${type} must be an object`)
      }
      // どちらも通信の形式専用 (jsonObject は body の形を決めない型なので、形式の固定と m1 が効かなくなる。bytes は JSON の値でない)
      const coreOnly = findKind(bodySchema, ['jsonObject', 'bytes'])
      if (coreOnly) {
        throw new Error(
          `body of ${pluginName}.${type} cannot use ${coreOnly.kind} (at ${formatSchemaPath(coreOnly.path)})`
        )
      }
      return [type, { version, body: bodySchema as ObjectSchema }]
    })
  )
}

/**
 * 中身 (blob) を使うプラグインが、使う record を登録する索引の提供者 `blobRefs` を宣言していることを確かめる
 * (登録されない中身は、取り寄せられず、使われていないものとして消える)
 */
function assertBlobRefs(
  pluginName: string,
  schema: PluginSchema,
  indexes: PluginTypes['indexes']
) {
  if (Object.values(indexes).includes(blobRefsIndexDef)) {
    return
  }
  for (const [type, { body }] of Object.entries(schema)) {
    const lazy = findKind(body, ['lazy'])
    if (lazy) {
      throw new Error(
        `body of ${pluginName}.${type} uses lazy (at ${formatSchemaPath(lazy.path)}), but ${pluginName} plugin does not declare the index ${blobRefsIndexDef.name}`
      )
    }
  }
}

/** 端末固有の設定の鍵の名前 */
const deviceLocalKeyPattern = /^[a-z][a-z0-9-]*$/
/** 端末固有の設定の鍵の名前の長さの上限 */
const deviceLocalKeyMaxLength = 32
/** 1 つのプラグインの端末固有の設定の鍵の数の上限 */
export const deviceLocalMaxKeys = 16
/** 端末固有の設定の理由の長さの上限 (文字) */
const deviceLocalReasonMaxLength = 200

/** 端末固有の設定の宣言を確かめる (鍵の名前と数、理由、スキーマ) */
function normalizeDeviceLocal(
  pluginName: string,
  deviceLocal: unknown
): DeviceLocalDecls {
  if (typeof deviceLocal !== 'object' || deviceLocal === null) {
    throw new Error(`deviceLocal of ${pluginName} plugin must be an object`)
  }
  const entries = Object.entries(deviceLocal)
  if (deviceLocalMaxKeys < entries.length) {
    throw new Error(
      `deviceLocal of ${pluginName} plugin declares ${entries.length} keys (at most ${deviceLocalMaxKeys})`
    )
  }
  return Object.fromEntries(
    entries.map(([key, decl]: [string, unknown]) => {
      const label = `deviceLocal ${key} of ${pluginName} plugin`
      if (
        !deviceLocalKeyPattern.test(key) ||
        deviceLocalKeyMaxLength < key.length
      ) {
        throw new Error(
          `${label}: the key must match ${String(deviceLocalKeyPattern)} and be at most ${deviceLocalKeyMaxLength} characters`
        )
      }
      if (typeof decl !== 'object' || decl === null) {
        throw new Error(`${label} must be { schema, reason }`)
      }
      const { schema, reason } = decl as { schema?: unknown; reason?: unknown }
      const reasonLength = typeof reason === 'string' ? [...reason].length : 0
      if (
        typeof reason !== 'string' ||
        reason.trim() === '' ||
        deviceLocalReasonMaxLength < reasonLength
      ) {
        throw new Error(
          `${label}: the reason must be a non-blank string of at most ${deviceLocalReasonMaxLength} characters`
        )
      }
      if (!isSchemaNode(schema)) {
        throw new Error(`${label}: the schema is not a schema`)
      }
      if (schema.kind === 'nullable') {
        throw new Error(
          `${label}: the schema cannot be nullable at the top (an absent value is an absent key)`
        )
      }
      const unusable = findKind(schema, ['jsonObject', 'bytes', 'lazy'])
      if (unusable) {
        throw new Error(
          `${label}: the schema cannot use ${unusable.kind} (at ${formatSchemaPath(unusable.path)})`
        )
      }
      return [key, { schema: schema as Schema<any>, reason }]
    })
  )
}

/**
 * 送り手が送ってよい type の宣言を確かめ、type の名前の一覧 (名前の順) にする。
 * schema に無い type・true でない値・body に中身 (blob) の番号 (`lazy`) を持つ type は例外にする (送り手は中身を運べない)
 */
function assertSendable(
  pluginName: string,
  schema: PluginSchema,
  sendable: { [type in string]?: unknown }
): readonly string[] {
  assertSubsetTypes(pluginName, 'sendable', schema, sendable)
  const types = Object.keys(sendable).sort()
  for (const type of types) {
    if (sendable[type] !== true) {
      throw new Error(
        `sendable of ${pluginName}.${type} must be true: ${String(sendable[type])}`
      )
    }
    const entry = schema[type]
    const lazy = entry && findKind(entry.body, ['lazy'])
    if (lazy) {
      throw new Error(
        `${pluginName}.${type} cannot be sendable because its body has a blob (at ${formatSchemaPath(lazy.path)})`
      )
    }
  }
  return types
}

/** allow の type が schema の type の一部であることを確かめる */
function assertSubsetTypes(
  pluginName: string,
  label: string,
  schema: PluginSchema,
  defined: { [type in string]: unknown }
) {
  const extra = Object.keys(defined).filter(
    (type) => !Object.hasOwn(schema, type)
  )
  if (0 < extra.length) {
    throw new Error(
      `${label} of ${pluginName} plugin must be a subset of the types of the schema (extra: [${extra.join(', ')}])`
    )
  }
}

/** consumer と operation の type が schema の type と過不足なく一致することを確かめる */
function assertSameTypes(
  pluginName: string,
  label: string,
  schema: PluginSchema,
  defined: { [type in string]: unknown }
) {
  const schemaTypeNames = Object.keys(schema)
  const missing = schemaTypeNames.filter(
    (type) => !Object.hasOwn(defined, type)
  )
  const extra = Object.keys(defined).filter(
    (type) => !Object.hasOwn(schema, type)
  )
  if (0 < missing.length || 0 < extra.length) {
    throw new Error(
      `${label} of ${pluginName} plugin must match the types of the schema` +
        ` (missing: [${missing.join(', ')}], extra: [${extra.join(', ')}])`
    )
  }
}

/**
 * `define()` で各部分の関数を呼んで type の過不足を確かめるときに、`repo` と `plugins` の代わりに渡すもの。
 * プロパティはどこまでもたどれ (外側での分割代入を許す)、呼ぶとエラーになる
 */
function createPlaceholder(path: string): unknown {
  return new Proxy(() => {}, {
    get: (_target, key) =>
      typeof key === 'symbol' ? undefined : createPlaceholder(`${path}.${key}`),
    apply: () => {
      throw new Error(`${path} cannot be called while defining the plugin`)
    },
  })
}

/** `define()` が作った定義 (同じ module の `definePlugin` が作ったもの)。写しがまとめてビルドした別の実体の定義を見分ける */
const pluginDefinitions = new WeakSet<object>()

/** 値が、この module の `definePlugin()...define()` が返した定義か (ユーザーのプラグインの写しの照らし合わせが使う) */
export function isPluginDefinition(
  value: unknown
): value is PluginDefinition<any> {
  return (
    typeof value === 'object' && value !== null && pluginDefinitions.has(value)
  )
}

/** プラグインの定義の builder。`define()` で検査を済ませた素のデータ (`PluginDefinition`) を返す */
export function definePlugin(): Definer<{}> {
  function _definePlugin(def: RuntimeDef): unknown {
    return {
      name: (name: string) => _definePlugin({ ...def, name }),
      dependencies: (dependencies: RuntimeDef['dependencies']) =>
        _definePlugin({ ...def, dependencies }),
      indexes: (indexes: RuntimeDef['indexes']) =>
        _definePlugin({ ...def, indexes }),
      table: (table: RuntimeDef['table']) => _definePlugin({ ...def, table }),
      repository: (repository: RuntimeDef['repository']) =>
        _definePlugin({ ...def, repository }),
      schema: (schema: (types: SchemaTypes) => RuntimeDef['schema']) =>
        _definePlugin({ ...def, schema: schema(schemaTypes) }),
      consumer: (consumer: RuntimeDef['consumer']) =>
        _definePlugin({ ...def, consumer }),
      allow: (allow: RuntimeDef['allow']) => _definePlugin({ ...def, allow }),
      operation: (operation: RuntimeDef['operation']) =>
        _definePlugin({ ...def, operation }),
      core: (core: RuntimeDef['core']) => _definePlugin({ ...def, core }),
      query: (query: RuntimeDef['query']) => _definePlugin({ ...def, query }),
      deviceLocal: (deviceLocal: (types: SchemaTypes) => unknown) =>
        _definePlugin({ ...def, deviceLocal: deviceLocal(schemaTypes) }),
      device: (device: RuntimeDef['device']) =>
        _definePlugin({ ...def, device }),
      sendable: (sendable: RuntimeDef['sendable']) =>
        _definePlugin({ ...def, sendable }),
      define(): PluginDefinition<any> {
        const { name, consumer, operation } = def
        if (typeof name !== 'string') {
          throw new Error('name of the plugin is not defined')
        }
        if (def.schema == null) {
          throw new Error(`schema of ${name} plugin is not defined`)
        }
        if (consumer == null) {
          throw new Error(`consumer of ${name} plugin is not defined`)
        }
        if (operation == null) {
          throw new Error(`operation of ${name} plugin is not defined`)
        }
        const dependencies = def.dependencies ?? {}
        for (const [key, dependency] of Object.entries(dependencies)) {
          if (isIndexDefinition(dependency)) {
            throw new Error(
              `dependency ${key} of ${name} plugin is an index (declare it with .indexes)`
            )
          }
        }
        const indexes = def.indexes ?? {}
        for (const [key, index] of Object.entries(indexes)) {
          if (!isIndexDefinition(index)) {
            throw new Error(
              `index ${key} of ${name} plugin is not an index definition (defineIndex)`
            )
          }
        }
        assertOwnReferences(`${name} plugin`, def.table ?? {})
        const schema = normalizeSchema(name, def.schema)
        assertBlobRefs(name, schema, indexes)
        const deviceLocal = normalizeDeviceLocal(name, def.deviceLocal ?? {})
        const repo = createPlaceholder(`${name}.repo`)
        const plugins = createPlaceholder(`${name}.plugins`)
        const derived = createPlaceholder(`${name}.derived`)
        assertSameTypes(name, 'consumer', schema, consumer({ repo, derived }))
        assertSameTypes(name, 'operation', schema, operation({ repo, plugins }))
        const allow = def.allow ?? (() => ({}))
        assertSubsetTypes(name, 'allow', schema, allow({ repo }))
        const sendable = assertSendable(name, schema, def.sendable ?? {})
        const definition: PluginDefinition<any> = {
          name,
          dependencies,
          indexes,
          table: def.table ?? {},
          schema,
          repository: {
            read: def.repository?.read ?? (() => ({})),
            write: def.repository?.write ?? (() => ({})),
          },
          consumer,
          allow,
          operation,
          core: def.core ?? (() => ({})),
          query: def.query ?? (() => ({})),
          deviceLocal,
          device: def.device ?? null,
          sendable,
        }
        pluginDefinitions.add(definition)
        return definition
      },
    }
  }
  return _definePlugin({}) as Definer<{}>
}

/**
 * 読み込んだプラグインの consume と allow を作る。
 * consume は、版と body を検査し、allow を評価してから consumer を呼ぶ。allow が偽なら consumer を呼ばずに `'ignored'` を返す。
 * consumer を呼ぶ直前に `beginConsume(meta)` を呼び (書く側の store の印を立て、
 * その consume の `meta` で書き口を作る)、返った関数を consumer の後で呼ぶ (印を外し、書き口を外す)。
 * allow の関数を呼ぶ直前に `beginAllow()` を呼び、返った関数を allow の後で呼ぶ (consume の中の allow と、`allow` の両方)
 */
export function createConsume(
  name: string,
  schema: PluginSchema,
  consumers: ReturnType<PluginDefinition<any>['consumer']>,
  allows: ReturnType<PluginDefinition<any>['allow']>,
  beginConsume: (meta: OperationMeta) => () => void,
  beginAllow: () => () => void
) {
  assertSameTypes(name, 'consumer', schema, consumers)
  assertSubsetTypes(name, 'allow', schema, allows)

  /** type・版・body を検査し、consumer を返す */
  function check({
    type,
    version,
    body,
  }: Pick<ConsumedOperation, 'type' | 'version' | 'body'>) {
    const consumerFn = Object.hasOwn(consumers, type)
      ? consumers[type]
      : undefined
    const entry = Object.hasOwn(schema, type) ? schema[type] : undefined
    if (!consumerFn || !entry) {
      throw new UnsupportedOperationError({
        plugin: name,
        type,
        version,
        reason: `there is no type named '${type}' in ${name} plugin`,
      })
    }
    if (entry.version < version) {
      throw new UnsupportedOperationError({
        plugin: name,
        type,
        version,
        reason: `the loaded schema is version ${entry.version}`,
      })
    }
    // 古い版を最新の形にする仕組み (upcaster) は、最初に版を上げるときに作る
    if (version !== entry.version) {
      throw new Error(
        `no upcaster for ${name}.${type} version ${String(version)}`
      )
    }
    // body を schema で検査してから allow と consumer に渡す (m1)
    const mismatch = findMismatch(entry.body, body)
    if (mismatch) {
      throw new Error(
        `invalid body of ${name}.${type} at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
      )
    }
    return consumerFn
  }

  /** その type の allow を評価する。書かない type は真。真 (`true`) を返したときだけ許可する */
  async function isAllowed(
    type: string,
    user: string | null,
    body: ConsumedOperation['body']
  ) {
    const allowFn = Object.hasOwn(allows, type) ? allows[type] : undefined
    if (allowFn === undefined) {
      return true
    }
    const endAllow = beginAllow()
    try {
      // 第 1 引数は user だけを渡す (id や actor で判定させない)
      return (await allowFn({ user }, body)) === true
    } catch (error) {
      // allow は作り直しを求めない (allow が読んでよい事実は、consumer が作り直しを求めて守る)。規則の違反として、ふつうの例外にする
      if (error instanceof RebuildRequiredError) {
        throw new Error(
          `allow of ${name}.${type} threw RebuildRequiredError: ${error.reason}`,
          { cause: error }
        )
      }
      throw error
    } finally {
      endAllow()
    }
  }

  return {
    async consume(operation: ConsumedOperation): Promise<ConsumeResult> {
      const consumerFn = check(operation)
      if (!(await isAllowed(operation.type, operation.user, operation.body))) {
        return 'ignored'
      }
      // 付帯情報のうち、consumer に渡すものだけを渡す (version などは渡さない)。
      // id が UUIDv7 であることは、手元では生成で、受信では外枠の検査で保証されている
      const { id, lamport, actor, user } = operation
      const meta = { id, lamport, actor, user, time: uuidv7Timestamp(id) }
      const endConsume = beginConsume(meta)
      try {
        await consumerFn(meta, operation.body)
      } finally {
        endConsume()
      }
      return 'applied'
    },
    async allow(
      operation: Pick<ConsumedOperation, 'type' | 'version' | 'body'>,
      user: string | null
    ): Promise<boolean> {
      check(operation)
      return await isAllowed(operation.type, user, operation.body)
    },
  }
}
