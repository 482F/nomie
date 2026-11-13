import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import type { Promisable } from '@my/util/type/utility.ts'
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
  TrackedFace,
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
 * - 適用して変える処理の 1 回の呼び出しごとに、applied になった operation のプラグインの名前を `changed` で 1 回出す
 * - 公開面の core と、`watch` の読む関数の core の呼び出しは、operation の記録・適用・判定と同じ列 (exclusive) で順に読む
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
      /**
       * operation を適用して変える処理 (手元の operator、受信した operation の適用、未適用の operation の再試行) の 1 回の呼び出しが、
       * exclusive を出た後 (成功でも失敗でも) に、その呼び出しで applied になった operation のプラグインの名前を、
       * 適用した順に重複なく並べて 1 回だけ出す。applied が 0 件なら出さない。
       * 索引の提供者の名前は載せない (提供者の行は、それを宣言したプラグインの consume だけが書く)。
       * exclusive の外で出すので、リスナから公開面の core を呼べる
       */
      changed: { plugins: string[] }
    }>()

    /** 1 回の呼び出しで applied になったプラグインの名前を、`changed` で知らせる (無ければ出さない) */
    function notifyChanged(plugins: ReadonlySet<string>) {
      if (0 < plugins.size) {
        events.dispatchEvent('changed', { detail: { plugins: [...plugins] } })
      }
    }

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
     * operation の関数 (`produce`) で operation を生成し、記録して consume する。呼ばれた同じ tick で exclusive に入り、
     * operation の関数の呼び出しから記録と consume までを exclusive の 1 回の処理として行う
     * (他の処理のトランザクションの途中の状態を、operation の関数が読まないため)。
     * 失敗するか allow で拒否されたら、すべてロールバックして reject する
     * (拒否は `NotAllowedError`)。allow は各 operation の consume の直前に評価するので、同じ呼び出しの前の operation の結果を読める。
     * 版を引けない operation があれば、何も記録せずに reject する
     */
    async function operate(produce: () => Promise<Operation[]>) {
      const stampedOperations = await operationLog.exclusive(async () => {
        const versioned = (await produce()).map(withVersion)
        return await writer.transaction(async () => {
          const stampedOperations = await writer.recordLocal(versioned)
          for (const operation of stampedOperations) {
            if ((await consume(operation)) === 'ignored') {
              throw new NotAllowedError(operation)
            }
          }
          return stampedOperations
        })
      })
      events.dispatchEvent('applied', {
        detail: { operations: stampedOperations, origin: 'local' },
      })
      notifyChanged(new Set(stampedOperations.map(({ plugin }) => plugin)))
    }

    /**
     * 記録済みで未適用の operation を、consume と状態の書き換えを 1 つのトランザクションで行って適用し、結果の状態を返す。
     * allow で拒否されたら ignored (失敗にはしない)。
     * 例外ならロールバックし、`WaitingError` なら waiting、他は broken を別のトランザクションで書く。
     * applied ではコミットの後に `applied` を発行してプラグインの名前を `changed` に足し、broken では `broken` を発行する。exclusive の中で呼ぶ
     */
    async function apply(
      operation: StampedOperation,
      changed: Set<string>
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
        changed.add(operation.plugin)
        events.dispatchEvent('applied', {
          detail: { operations: [operation], origin: 'received' },
        })
      }
      return result
    }

    /** operation を順に適用し、applied になった件数を返す。exclusive の中で呼ぶ */
    async function applyAll(
      operations: readonly StampedOperation[],
      changed: Set<string>
    ) {
      let appliedCount = 0
      for (const operation of operations) {
        if ((await apply(operation, changed)) === 'applied') {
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
    async function retry(
      statuses: readonly UnappliedStatus[],
      changed: Set<string>
    ) {
      let appliedCount = await applyAll(
        await operationLog.getUnapplied(statuses),
        changed
      )
      while (0 < appliedCount) {
        appliedCount = await applyAll(
          await operationLog.getUnapplied(['waiting']),
          changed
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

    /**
     * プラグインの core の関数を、1 回の呼び出しごとに exclusive の中で行う関数にする。
     * `beforeCall` は各呼び出しの直前 (exclusive に入る前) に関数の名前で呼ぶ。投げたら exclusive に入らずに reject する
     */
    function exposeCore(
      plugin: LoadedPlugin<any>,
      beforeCall: (fn: string) => void = () => {}
    ) {
      const core = plugin.core as {
        [fn in string]: (...args: any[]) => unknown
      }
      return Object.fromEntries(
        Object.keys(core).map((fn) => [
          fn,
          async (...args: any[]) => {
            beforeCall(fn)
            return await operationLog.exclusive(
              async () => await core[fn]!(...args)
            )
          },
        ])
      )
    }

    return {
      addEventListener: events.addEventListener,
      /**
       * 読み込んだプラグインの公開面 (operator / can / core / table) を返す。operator は operation をログに記録して consume する。
       * can は operator と同じ引数で、操作が許可されるかを返す。
       * core の関数は、1 回の呼び出しごとに operation の記録・適用・判定と同じ列 (operationLog の `exclusive`) で順に読み、Promise を返す
       * (他の処理のトランザクションの途中の、ロールバックされうる状態を読まない)。
       * `exclusive` の中 (consume や allow、operation の関数) から公開面の core や operator を呼ぶと、列が進まずに止まる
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
                    await operate(() => operationFn(...args))
                  },
                ])
              ),
              can: Object.fromEntries(
                Object.entries(plugin.operation).map(([type, operationFn]) => [
                  type,
                  (...args: any[]) => can(() => operationFn(...args)),
                ])
              ),
              core: exposeCore(plugin),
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
        // 途中で失敗しても、それより前に 1 件ずつコミットした分を知らせる
        const changed = new Set<string>()
        try {
          return await operationLog.exclusive(async () => {
            const loadedPlugins = new Set(pluginManager.getPluginNames())
            const { recorded, conflicts } = await writer.transaction(() =>
              writer.recordReceived(valid, loadedPlugins)
            )
            for (const conflict of conflicts) {
              events.dispatchEvent('seqConflict', { detail: conflict })
            }
            if (0 < (await applyAll(recorded, changed))) {
              await retry(['waiting'], changed)
            }
            return recorded
          })
        } finally {
          notifyChanged(changed)
        }
      },
      /** waiting と broken の operation を (lamport, id) の順に再試行する (起動時など) */
      async retryUnapplied() {
        const changed = new Set<string>()
        try {
          await operationLog.exclusive(() =>
            retry(['waiting', 'broken'], changed)
          )
        } finally {
          notifyChanged(changed)
        }
      },
      /**
       * 読む関数 `fn` をすぐに 1 回実行し、結果を `next` に (例外か reject なら `error` に) 渡す。その後、依存に当たる `changed` が出るたびに実行し直す。
       * 止める関数を返す。
       * - `fn` は追跡用の面 (`plugins` のキーごとに `core` だけを持つ) を受け取る。その core の関数は公開面の core と同じく、
       *   1 回の呼び出しごとに operation の記録・適用・判定と同じ列で順に読み、Promise を返す
       * - 依存は、その実行で追跡用の面を通して呼んだ core のプラグインと、その推移的な依存先 (例外の前に呼んだものを含む)。実行のたびに求め直す
       * - 実行中に依存に当たる `changed` が出たら、その実行の結果 (と例外) を渡さずに捨て、実行し直す (実行中の複数の `changed` は 1 回にまとめる)。
       *   依存は実行が終わるまで決まらないので、終わってから突き合わせる
       * - 結果が前と同じでも `next` を呼ぶ。`next` と `error` が投げた例外は、`queueMicrotask` で投げ直して続ける
       * - 追跡用の面は、`fn` の返した Promise が決着するまでだけ使える (後で core を呼ぶと reject する)
       * - 止めた後は、実行中だった `fn` の結果も含めて受け取り手を呼ばず、`changed` のリスナを外す
       *
       * 読む関数全体を 1 つの exclusive に入れない (中で公開面の core を呼ぶと止まるため)。間に挟まる書き込みは `changed` を出すので、実行し直しで揃う
       */
      watch<const Plugins extends { [key in string]: LoadedPlugin<any> }, T>(
        plugins: Plugins,
        fn: (p: TrackedFace<Plugins>) => Promisable<T>,
        {
          next,
          error,
        }: {
          next: (value: T) => void
          error: (error: unknown) => void
        }
      ): () => void {
        let state: 'waiting' | 'running' | 'stopped' = 'running'
        // 待機中の依存 (最後に結果を渡した実行の依存)
        let dependencies: ReadonlySet<string> = new Set()
        // 実行中に出た changed のプラグインの名前
        let changedWhileRunning = new Set<string>()

        /** 受け取り手を呼ぶ。投げた例外は、未処理のエラーとして見えるように投げ直す */
        function deliver(receive: () => void) {
          try {
            receive()
          } catch (thrown) {
            queueMicrotask(() => {
              throw thrown
            })
          }
        }

        function run() {
          state = 'running'
          changedWhileRunning = new Set()
          const touched = new Set<string>()
          let finished = false
          const face = Object.fromEntries(
            Object.entries(plugins).map(([key, plugin]) => [
              key,
              {
                core: exposeCore(plugin, (coreFn) => {
                  if (finished) {
                    throw new Error(
                      `${plugin.name}.core.${coreFn} of the tracked face was called after the read function of watch finished`
                    )
                  }
                  for (const name of pluginManager.getDependencies(
                    plugin.name
                  )) {
                    touched.add(name)
                  }
                }),
              },
            ])
          ) as TrackedFace<Plugins>

          function settle(receive: () => void) {
            finished = true
            if (state === 'stopped') {
              return
            }
            if ([...changedWhileRunning].some((name) => touched.has(name))) {
              run()
              return
            }
            dependencies = touched
            state = 'waiting'
            deliver(receive)
          }

          let result: Promise<T>
          try {
            result = Promise.resolve(fn(face))
          } catch (thrown) {
            result = Promise.reject(thrown)
          }
          result.then(
            (value) => settle(() => next(value)),
            (thrown: unknown) => settle(() => error(thrown))
          )
        }

        const { abort } = events.addEventListener('changed', ({ detail }) => {
          if (state === 'running') {
            for (const name of detail.plugins) {
              changedWhileRunning.add(name)
            }
          } else if (
            state === 'waiting' &&
            detail.plugins.some((name) => dependencies.has(name))
          ) {
            run()
          }
        })
        run()

        return () => {
          if (state === 'stopped') {
            return
          }
          state = 'stopped'
          // リスナは明示的に外す
          abort()
        }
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
