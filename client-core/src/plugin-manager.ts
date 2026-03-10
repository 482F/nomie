import * as di from '@my/util/di/injectable.ts'
import type { PluginDef, RepositoryDef } from './plugin/definer/index.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'

export const pluginManagerI = di.defineInjectable({
  adapt({}, { scope }: { scope: di.Scope }) {
    function resolve<
      Defs extends {
        [key in string]: { interface: ReturnType<typeof di.defineInjectable> }
      },
    >(defs: Defs) {
      type Injecteds = {
        [key in keyof Defs]: ExtractAnnotatedPropTypes<
          Defs[key]['interface']
        >['instance']
      }
      return new Promise<Injecteds>((resolve) =>
        di.main(
          {
            dependencies: Object.fromEntries(
              Object.entries(defs).map(([key, def]) => [key, def.interface])
            ),
            init: () => {},
            scope,
          },
          (injecteds) => {
            resolve(injecteds as Injecteds)
          }
        )
      )
    }
    return {
      async registerPlugin(pluginDef: PluginDef) {
        scope.init(
          pluginDef.interface.register({
            createInternal: () => {},
          })
        )
        Object.values(pluginDef.repositoryDependencies ?? {}).forEach((dep) =>
          scope.init(dep.initters.sql)
        )
      },
      async getRepositories<
        const RepositoryDefs extends {
          [key in string]: RepositoryDef
        },
      >(repositoryDefs: RepositoryDefs) {
        return resolve(repositoryDefs)
      },
      async getPlugins<
        const PluginDefs extends {
          [key in string]: PluginDef
        },
      >(pluginDefs: PluginDefs) {
        return resolve(pluginDefs)
      },
    }
  },
})

export const initPluginManager = pluginManagerI.register({
  createInternal({}, scope: di.Scope) {
    return {
      scope,
    }
  },
})
