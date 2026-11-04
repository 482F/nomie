import { defineInjectable } from '@my/util/di/injectable.ts'
import type { Column, Operation, Plugin, Queries, Table } from '../type.ts'
import { pluginManagerI } from '../../plugin-manager.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { Promisable } from '@my/util/type/utility.ts'

interface DefType<Def extends DefType<Def>> {
  name?: string
  consumer?: {
    [key in string]: (...args: any[]) => Promise<void>
  }
  rawOperation?: {
    [key in keyof NonNullable<Def['consumer']>]: (
      ...args: any[]
    ) => Promisable<
      [Parameters<NonNullable<Def['consumer']>[key]>, ...Operation[]]
    >
  }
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
interface AppliedDefType extends DefType<AppliedDefType> {}

interface Definer<Def extends DefType<Def>> {
  name: <Name extends NonNullable<Def['name']>>(
    name: Name
  ) => Definer<Def & { name: Name }>
  core: <Core extends NonNullable<Def['core']>>(
    core: Core
  ) => Definer<Def & { core: Core }>
  table: <Table extends NonNullable<Def['table']>>(
    table: Table
  ) => Definer<Def & { table: Table }>
  query: <Query extends NonNullable<Def['query']>>(
    query: Query
  ) => Definer<Def & { query: Query }>
  consumer: <Consumer extends NonNullable<Def['consumer']>>(
    consumer: Consumer
  ) => Definer<
    Def & {
      consumer: Consumer
      rawOperation:
        | undefined
        | {
            [key in keyof Consumer]: (
              ...args: any[]
            ) => Promisable<[Parameters<Consumer[key]>, ...Operation[]]>
          }
    }
  >
  operation: <RawOperation extends Def['rawOperation']>(
    rawOperation: RawOperation
  ) => Definer<Def & { rawOperation: RawOperation }>
  define: () => [Def['name'], Def['rawOperation']] extends [
    infer N extends string,
    infer O extends { [key in string]: (...args: any[]) => any },
  ]
    ? Plugin<
        N,
        {
          [key in keyof O]: (
            ...args: Parameters<O[key]>
          ) => Promise<Operation[]>
        },
        Def['core'] extends {} ? Def['core'] : {},
        Def['table'] extends {} ? Def['table'] : {},
        Def['query'] extends {} ? Def['query'] : {}
      >
    : never
}

function createDefiner() {
  function _createDefiner<Def extends DefType<Def>>(def: Def): Definer<Def> {
    return {
      name: (name) => _createDefiner({ ...def, name }),
      core: (core) => _createDefiner({ ...def, core }),
      table: (table) => _createDefiner({ ...def, table }),
      query: (query) => _createDefiner({ ...def, query }),
      consumer: (consumer) =>
        _createDefiner({
          ...def,
          consumer,
          rawOperation: null as any,
        }),
      operation: (rawOperation) => _createDefiner({ ...def, rawOperation }),
      define() {
        const { rawOperation, name } = def
        if (rawOperation == null || name == null) {
          throw new Error('invalid state')
        }

        type Name = NonNullable<Def['name']>
        type RawOperation = NonNullable<Def['rawOperation']>
        type Operations = NonNullable<RawOperation>[keyof RawOperation]

        const operatorEntries = Object.entries(rawOperation).map(
          ([type, op]) =>
            [
              type,
              async (...args: any[]) => {
                const [myOpBody, ...otherOps] = await (
                  op as (...args: any[]) => Promise<ReturnType<Operations>>
                )(...args)
                return [
                  {
                    plugin: name,
                    type,
                    body: myOpBody,
                  },
                  ...otherOps,
                ]
              },
            ] as const
        ) satisfies [
          keyof RawOperation & string,
          (...args: Parameters<Operations>) => Promise<Operation[]>,
        ][]

        const table = def.table ?? {}

        const plugin: Plugin<
          Name,
          {
            [key in keyof RawOperation]: (
              ...args: Parameters<RawOperation[key]>
            ) => Promise<Operation[]>
          },
          Def['core'] extends {} ? Def['core'] : {},
          Def['table'] extends {} ? Def['table'] : {},
          Def['query'] extends {} ? Def['query'] : {}
        > = {
          name,
          core: def.core ?? {},
          query: def.query ?? {},
          table,
          operator: Object.fromEntries(operatorEntries) as any,
          async consume(operation) {
            const consumer = def.consumer?.[operation.type]
            if (!consumer) {
              throw new Error(
                `there is no consumer named '${operation.type}' in ${def.name} plugin`
              )
            }
            consumer(...operation.body)
          },
        }
        return plugin as ReturnType<Definer<Def>['define']>
      },
    }
  }
  return _createDefiner<AppliedDefType>({})
}

export type PluginDef = {
  interface: ReturnType<
    typeof defineInjectable<Plugin<any, any, any, any, any>, unknown, {}>
  >
  repositoryDependencies: undefined | { [key in string]: RepositoryDef }
}

export type RepositoryDef = {
  interface: ReturnType<typeof defineInjectable<unknown, unknown, {}>>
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
