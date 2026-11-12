import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import { checkStampedOperation } from './core-format.ts'
import { operationLogI } from './operation-log.ts'
import { pluginManagerI } from './plugin-manager.ts'
import type { Operation, Plugin, StampedOperation } from './plugin/type.ts'

type ExposedPlugins<
  Plugins extends {
    [key in string]: Plugin<
      string,
      { [name in string]: (...args: any[]) => Promisable<Operation[]> },
      {},
      {},
      {}
    >
  },
> = {
  [key in keyof Plugins]: {
    operator: {
      [opName in keyof Plugins[key]['operator']]: Plugins[key]['operator'][opName] extends (
        ...args: infer Args
      ) => unknown
        ? (...args: Args) => Promise<void>
        : never
    }
    core: Plugins[key]['core']
    table: Plugins[key]['table']
  }
}

/**
 * operation の実行と適用。
 * - 手元の operator: ログへの記録と consume を 1 つのトランザクションで行い、成功したら `operated` を発行する
 * - 受信した operation: 外枠を検査してログに記録し、1 件ずつ consume する。失敗したものは未適用として残し、`consumeFailed` を発行する
 *
 * 端末間の配布は行わない (operationSync が `operated` を受けて配布する)。
 * ログを書く手段は用意するときに取り出すので、同じ scope の他の処理はログを書けない。
 */
export const pluginRuntimeI = di.defineInjectable({
  dependencies: {
    pluginManager: pluginManagerI,
    operationLog: operationLogI,
  },
  adapt({ pluginManager, operationLog }) {
    const writer = operationLog.takeWriter()
    const events = createTypedEventTarget<{
      /** 手元の operator で operation を記録・consume し、コミットした */
      operated: StampedOperation[]
      /** 受信した (または再試行した) operation の consume が失敗した */
      consumeFailed: { operation: StampedOperation; error: unknown }
      /** 受信した operation の外枠が不正なので、記録せずに捨てた */
      invalidOperation: { operation: unknown; error: string }
      /**
       * 受信した operation の (plugin, actor, seq) が、ログにある別の operation (`existingId`) と重なるので、記録せずに捨てた。
       * actorId の使い回しなど、起きないはずの状態
       */
      seqConflict: { operation: StampedOperation; existingId: string }
    }>()

    function getPlugin(name: string) {
      const plugin = pluginManager.getPluginByName(name)
      if (!plugin) {
        throw new Error(`plugin '${name}' is not loaded`)
      }
      return plugin
    }

    async function consume(operation: StampedOperation) {
      await getPlugin(operation.plugin).consume(operation)
    }

    /**
     * 手元で生成した operation に、読み込んでいるスキーマの版を付ける。
     * プラグインが読み込まれていないか、type がプラグインに無ければ例外を投げる
     */
    function withVersion(operation: Operation) {
      const plugin = getPlugin(operation.plugin)
      const entry = Object.hasOwn(plugin.schema, operation.type)
        ? plugin.schema[operation.type]
        : undefined
      if (!entry) {
        throw new Error(
          `there is no type named '${operation.type}' in ${operation.plugin} plugin`
        )
      }
      return { ...operation, version: entry.version }
    }

    /**
     * 手元で生成した operation を記録して consume する。失敗したらすべてロールバックして reject する。
     * 版を引けない operation があれば、何も記録せずに reject する
     */
    async function operate(operations: Operation[]) {
      const versioned = operations.map(withVersion)
      const stampedOperations = await operationLog.exclusive(() =>
        writer.transaction(async () => {
          const stampedOperations = await writer.recordLocal(versioned)
          for (const operation of stampedOperations) {
            await consume(operation)
          }
          return stampedOperations
        })
      )
      events.dispatchEvent('operated', { detail: stampedOperations })
    }

    /**
     * 記録済みで未適用の operation を、consume と適用済みにすることを 1 つのトランザクションで行って適用する。
     * 失敗したらロールバックして `consumeFailed` を発行し、偽を返す。exclusive の中で呼ぶ
     */
    async function apply(operation: StampedOperation) {
      try {
        await writer.transaction(async () => {
          await consume(operation)
          await writer.markApplied(operation.id)
        })
        return true
      } catch (error) {
        events.dispatchEvent('consumeFailed', { detail: { operation, error } })
        return false
      }
    }

    /** 未適用の operation を (lamport, id) の順に 1 回ずつ再試行する。exclusive の中で呼ぶ */
    async function retry() {
      for (const operation of await operationLog.getUnapplied()) {
        await apply(operation)
      }
    }

    return {
      addEventListener: events.addEventListener,
      expose<
        const Plugins extends {
          [key in string]: Plugin<
            string,
            { [name in string]: (...args: any[]) => Promisable<Operation[]> },
            {},
            {},
            {}
          >
        },
      >(plugins: Plugins) {
        return Object.fromEntries(
          Object.entries(plugins).map(([key, plugin]) => [
            key,
            {
              operator: Object.fromEntries(
                Object.entries(plugin.operator).map(([opName, operatorFn]) => [
                  opName,
                  async (...args: any[]) => {
                    await operate(await operatorFn(...args))
                  },
                ])
              ),
              core: plugin.core,
              table: plugin.table,
            },
          ])
        ) as ExposedPlugins<Plugins>
      },
      /**
       * 受信した operation を 1 件ずつ外枠の検査にかけ、通ったものを記録して、受け取った順に 1 件ずつ適用する。
       * - 外枠の不正なものは `invalidOperation` を発行して捨てる (他の operation の記録と適用は止めない)
       * - 既にログにあるものと、読み込んでいないプラグインのものは無視する
       * - (plugin, actor, seq) がログにある別の operation と重なるものは `seqConflict` を発行して捨てる
       *
       * 1 件以上を適用できたら、未適用のものを再試行する。新しく記録したものを返す
       */
      async applyReceived(
        operations: readonly unknown[]
      ): Promise<StampedOperation[]> {
        const valid: StampedOperation[] = []
        for (const operation of operations) {
          const result = checkStampedOperation(operation)
          if (result.succeeded) {
            valid.push(result.value)
          } else {
            events.dispatchEvent('invalidOperation', {
              detail: { operation, error: result.error },
            })
          }
        }
        return await operationLog.exclusive(async () => {
          const loadedPlugins = new Set(pluginManager.getPluginNames())
          const { recorded, conflicts } = await writer.transaction(() =>
            writer.recordReceived(valid, loadedPlugins)
          )
          for (const conflict of conflicts) {
            events.dispatchEvent('seqConflict', { detail: conflict })
          }
          let appliedCount = 0
          for (const operation of recorded) {
            if (await apply(operation)) {
              appliedCount++
            }
          }
          if (0 < appliedCount) {
            await retry()
          }
          return recorded
        })
      },
      /** 未適用の operation を (lamport, id) の順に 1 回ずつ再試行する (起動時など) */
      async retryUnapplied() {
        await operationLog.exclusive(retry)
      },
      query(_queryString: string) {
        throw new Error('not implemented')
      },
    }
  },
})

export const initPluginRuntime = pluginRuntimeI.register({
  createInternal({}) {},
})
