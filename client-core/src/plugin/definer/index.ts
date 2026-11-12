import { defineInjectable } from '@my/util/di/injectable.ts'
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
import type {
  Column,
  Operation,
  OperationBody,
  OperationMeta,
  Plugin,
  PluginSchema,
  Queries,
  Table,
} from '../type.ts'
import { pluginManagerI } from '../../plugin-manager.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { Promisable } from '@my/util/type/utility.ts'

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

/** operation の関数が返すもの。先頭がその type の body で、他のプラグインの operation が続く */
type RawOperationResult<Body> = Promisable<[Body, ...Operation[]]>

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

/** プラグインの定義の途中の状態 */
interface DefType {
  name?: string
  schema?: SchemaDef
  consumer?: {}
  /** operation の関数の、type ごとの引数の型 */
  operationArgs?: { [type in string]: any[] }
  core?: {
    [name in string]: (...args: any[]) => unknown
  }
  table?: {
    [name in string]: Table<{ [name in string]: Column }>
  }
  query?: {
    [name in string]: (...args: any[]) => Promise<Queries> | Queries
  }
}

interface DefinerBase<Def extends DefType> {
  name: <Name extends string>(name: Name) => Definer<Def & { name: Name }>
  core: <Core extends NonNullable<DefType['core']>>(
    core: Core
  ) => Definer<Def & { core: Core }>
  table: <Table extends NonNullable<DefType['table']>>(
    table: Table
  ) => Definer<Def & { table: Table }>
  query: <Query extends NonNullable<DefType['query']>>(
    query: Query
  ) => Definer<Def & { query: Query }>
  /**
   * operation の type ごとに、版と body のスキーマを宣言する。`consumer` と `operation` はこの後でしか書けない。
   * body は `object(...)` か、一番外側の `object` を省いたキーのレコードで書く
   */
  schema: <S extends SchemaDef>(
    schema: (types: SchemaTypes) => S
  ) => Definer<Def & { schema: S }>
  define: () => [Def['name'], Def['consumer'], Def['operationArgs']] extends [
    infer N extends string,
    {},
    infer Args extends { [type in string]: any[] },
  ]
    ? Plugin<
        N,
        {
          [type in keyof Args]: (...args: Args[type]) => Promise<Operation[]>
        },
        Def['core'] extends {} ? Def['core'] : {},
        Def['table'] extends {} ? Def['table'] : {},
        Def['query'] extends {} ? Def['query'] : {}
      >
    : never
}

/** `.schema` の後で書けるもの */
interface SchemaDefiner<Def extends DefType, S extends SchemaDef> {
  /** schema の type ごとに、付帯情報と body を受け取ってテーブルを更新する関数 */
  consumer: (consumer: Consumers<S>) => Definer<Def & { consumer: {} }>
  /**
   * schema の type ごとに、引数から body (と、他のプラグインの operation) を生成する関数。
   * 引数の型は type ごとに推論し、operator の引数になる
   */
  operation: <Ops extends RawOperations<S>>(
    rawOperation: Ops & {
      [type in keyof NoInfer<Ops>]: type extends keyof S
        ? RejectExtraBodyKeys<NoInfer<Ops>[type], BodyOf<S[type]['body']>>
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
  schema?: { [type in string]: { version?: unknown; body?: unknown } }
  consumer?: {
    [type in string]: (meta: OperationMeta, body: any) => Promise<void>
  }
  rawOperation?: {
    [type in string]: (
      ...args: any[]
    ) => Promisable<[OperationBody, ...Operation[]]>
  }
  core?: NonNullable<DefType['core']>
  table?: NonNullable<DefType['table']>
  query?: NonNullable<DefType['query']>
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

/** スキーマの中の `jsonObject` の位置。無ければ undefined */
function findJsonObject(
  node: SchemaNode,
  path: (string | number)[]
): (string | number)[] | undefined {
  switch (node.kind) {
    case 'jsonObject':
      return path
    case 'nullable':
    case 'array':
      return findJsonObject(node.of, path)
    case 'object':
      for (const [key, entry] of Object.entries(node.entries)) {
        const found = findJsonObject(entry, [...path, key])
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
      // jsonObject はコアの形式専用 (body の形を決めない型なので、形式の固定と m1 が効かなくなる)
      const jsonObjectPath = findJsonObject(bodySchema, [])
      if (jsonObjectPath) {
        throw new Error(
          `body of ${pluginName}.${type} cannot use jsonObject (at ${formatSchemaPath(jsonObjectPath)})`
        )
      }
      return [type, { version, body: bodySchema as ObjectSchema }]
    })
  )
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

/** プラグインの定義の builder。通常は `definePlugin` の `definer` が引数で受け取る */
export function createDefiner(): Definer<{}> {
  function _createDefiner(def: RuntimeDef): unknown {
    return {
      name: (name: string) => _createDefiner({ ...def, name }),
      core: (core: RuntimeDef['core']) => _createDefiner({ ...def, core }),
      table: (table: RuntimeDef['table']) => _createDefiner({ ...def, table }),
      query: (query: RuntimeDef['query']) => _createDefiner({ ...def, query }),
      schema: (schema: (types: SchemaTypes) => RuntimeDef['schema']) =>
        _createDefiner({ ...def, schema: schema(schemaTypes) }),
      consumer: (consumer: RuntimeDef['consumer']) =>
        _createDefiner({ ...def, consumer }),
      operation: (rawOperation: RuntimeDef['rawOperation']) =>
        _createDefiner({ ...def, rawOperation }),
      define() {
        const { name, consumer, rawOperation } = def
        if (typeof name !== 'string') {
          throw new Error('name of the plugin is not defined')
        }
        if (def.schema == null) {
          throw new Error(`schema of ${name} plugin is not defined`)
        }
        if (consumer == null) {
          throw new Error(`consumer of ${name} plugin is not defined`)
        }
        if (rawOperation == null) {
          throw new Error(`operation of ${name} plugin is not defined`)
        }
        const schema = normalizeSchema(name, def.schema)
        assertSameTypes(name, 'consumer', schema, consumer)
        assertSameTypes(name, 'operation', schema, rawOperation)

        const plugin: Plugin<string, {}, {}, {}, {}> = {
          name,
          schema,
          core: def.core ?? {},
          query: def.query ?? {},
          table: def.table ?? {},
          operator: Object.fromEntries(
            Object.entries(rawOperation).map(([type, operationFn]) => [
              type,
              async (...args: any[]): Promise<Operation[]> => {
                const [body, ...otherOperations] = await operationFn(...args)
                return [{ plugin: name, type, body }, ...otherOperations]
              },
            ])
          ),
          async consume(operation) {
            const { type, version } = operation
            const consumerFn = Object.hasOwn(consumer, type)
              ? consumer[type]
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
            // body を schema で検査してから consumer に渡す (m1)
            const mismatch = findMismatch(entry.body, operation.body)
            if (mismatch) {
              throw new Error(
                `invalid body of ${name}.${type} at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
              )
            }
            // 付帯情報のうち、consumer に渡すものだけを渡す (version などは渡さない)。
            // id が UUIDv7 であることは、手元では生成で、受信では外枠の検査で保証されている
            const { id, lamport, actor, user } = operation
            await consumerFn(
              { id, lamport, actor, user, time: uuidv7Timestamp(id) },
              operation.body
            )
          },
        }
        return plugin
      },
    }
  }
  return _createDefiner({}) as Definer<{}>
}

export type PluginDef = {
  interface: ReturnType<
    typeof defineInjectable<Plugin<any, any, any, any, any>, unknown, {}>
  >
  repositoryDependencies: undefined | { [key in string]: RepositoryDef }
}

export type RepositoryDef = {
  // Internal は実装ごとに異なる (register の createInternal は反変) ため any で受ける
  interface: ReturnType<typeof defineInjectable<unknown, any, {}>>
  initters: {
    sql: ReturnType<RepositoryDef['interface']['register']>
  }
}

// TODO: defineInjectable や pluginManagerI は、別でバンドルするとインスタンスが異なって動かなくなるかも
export function definePlugin<
  const Name extends string,
  const OperatorDef extends {
    [name in string]: (...args: any[]) => Promisable<Operation[]>
  },
  const CoreDef extends {
    [name in string]: (...args: any[]) => unknown
  },
  const TableDef extends {
    [name in string]: Table<{}>
  },
  const QueryDef extends {
    [name in string]: (...args: any[]) => Promisable<Queries>
  },
  const PluginDependencies extends {
    [name in string]: PluginDef
  },
  const RepositoryDependencies extends {
    [name in string]: RepositoryDef
  },
>({
  dependencies,
  definer,
}: {
  dependencies?: {
    plugins?: PluginDependencies
    repositories?: RepositoryDependencies
  }
  definer: (
    definer: typeof createDefiner,
    dependencies: {
      plugins: {
        [key in keyof PluginDependencies]: ExtractAnnotatedPropTypes<
          PluginDependencies[key]['interface']
        >['instance']
      }
      repositories: {
        [key in keyof RepositoryDependencies]: ExtractAnnotatedPropTypes<
          RepositoryDependencies[key]['interface']
        >['instance']
      }
    }
  ) => Promisable<Plugin<Name, OperatorDef, CoreDef, TableDef, QueryDef>>
}) {
  const pluginI = defineInjectable({
    dependencies: { pluginManager: pluginManagerI },
    async adapt({ pluginManager }) {
      const [plugins, repositories] = await Promise.all([
        pluginManager.getPlugins(
          dependencies?.plugins ?? ({} as PluginDependencies)
        ),
        pluginManager.getRepositories(
          dependencies?.repositories ?? ({} as RepositoryDependencies)
        ),
      ])
      return await definer(createDefiner, {
        plugins,
        repositories,
      })
    },
  })
  return {
    interface: pluginI,
    repositoryDependencies: dependencies?.repositories,
  } satisfies PluginDef
}
