import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import { collectLazy } from '@my/util/json/schema.ts'
import { sqlStoreI } from '@my/util/sql-store/interface.ts'
import type { Promisable } from '@my/util/type/utility.ts'
import { isBlobId } from './blob/blob-id.ts'
import { checkStampedOperation } from './core-format.ts'
import { currentUserI } from './current-user.ts'
import {
  checkDrop,
  type DropPendingReason,
  type DropRejectReason,
  type DroppedEntry,
} from './drop-check.ts'
import { NotAllowedError } from './errors.ts'
import {
  operationLogI,
  type Atomically,
  type UnappliedStatus,
} from './operation-log.ts'
import { pluginManagerI } from './plugin-manager.ts'
import type { SenderView } from './plugin/builtin/sender/index.ts'
import { searchableIndexDef } from './plugin/builtin/searchable/index.ts'
import {
  runSearch,
  type SearchPage,
  type SearchResult,
  type SearchTree,
} from './search.ts'
import { RebuildRequiredError, WaitingError } from './plugin/definer/index.ts'
import { watchReads, type WatchReceivers, type WatchSearch } from './watch.ts'
import type {
  ExposedFace,
  LoadedPlugin,
  Operation,
  StampedOperation,
  TrackedFace,
} from './plugin/type.ts'

/**
 * operation の実行と適用。
 * - 手元の operator: ログへの記録と consume を 1 つのトランザクションで行い、コミットしたら `applied` (`origin: 'local'`) を発行する
 * - 受信した operation: 外枠を検査してログに記録し、1 件ずつ consume して状態 (applied / ignored / waiting / broken) を決め、1 周をまとめてコミットする。
 *   コミットの後に、applied なら 1 件ずつ `applied` (`origin: 'received'`)、broken なら `broken` を発行する
 * - 適用して変える処理の 1 回の呼び出しごとに、applied になった operation のプラグインの名前を `changed` で 1 回出す
 * - 公開面の core と、`watch` の読む関数の core の呼び出しは、operation の記録・適用・判定と同じ列 (exclusive) で順に読む
 * - 作り直しを待つプラグイン (plugin-manager が積む) は、列 (exclusive) に入った処理の始めに、その処理より先に作り直す (table-rebuild)
 *
 * 端末間の配布は行わない (operationSync が `origin: 'local'` の `applied` を受けて配布する)。
 * ログを書く手段は用意するときに取り出すので、同じ scope の他の処理はログを書けない。
 */
/** 作り直しで、operation の本体を 1 度に読む件数 */
const rebuildBatchSize = 200

/** consume の失敗。`status` は書くべき状態 */
type ConsumeFailure = {
  status: UnappliedStatus
  operation: StampedOperation
  error: unknown
}

/** 投函ごとの照らし合わせの結果 (`applyDropped`) */
export type DropOutcome =
  | { result: 'accepted' }
  | { result: 'pending'; reason: DropPendingReason }
  | { result: 'rejected'; reason: DropRejectReason }

export const pluginRuntimeI = di.defineInjectable({
  dependencies: {
    pluginManager: pluginManagerI,
    operationLog: operationLogI,
    currentUser: currentUserI,
    sqlStore: sqlStoreI,
  },
  adapt({ pluginManager, operationLog, currentUser, sqlStore }) {
    const writer = operationLog.takeWriter()
    const events = createTypedEventTarget<{
      /**
       * operation を適用 (applied) してコミットした。手元の operator は 1 回の呼び出しの全部を `origin: 'local'` で 1 回、
       * 受信した operation (再試行を含む) は、まとめてコミットした後に、1 件ずつ `origin: 'received'` で出す。ignored と失敗したものでは出さない
       */
      applied: {
        operations: StampedOperation[]
        origin: 'local' | 'received' | 'dropped'
      }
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
       * operation を適用して変える処理 (手元の operator、受信した operation の適用、未適用の operation の再試行) と、
       * 待っていた作り直しを行った処理 (`can`・公開面の core・`watch` の読み取りを含む) の 1 回の呼び出しが、
       * exclusive を出た後 (成功でも失敗でも) に、その呼び出しで applied になった operation と作り直したプラグインの名前を、
       * 重複なく並べて 1 回だけ出す。どちらも無ければ出さない (作り直しの replay では `applied` を出さない)。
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
     * 処理を operation の記録・適用・判定の列 (operationLog の `exclusive`) で行う。plugin-runtime が列に入るのはこの関数だけ。
     * 列に入った直後に、作り直しを待つプラグインを先に作り直す。`fn` は、その呼び出しで変わったプラグインの名前を足す集合を受け取る。
     * 列を出た後に (成功でも失敗でも)、集合を `changed` で知らせる
     */
    async function exclusive<T>(
      fn: (changed: Set<string>) => Promise<T>
    ): Promise<T> {
      const changed = new Set<string>()
      try {
        return await operationLog.exclusive(async () => {
          try {
            for (const { name, begun } of pluginManager.getPendingRebuilds()) {
              await rebuild(name, begun, changed)
            }
            return await fn(changed)
          } finally {
            // 列を出る前に世代を進める (次に列に入った処理が、この変化を見落とさないように)
            if (0 < changed.size) {
              generation++
            }
          }
        })
      } finally {
        notifyChanged(changed)
      }
    }

    /** 変化の世代。applied になるか作り直すと、その処理が列を出る前に増える (検索が区切りの間の変化を見つける。design の Decision 7) */
    let generation = 0

    /**
     * プラグインを作り直す (table-rebuild の「プラグインの作り直し」)。exclusive の中で呼ぶ。
     * 1. 始め (`begun` なら済んでいる)
     * 2. ログにあるそのプラグインの operation をすべて、ログの順に、受信した operation と同じ規則で consume し直す (`applied` は出さない)
     * 3. waiting が残れば、applied になるものが無くなるまで、そのプラグインの waiting の周を繰り返す
     * 4. 終わり
     * 2〜4 は 1 つのトランザクションで行い、operation ごとに SAVEPOINT で包む (OPFS では、確定ごとの flush と書き込みが時間のほとんどを占めるため)。
     * 始めを同じトランザクションに入れない (表を捨てるために遅らせた外部キーの検査が、consume の失敗を operation ごとに分けられなくする)。
     * 途中で失敗したら、始めの直後の状態に戻り、そのプラグインを始めからやり直すものとして積み直して、例外を投げる
     */
    async function rebuild(name: string, begun: boolean, changed: Set<string>) {
      const failures: ConsumeFailure[] = []
      try {
        if (!begun) {
          await writer.transaction(() => pluginManager.beginRebuild(name))
        }
        await writer.transaction(async (savepoint) => {
          /** consume し直して状態を書き、applied になったかを返す */
          async function replay(operation: StampedOperation) {
            const result = await tryConsume(operation, savepoint)
            if (typeof result === 'string') {
              return result === 'applied'
            }
            await writer.setStatus(operation.id, result.status)
            if (result.status === 'broken') {
              failures.push(result)
            }
            return false
          }

          const ids = await operationLog.getOperationIds(name)
          let applied = false
          for (let i = 0; i < ids.length; i += rebuildBatchSize) {
            for (const operation of await operationLog.getOperations(
              ids.slice(i, i + rebuildBatchSize)
            )) {
              applied = (await replay(operation)) || applied
            }
          }
          while (applied) {
            applied = false
            for (const operation of await operationLog.getUnapplied(
              ['waiting'],
              name
            )) {
              applied = (await replay(operation)) || applied
            }
          }
          await pluginManager.finishRebuild(name)
        })
      } catch (error) {
        pluginManager.requireRebuild(name)
        throw error
      }
      changed.add(name)
      for (const { operation, error } of failures) {
        events.dispatchEvent('broken', { detail: { operation, error } })
      }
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
     * 手元で生成した operation の body の、中身 (blob) の番号の書式を確かめる。受信した operation では確かめない
     * (後の版の書式の番号を持つ operation を、中身が取れないだけで適用できるようにするため)
     */
    function assertBlobIds({ plugin, type, body }: Operation) {
      const invalid = collectLazy(
        getPlugin(plugin).schema[type]!.body,
        body
      ).find((blob) => !isBlobId(blob))
      if (invalid !== undefined) {
        throw new Error(
          `the operation ${plugin}.${type} has an invalid blob ID: ${JSON.stringify(invalid)}`
        )
      }
    }

    /**
     * operation の関数 (`produce`) で operation を生成し、`user` を付けて記録して consume する。呼ばれた同じ tick で exclusive に入り、
     * operation の関数の呼び出しから記録と consume までを exclusive の 1 回の処理として行う
     * (他の処理のトランザクションの途中の状態を、operation の関数が読まないため)。
     * 失敗するか allow で拒否されたら、すべてロールバックして reject する
     * (拒否は `NotAllowedError`)。allow は各 operation の consume の直前に評価するので、同じ呼び出しの前の operation の結果を読める。
     * 版を引けない operation か、中身の番号の書式に合わない operation があれば、何も記録せずに reject する
     */
    async function operate(
      produce: () => Promise<Operation[]>,
      user: string | null
    ) {
      await exclusive(async (changed) => {
        const versioned = (await produce()).map(withVersion)
        versioned.forEach(assertBlobIds)
        const stampedOperations = await writer.transaction(async () => {
          const stampedOperations = await writer.recordLocal(versioned, user)
          for (const operation of stampedOperations) {
            if ((await consume(operation)) === 'ignored') {
              throw new NotAllowedError(operation)
            }
          }
          return stampedOperations
        })
        events.dispatchEvent('applied', {
          detail: { operations: stampedOperations, origin: 'local' },
        })
        for (const { plugin } of stampedOperations) {
          changed.add(plugin)
        }
      })
    }

    /**
     * 記録済みの operation の consume と、結果の状態 (applied か、allow で拒否されたら ignored) の書き換えを `atomically` の中で行う。
     * 例外なら変更は取り消され、失敗の状態 (`WaitingError` なら waiting、他は broken) を返す。失敗の状態は書かない (呼ぶ側が書く)
     */
    async function tryConsume(
      operation: StampedOperation,
      atomically: Atomically
    ): Promise<'applied' | 'ignored' | ConsumeFailure> {
      try {
        return await atomically(async () => {
          const result = await consume(operation)
          await writer.setStatus(operation.id, result)
          return result
        })
      } catch (error) {
        const status = error instanceof WaitingError ? 'waiting' : 'broken'
        return { status, operation, error }
      }
    }

    /**
     * operation を順に consume して状態を書き、まとめて 1 つのトランザクションで確定してから、起きた順に知らせる
     * (applied は 1 件ずつ `applied` を出してプラグインの名前を `changed` に足し、broken は `broken` を出す)。applied になった件数を返す。exclusive の中で呼ぶ。
     * - operation ごとに SAVEPOINT で包む (OPFS では、確定ごとの flush と書き込みが時間のほとんどを占めるため)
     * - consumer が `RebuildRequiredError` を投げたら、状態を変えずにプラグインの名前を `toRebuild` に足し、そのプラグインの残りの operation は適用しない
     * - 1 件の失敗でない理由 (容量の不足など) で確定できなければ、1 件ずつ確定し直す。1 件でも確定できなければ、その operation を broken にする
     */
    async function applyTogether(
      operations: readonly StampedOperation[],
      toRebuild: Set<string>,
      changed: Set<string>,
      origin: 'received' | 'dropped'
    ): Promise<number> {
      let results: (
        | { status: 'applied'; operation: StampedOperation }
        | ConsumeFailure
      )[] = []
      const requested = new Set<string>()
      try {
        await writer.transaction(async (savepoint) => {
          for (const operation of operations) {
            if (requested.has(operation.plugin)) {
              continue
            }
            const result = await tryConsume(operation, savepoint)
            if (result === 'applied') {
              results.push({ status: result, operation })
            } else if (result !== 'ignored') {
              if (result.error instanceof RebuildRequiredError) {
                requested.add(operation.plugin)
                continue
              }
              await writer.setStatus(operation.id, result.status)
              results.push(result)
            }
          }
        })
      } catch (error) {
        const [operation, ...rest] = operations
        if (0 < rest.length) {
          let appliedCount = 0
          for (const operation of operations) {
            if (!toRebuild.has(operation.plugin)) {
              appliedCount += await applyTogether(
                [operation],
                toRebuild,
                changed,
                origin
              )
            }
          }
          return appliedCount
        }
        await writer.transaction(() =>
          writer.setStatus(operation!.id, 'broken')
        )
        results = [{ status: 'broken', operation: operation!, error }]
      }
      for (const name of requested) {
        toRebuild.add(name)
      }
      let appliedCount = 0
      for (const result of results) {
        const { status, operation } = result
        if (status === 'applied') {
          appliedCount++
          changed.add(operation.plugin)
          events.dispatchEvent('applied', {
            detail: { operations: [operation], origin },
          })
        } else if (status === 'broken') {
          events.dispatchEvent('broken', {
            detail: { operation, error: result.error },
          })
        }
      }
      return appliedCount
    }

    /**
     * 受信した (か再試行する) operation を順に適用し、consumer が求めたプラグインの作り直しを行う。
     * applied になった件数 (作り直しも 1 件と数える) を返す。exclusive の中で呼ぶ
     */
    async function applyAll(
      operations: readonly StampedOperation[],
      changed: Set<string>,
      origin: 'received' | 'dropped' = 'received'
    ) {
      if (operations.length <= 0) {
        return 0
      }
      const toRebuild = new Set<string>()
      const appliedCount = await applyTogether(
        operations,
        toRebuild,
        changed,
        origin
      )
      for (const name of toRebuild) {
        await rebuild(name, false, changed)
      }
      return appliedCount + toRebuild.size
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
      return exclusive(async () => {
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

    /** プラグインの core の関数を、1 回の呼び出しごとに exclusive の中で行う関数にする */
    function exposeCore(plugin: LoadedPlugin<any>) {
      const core = plugin.core as {
        [fn in string]: (...args: any[]) => unknown
      }
      return Object.fromEntries(
        Object.keys(core).map((fn) => [
          fn,
          async (...args: any[]) =>
            await exclusive(async () => await core[fn]!(...args)),
        ])
      )
    }

    /**
     * プラグインの operator の面。operator は、呼んだ時点の `userOf()` を付けて operation を記録して consume する
     * (前の処理を待つ間にユーザが切り替わっても、呼んだ時点のユーザで記録する。can と同じ)
     */
    function createOperators(
      plugin: LoadedPlugin<any>,
      userOf: () => string | null
    ) {
      return Object.fromEntries(
        Object.entries(plugin.operation).map(([type, operationFn]) => [
          type,
          async (...args: any[]) => {
            await operate(() => operationFn(...args), userOf())
          },
        ])
      )
    }

    /**
     * 条件の木 `tree` に一致する検索の対象のレコード (searchable に登録された行) を、(作成時刻, ID, source) の新しい順に `page` の分だけ返す
     * (`client-core/src/search.ts` の `runSearch`)。遅い要素 (全文索引で引けない `contains`) は区切って集め、区切りごとに列 (exclusive) を譲る。
     * 葉の解決・集合・最後の SELECT は同じ世代 (間に変化の無い状態) で行い、変化があれば集め直す。`signal` が中止されたら、次の区切りの前で reject する。
     * 葉の名前のプラグインか提供者を読み込んでいないか、その `query` に関数が無ければ、その葉は何にも一致せず `unresolved` に入る。
     * searchable の提供者を読み込んでいなければ失敗する
     */
    async function search(
      tree: SearchTree,
      page: SearchPage,
      signal?: AbortSignal
    ): Promise<SearchResult> {
      if (
        pluginManager.getIndexByName(searchableIndexDef.name)?.table !==
        searchableIndexDef.table
      ) {
        throw new Error(
          `cannot search: index ${searchableIndexDef.name} is not loaded`
        )
      }
      return await runSearch(
        {
          sqlStore,
          lookup({ kind, name }) {
            const target =
              kind === 'plugin'
                ? pluginManager.getPluginByName(name)
                : pluginManager.getIndexByName(name)
            const readable = pluginManager.getQueryReadableTables(kind, name)
            return target === undefined || readable === undefined
              ? undefined
              : { query: target.query, readable }
          },
          exclusive: (fn) => exclusive(() => fn()),
          generation: () => generation,
        },
        tree,
        page,
        signal
      )
    }

    return {
      addEventListener: events.addEventListener,
      /**
       * 読み込んだプラグインの公開面 (operator / can / core) を返す。operator は operation をログに記録して consume する。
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
              operator: createOperators(plugin, () => currentUser.get()),
              can: Object.fromEntries(
                Object.entries(plugin.operation).map(([type, operationFn]) => [
                  type,
                  (...args: any[]) => can(() => operationFn(...args)),
                ])
              ),
              core: exposeCore(plugin),
            },
          ])
        ) as { [key in keyof Plugins]: ExposedFace<Plugins[key]> }
      },
      /**
       * ログイン中のユーザの代わりに `user` を付けて記録する operator の面を返す (内部の口)。
       * 公開面とハンドルには出さず、本体のログイン (`workspace.ts` が builtin-user の `login` に渡す `register`) だけが使う。
       * client-core の lint が `workspace.ts` の外での参照を禁じる。`user` は記録の検査 (null か規則に合う handle) を受ける
       */
      operateAs<const Plugins extends { [key in string]: LoadedPlugin<any> }>(
        plugins: Plugins,
        user: string | null
      ) {
        return Object.fromEntries(
          Object.entries(plugins).map(([key, plugin]) => [
            key,
            createOperators(plugin, () => user),
          ])
        ) as { [key in keyof Plugins]: ExposedFace<Plugins[key]>['operator'] }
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
        // 途中で失敗しても、それより前にコミットした周の分を知らせる (exclusive が知らせる)
        return await exclusive(async (changed) => {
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
      },
      /**
       * 投函口から取り出した投函を照らし合わせ (`checkDrop`)、取り込めるものの operation を、`applyReceived` と同じく記録して適用する。
       * 照らし合わせと記録・適用を 1 回の exclusive の中で行う (照らし合わせのあとで送り手の取り消しが適用される隙間を作らない)。
       * applied になった operation は `applied` を `origin: 'dropped'` で出す (operationSync が ally に配る)。
       * 投函ごとの照らし合わせの結果を、受け取った順に返す (保留と捨てたものの扱いは呼ぶ側が決める)
       */
      async applyDropped(
        drops: readonly DroppedEntry[]
      ): Promise<DropOutcome[]> {
        return await exclusive(async (changed) => {
          const senderCore = getPlugin('sender').core as {
            getSender(senderId: string): Promise<SenderView | null>
          }
          const isSendable = (plugin: string, type: string) =>
            pluginManager.getPluginByName(plugin)?.sendable.includes(type) ??
            false
          const outcomes: DropOutcome[] = []
          const accepted: StampedOperation[] = []
          for (const drop of drops) {
            const checked = checkDrop(drop, {
              sender: await senderCore.getSender(drop.dropperId),
              isSendable,
            })
            if (checked.result === 'accepted') {
              accepted.push(...checked.operations)
              outcomes.push({ result: 'accepted' })
            } else {
              outcomes.push(checked)
            }
          }
          const loadedPlugins = new Set(pluginManager.getPluginNames())
          const { recorded, conflicts } = await writer.transaction(() =>
            writer.recordReceived(accepted, loadedPlugins)
          )
          for (const conflict of conflicts) {
            events.dispatchEvent('seqConflict', { detail: conflict })
          }
          if (0 < (await applyAll(recorded, changed, 'dropped'))) {
            await retry(['waiting'], changed)
          }
          return outcomes
        })
      },
      /** waiting と broken の operation を (lamport, id) の順に再試行する (起動時など)。作り直しを待つプラグインは、その前に作り直す */
      async retryUnapplied() {
        await exclusive((changed) => retry(['waiting', 'broken'], changed))
      },
      /**
       * 読む関数 `fn` をすぐに 1 回実行し、結果を `next` に (例外か reject なら `error` に) 渡す。その後、依存に当たる `changed` が出るたびに実行し直す。
       * 止める関数を返す。実行し直しの振る舞いは `watch.ts` の `watchReads` (画面の側の `watch` と共通)。
       * - `fn` は追跡用の面 (`plugins` のキーごとに `core` だけを持つ) を受け取る。その core の関数は公開面の core と同じく、
       *   1 回の呼び出しごとに operation の記録・適用・判定と同じ列で順に読み、Promise を返す
       * - 2 つ目の引数の `search` は、この `search` と同じ検索 (依存は読み込んだすべてのプラグイン)
       *
       * 読む関数全体を 1 つの exclusive に入れない (中で公開面の core を呼ぶと止まるため)。間に挟まる書き込みは `changed` を出すので、実行し直しで揃う
       */
      watch<const Plugins extends { [key in string]: LoadedPlugin<any> }, T>(
        plugins: Plugins,
        fn: (p: TrackedFace<Plugins>, search: WatchSearch) => Promisable<T>,
        receivers: WatchReceivers<T>
      ): () => void {
        const byName = new Map(
          Object.values(plugins).map((plugin) => [plugin.name, plugin])
        )
        return watchReads(
          {
            async callCore(name, coreFn, args) {
              const core = byName.get(name)!.core as {
                [fn in string]: (...args: unknown[]) => unknown
              }
              return await exclusive(async () => await core[coreFn]!(...args))
            },
            getDependencies: (name) => pluginManager.getDependencies(name),
            search,
            getPluginNames: () => pluginManager.getPluginNames(),
            subscribeChanged(listener) {
              const { abort } = events.addEventListener(
                'changed',
                ({ detail }) => listener(detail.plugins)
              )
              return abort
            },
          },
          Object.fromEntries(
            Object.entries(plugins).map(([key, plugin]) => [
              key,
              { name: plugin.name, coreFns: Object.keys(plugin.core) },
            ])
          ),
          fn,
          receivers
        )
      },
      search,
      /**
       * 読むだけの処理を、operation の記録・適用・判定と同じ列で行う (公開面の core と同じ条件で、プラグインの表を直接読むため。中身の口が使う)。
       * 待っている作り直しを先に片付けるので、作り直しの途中の表は見えない。片付けに失敗したら、処理を行わずに reject する
       */
      inSequence<T>(fn: () => Promise<T>): Promise<T> {
        return exclusive(() => fn())
      },
    }
  },
})

export const initPluginRuntime = pluginRuntimeI.register({
  createInternal({}) {},
})
