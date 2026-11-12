import * as di from '@my/util/di/injectable.ts'
import type { PluginDef, RepositoryDef } from './plugin/definer/index.ts'
import type { Plugin } from './plugin/type.ts'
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
      return new Promise<Injecteds>((resolve, reject) =>
        di
          .main(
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
          // 解決の失敗 (プラグインの define() のエラーなど) を呼び出し元に伝える
          .catch(reject)
      )
    }
    // getPlugins で解決済みのプラグイン (名前 -> インスタンス)
    const pluginsByName = new Map<string, Plugin<any, any, any, any, any>>()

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
      /**
       * 登録済みのプラグインのインスタンスを返し、名前から引けるようにする。
       * 既に取得したプラグインと同じ名前の、別のインスタンスがあれば例外を投げ、名前から引けるプラグインを置き換えない。
       * 同じ定義の再取得 (他のプラグインの依存としての取得を含む) は、scope が同じインスタンスを返すのでエラーにしない
       */
      async getPlugins<
        const PluginDefs extends {
          [key in string]: PluginDef
        },
      >(pluginDefs: PluginDefs) {
        const plugins = await resolve(pluginDefs)
        // 名前は解決した後にしか分からないので、ここで検査する。1 つでも重なれば何も加えない
        const added = new Map(pluginsByName)
        for (const plugin of Object.values(plugins)) {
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
        return plugins
      },
      getPluginByName(name: string) {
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
  createInternal({}, scope: di.Scope) {
    return {
      scope,
    }
  },
})
