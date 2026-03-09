import * as injectable from '@my/util/di/injectable.ts'
import { sqlStoreI } from '@my/util/sql-store/interface.ts'
import { initSqlStore } from '@my/util/sql-store/sqlite-wasm.ts'
import {
  initPluginManager,
  pluginManagerI,
} from '@nomie/client-core/plugin-manager.ts'
import {
  initPluginRuntime,
  pluginRuntimeI,
} from '@nomie/client-core/plugin-runtime.ts'
import { searchablePluginDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { inject, provide, type InjectionKey } from 'vue'

const key: InjectionKey<ReturnType<typeof createNomie>> = Symbol(
  'nomie-injection-key-symbol'
)

export function useNomie() {
  let injected = inject(key)
  if (injected) {
    return injected
  }

  injected = createNomie()
  provide(key, injected)
  return injected
}

function createNomie() {
  injectable.main(
    {
      dependencies: {
        sqlStore: sqlStoreI,
        pluginManager: pluginManagerI,
        pluginRuntime: pluginRuntimeI,
      },
      init(scope) {
        scope
          .init(initSqlStore, ':memory:')
          .init(initPluginManager, scope)
          .init(initPluginRuntime)
      },
    },
    async ({ pluginManager, pluginRuntime }) => {
      ;[searchablePluginDef, tagPluginDef].forEach((plugin) =>
        pluginManager.registerPlugin(plugin)
      )

      const plugins = pluginRuntime.expose(
        await pluginManager.getPlugins({
          tag: tagPluginDef,
          searchable: searchablePluginDef,
        })
      )

      await plugins.tag.operator.saveTag('tagSample', 'lightblue')

      console.log(await plugins.tag.core.getTagByName('tagSample'))
    }
  )
}
