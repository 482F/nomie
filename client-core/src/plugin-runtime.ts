import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import { checkStampedOperation } from './core-format.ts'
import { currentUserI } from './current-user.ts'
import {
  operationLogI,
  type OperationStatus,
  type UnappliedStatus,
} from './operation-log.ts'
import { pluginManagerI } from './plugin-manager.ts'
import { WaitingError } from './plugin/definer/index.ts'
import type {
  ExposedFace,
  LoadedPlugin,
  Operation,
  StampedOperation,
} from './plugin/type.ts'

/** 手元の operator が生成した operation が、allow で拒否されたことを表すエラー */
export class NotAllowedError extends Error {
  override name = 'NotAllowedError'
  readonly plugin: string
  readonly type: string

  constructor({ plugin, type }: { plugin: string; type: string }) {
    super(`the operation ${plugin}.${type} is not allowed`)
    this.plugin = plugin
    this.type = type
  }
}

/**
 * operation の実行と適用。
 * - 手元の operator: ログへの記録と consume を 1 つのトランザクションで行い、コミットしたら `applied` (`origin: 'local'`) を発行する
 * - 受信した operation: 外枠を検査してログに記録し、1 件ずつ consume して状態 (applied / ignored / waiting / broken) を決める。
 *   applied なら 1 件ずつのコミットの後に `applied` (`origin: 'received'`)、broken なら `broken` を発行する
 *
 * 端末間の配布は行わない (operationSync が `origin: 'local'` の `applied` を受けて配布する)。
 * ログを書く手段は用意するときに取り出すので、同じ scope の他の処理はログを書けない。
 */
export const pluginRuntimeI = di.defineInjectable({
  dependencies: {
    pluginManager: pluginManagerI,
    operationLog: operationLogI,
    currentUser: currentUserI,
  },
  adapt({ pluginManager, operationLog, currentUser }) {
    const writer = operationLog.takeWriter()
    const events = createTypedEventTarget<{
      /**
       * operation を適用 (applied) してコミットした。手元の operator は 1 回の呼び出しの全部を `origin: 'local'` で 1 回、
       * 受信した operation (再試行を含む) は 1 件ずつ `origin: 'received'` で出す。ignored と失敗したものでは出さない
       */
      applied: { operations: StampedOperation[]; origin: 'local' | 'received' }
      /** 受信した (または再試行した) operation の consume が、`WaitingError` 以外の例外で失敗した (broken) */
      broken: { operation: StampedOperation; error: unknown }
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

    function consume(operation: StampedOperation) {
      return getPlugin(operation.plugin).consume(operation)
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
     * 手元で生成した operation を記録して consume する。失敗するか allow で拒否されたら、すべてロールバックして reject する
     * (拒否は `NotAllowedError`)。allow は各 operation の consume の直前に評価するので、同じ呼び出しの前の operation の結果を読める。
     * 版を引けない operation があれば、何も記録せずに reject する
     */
    async function operate(operations: Operation[]) {
      const versioned = operations.map(withVersion)
      const stampedOperations = await operationLog.exclusive(() =>
        writer.transaction(async () => {
          const stampedOperations = await writer.recordLocal(versioned)
          for (const operation of stampedOperations) {
            if ((await consume(operation)) === 'ignored') {
              throw new NotAllowedError(operation)
            }
          }
          return stampedOperations
        })
      )
      events.dispatchEvent('applied', {
        detail: { operations: stampedOperations, origin: 'local' },
      })
    }

    /**
     * 記録済みで未適用の operation を、consume と状態の書き換えを 1 つのトランザクションで行って適用し、結果の状態を返す。
     * allow で拒否されたら ignored (失敗にはしない)。
     * 例外ならロールバックし、`WaitingError` なら waiting、他は broken を別のトランザクションで書く。
     * applied ではコミットの後に `applied` を、broken では `broken` を発行する。exclusive の中で呼ぶ
     */
    async function apply(
      operation: StampedOperation
    ): Promise<OperationStatus> {
      let result: 'applied' | 'ignored'
      try {
        result = await writer.transaction(async () => {
          const result = await consume(operation)
          await writer.setStatus(operation.id, result)
          return result
        })
      } catch (error) {
        const status = error instanceof WaitingError ? 'waiting' : 'broken'
        await writer.transaction(() => writer.setStatus(operation.id, status))
        if (status === 'broken') {
          events.dispatchEvent('broken', { detail: { operation, error } })
        }
        return status
      }
      if (result === 'applied') {
        events.dispatchEvent('applied', {
          detail: { operations: [operation], origin: 'received' },
        })
      }
      return result
    }

    /** operation を順に適用し、applied になった件数を返す。exclusive の中で呼ぶ */
    async function applyAll(operations: readonly StampedOperation[]) {
      let appliedCount = 0
      for (const operation of operations) {
        if ((await apply(operation)) === 'applied') {
          appliedCount++
        }
      }
      return appliedCount
    }

    /**
     * 状態が `statuses` の未適用の operation を (lamport, id) の順に 1 周再試行し、1 件以上が applied になったら、
     * waiting の operation の周を、applied になるものが無くなるまで繰り返す
     * (lamport の小さいものが大きいものを待つ場合に、次の受信まで取り残さないため)。exclusive の中で呼ぶ
     */
    async function retry(statuses: readonly UnappliedStatus[]) {
      let appliedCount = await applyAll(
        await operationLog.getUnapplied(statuses)
      )
      while (0 < appliedCount) {
        appliedCount = await applyAll(
          await operationLog.getUnapplied(['waiting'])
        )
      }
    }

    /**
     * operation の関数で operation を生成し、すべてがログイン中のユーザ (呼んだ時点の値) に許可されるかを、今の DB の状態で評価する。記録も consume もしない。
     * allow が `WaitingError` を投げたら偽、他の例外は reject。
     * 他の処理のトランザクションの途中の状態を読まないよう、exclusive の中で行う
     */
    function can(operationFn: () => Promise<Operation[]>) {
      // 前の処理を待つ間にユーザが切り替わっても、呼んだ時点のユーザで判定する
      const user = currentUser.get()
      return operationLog.exclusive(async () => {
        const operations = (await operationFn()).map(withVersion)
        for (const operation of operations) {
          // 受信側と同じく、JSON で往復させた body で判定する
          const body = JSON.parse(
            JSON.stringify(operation.body)
          ) as Operation['body']
          try {
            if (
              !(await getPlugin(operation.plugin).allow(
                { ...operation, body },
                user
              ))
            ) {
              return false
            }
          } catch (error) {
            if (error instanceof WaitingError) {
              return false
            }
            throw error
          }
        }
        return true
      })
    }

    return {
      addEventListener: events.addEventListener,
      /**
       * 読み込んだプラグインの公開面 (operator / can / core / table) を返す。operator は operation をログに記録して consume する。
       * can は operator と同じ引数で、操作が許可されるかを返す
       */
      expose<const Plugins extends { [key in string]: LoadedPlugin<any> }>(
        plugins: Plugins
      ) {
        return Object.fromEntries(
          Object.entries(plugins).map(([key, plugin]) => [
            key,
            {
              operator: Object.fromEntries(
                Object.entries(plugin.operation).map(([type, operationFn]) => [
                  type,
                  async (...args: any[]) => {
                    await operate(await operationFn(...args))
                  },
                ])
              ),
              can: Object.fromEntries(
                Object.entries(plugin.operation).map(([type, operationFn]) => [
                  type,
                  (...args: any[]) => can(() => operationFn(...args)),
                ])
              ),
              core: plugin.core,
              table: plugin.table,
            },
          ])
        ) as { [key in keyof Plugins]: ExposedFace<Plugins[key]> }
      },
      /**
       * 受信した operation を 1 件ずつ外枠の検査にかけ、通ったものを記録して、受け取った順に 1 件ずつ適用する。
       * - 外枠の不正なものは `invalidOperation` を発行して捨てる (他の operation の記録と適用は止めない)
       * - 既にログにあるものと、読み込んでいないプラグインのものは無視する
       * - (plugin, actor, seq) がログにある別の operation と重なるものは `seqConflict` を発行して捨てる
       *
       * 1 件以上が applied になったら、waiting のものを再試行する (broken のものは再試行しない)。新しく記録したものを返す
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
          if (0 < (await applyAll(recorded))) {
            await retry(['waiting'])
          }
          return recorded
        })
      },
      /** waiting と broken の operation を (lamport, id) の順に再試行する (起動時など) */
      async retryUnapplied() {
        await operationLog.exclusive(() => retry(['waiting', 'broken']))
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
