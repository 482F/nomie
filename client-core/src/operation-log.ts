import * as di from '@my/util/di/injectable.ts'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { raw, sqlStoreI, type SqlStore } from '@my/util/sql-store/interface.ts'
import { assertValidUser } from './handle.ts'
import { reconcileFormats, type DbOpenMode } from './db-format.ts'
import { internalOwners, operationsTableName } from './internal-tables.ts'
import { WorkspaceClosedError } from './errors.ts'
import type {
  Operation,
  OperationBody,
  StampedOperation,
} from './plugin/type.ts'

/**
 * プラグインと actor ごとに、1 から欠けずに持っている `seq` の最大値。
 * `seq` 1 を持っていない actor は含めない (0 とみなす)。
 */
export type Summary = { [plugin: string]: { [actor: string]: number } }

/** 差分の要求。相手 (要求した側) のプラグインの一覧と summary */
export type OperationsAfterRequest = { plugins: string[]; summary: Summary }

/** 差分の応答。`hasMore` が真なら、返した operation を反映した summary で再び求めると続きが返る */
export type OperationsAfterResponse = {
  operations: StampedOperation[]
  hasMore: boolean
}

type OperationRow = {
  id: string
  plugin: string
  actor: string
  seq: number
  lamport: number
  type: string
  version: number
  user: string | null
  body: string
  status: OperationStatus
}

/**
 * ログの operation の状態。applied と ignored は適用済み、waiting と broken は未適用。
 * - applied: 適用した
 * - ignored: allow で拒否した (状態を変えずに適用済みとする)
 * - waiting: 参照先が未着 (`WaitingError`)。新しい operation を適用できたら再試行する
 * - broken: それ以外の失敗。明示的な再試行 (起動時など) だけで再試行する
 */
export type OperationStatus = 'applied' | 'ignored' | 'waiting' | 'broken'

/** 渡した処理の変更を、すべて残すか、reject したらすべて取り消して同じ失敗を返す関数 */
export type Atomically = <T>(fn: () => Promise<T>) => Promise<T>

/** 未適用の状態 */
export type UnappliedStatus = Extract<OperationStatus, 'waiting' | 'broken'>

export const defaultDiffLimit = 500

function fromRow(row: OperationRow): StampedOperation {
  return {
    id: row.id,
    plugin: row.plugin,
    actor: row.actor,
    seq: row.seq,
    lamport: row.lamport,
    type: row.type,
    version: row.version,
    user: row.user,
    body: JSON.parse(row.body) as OperationBody,
  }
}

/** 相手の summary から (plugin, actor) の値を取り出す。不正な値は 0 とみなす */
function seqInSummary(summary: Summary, plugin: string, actor: string) {
  if (typeof summary !== 'object' || summary === null) {
    return 0
  }
  const actors = Object.hasOwn(summary, plugin) ? summary[plugin] : undefined
  if (typeof actors !== 'object' || actors === null) {
    return 0
  }
  const seq = Object.hasOwn(actors, actor) ? actors[actor] : undefined
  return Number.isSafeInteger(seq) && 0 < seq! ? seq! : 0
}

/**
 * operation のログ。ワークスペース DB の `operations` テーブルに、手元で生成した operation と受信した operation を持つ。
 *
 * - ログに触る処理 (記録・consume・summary・差分) は `exclusive` の中で呼ぶ。
 *   トランザクションは接続全体にかかるので、並行に走らせると別の処理の書き込みが同じトランザクションに入る
 * - 各メソッドは自身では `exclusive` に入らない (入れ子にすると止まる)
 * - 書く手段 (記録・状態の書き換え・トランザクション) は `takeWriter` で 1 回だけ取り出せる。
 *   インスタンスに残るのは読む手段 (summary、差分、未適用の一覧、状態) と `exclusive`
 * - actorId はワークスペース DB に保存せず、初期化の引数で受け取る
 * - 手元で生成した operation の user は、記録を頼む側 (plugin-runtime) が渡す値。ログはログイン中のユーザを読まない
 */
/**
 * ログに、プラグインの operation が 1 件でもあるか。形式の照合 (`db-format.ts`) が、記録の無いプラグインの持ち主を作る前に、
 * 照合のトランザクションの store で確かめる (ログの列の知識をこの module に閉じる)
 */
export async function hasOperations(
  store: SqlStore,
  plugin: string
): Promise<boolean> {
  const rows = await store.sql`
    SELECT 1 AS found FROM ${raw(operationsTableName)} WHERE plugin = ${plugin} LIMIT 1
  `.fetch()
  return 0 < rows.length
}

/**
 * ログに、プラグインの operation のうち、`versions` にある type でその版より小さい版のものか、`removed` の type のものがあるか。
 * 形式の照合 (`db-format.ts`) が、記録の違うプラグインを作り直す前に、照合のトランザクションの store で確かめる
 * (upcaster が無いので、作り直すとその operation は broken になる)
 */
export async function hasStaleOperations(
  store: SqlStore,
  plugin: string,
  {
    versions,
    removed,
  }: { versions: ReadonlyMap<string, number>; removed: readonly string[] }
): Promise<boolean> {
  const stale = [
    ...[...versions].map(([type, version]) => ({ type, version })),
    // 無くなった type は、どの版も古い
    ...removed.map((type) => ({ type, version: Number.MAX_SAFE_INTEGER })),
  ]
  if (stale.length <= 0) {
    return false
  }
  // (plugin, actor, seq) のユニーク索引で、プラグインの operation だけを読む
  const rows = await store.sql`
    SELECT 1 AS found FROM ${raw(operationsTableName)} AS o
    INNER JOIN json_each(${JSON.stringify(stale)}) AS s
      ON o.type = json_extract(s.value, '$.type')
      AND o.version < json_extract(s.value, '$.version')
    WHERE o.plugin = ${plugin}
    LIMIT 1
  `.fetch()
  return 0 < rows.length
}

export const operationLogI = di.defineInjectable({
  dependencies: { sqlStore: sqlStoreI },
  async adapt(
    { sqlStore },
    {
      actorId,
      diffLimit,
      mode,
    }: { actorId: string; mode: DbOpenMode; diffLimit: number }
  ) {
    // ワークスペース DB の内部の持ち主 (記録の表自身とログ) を照合する。作る経路でだけ作り、開く経路では作らない
    await reconcileFormats(sqlStore, internalOwners.workspace, { route: mode })

    // exclusive の列の末尾。決着しても reject しない
    let tail: Promise<unknown> = Promise.resolve()
    // close() の結果。閉じた後の exclusive は処理を始めない
    let closed: Promise<void> | undefined

    async function getSummary(plugins: readonly string[]): Promise<Summary> {
      const summary: Summary = Object.fromEntries(plugins.map((p) => [p, {}]))
      if (plugins.length <= 0) {
        return summary
      }
      // seq 1 を持つ (plugin, actor) について、次の seq が無い最小の seq が、1 から欠けずに続く最大の seq になる
      const rows = await sqlStore.sql`
        SELECT o.plugin, o.actor, MIN(o.seq) AS seq
        FROM operations AS o
        WHERE o.plugin IN ${[...plugins]}
          AND EXISTS (
            SELECT 1 FROM operations AS f
            WHERE f.plugin = o.plugin AND f.actor = o.actor AND f.seq = 1
          )
          AND NOT EXISTS (
            SELECT 1 FROM operations AS n
            WHERE n.plugin = o.plugin AND n.actor = o.actor AND n.seq = o.seq + 1
          )
        GROUP BY o.plugin, o.actor
      `.fetch<{ plugin: string; actor: string; seq: number }>()
      for (const { plugin, actor, seq } of rows) {
        summary[plugin]![actor] = seq
      }
      return summary
    }

    // ログを書く手段。takeWriter で 1 回だけ取り出せる
    const writer = {
      /**
       * fn をトランザクションの中で実行する。fn が reject したらロールバックする。
       * fn が受け取る `savepoint` は、渡した処理の変更だけを、reject したら取り消して同じ失敗を返す (トランザクションは続ける)。
       * 取り消せなかったら (容量の不足などで SQLite がトランザクションごと取り消していたときを含む)、fn がその後どうしても、
       * 渡した処理の失敗を原因に持つエラーで、トランザクション全体を失敗させる。
       * SAVEPOINT はトランザクションの外で使うとそれだけで確定するので、トランザクションの中でだけ渡す
       */
      transaction<T>(fn: (savepoint: Atomically) => Promise<T>): Promise<T> {
        return sqlStore.transaction(async () => {
          const undoFailures: Error[] = []
          const savepoint: Atomically = async (part) => {
            await sqlStore.sql`SAVEPOINT operation`.execute()
            try {
              const result = await part()
              await sqlStore.sql`RELEASE operation`.execute()
              return result
            } catch (error) {
              try {
                await sqlStore.sql`ROLLBACK TO operation`.execute()
                await sqlStore.sql`RELEASE operation`.execute()
              } catch {
                undoFailures.push(
                  new Error(
                    `the changes of a failed operation cannot be undone: ${error instanceof Error ? error.message : String(error)}`,
                    { cause: error }
                  )
                )
              }
              throw error
            }
          }
          // fn の失敗は、取り消せなかった後の文の失敗のことがあるので、元の失敗の方を先に見る
          const [settled] = await Promise.allSettled([fn(savepoint)])
          if (undoFailures[0]) {
            throw undoFailures[0]
          }
          if (settled.status === 'rejected') {
            throw settled.reason
          }
          return settled.value
        })
      },
      /**
       * 手元で生成した operation に付帯情報を付けて、applied として記録する。
       * `lamport` はログの最大値の次から生成した順に、`seq` は (plugin, 自分) ごとのログの最大値の次から付ける。
       * `version` は渡された値 (読み込んでいるスキーマの版) を、`user` は渡された値をすべての operation に付ける
       * (1 回の操作が生成した operation の user が食い違わないように)。
       * `user` が null か規則に合う handle でなければ、何も記録せずに例外を投げる。
       * 返す operation の body は、ログに保存した JSON を読み戻したもの
       */
      async recordLocal(
        operations: readonly (Operation & { version: number })[],
        user: string | null
      ): Promise<StampedOperation[]> {
        assertValidUser(user)
        const [{ maxLamport } = { maxLamport: 0 }] = await sqlStore.sql`
          SELECT COALESCE(MAX(lamport), 0) AS max_lamport FROM operations
        `.fetch<{ maxLamport: number }>()

        let lamport = maxLamport
        const seqs = new Map<string, number>()
        const stampedOperations: StampedOperation[] = []
        for (const { plugin, type, version, body } of operations) {
          let seq = seqs.get(plugin)
          if (seq === undefined) {
            const [{ maxSeq } = { maxSeq: 0 }] = await sqlStore.sql`
              SELECT COALESCE(MAX(seq), 0) AS max_seq FROM operations
              WHERE plugin = ${plugin} AND actor = ${actorId}
            `.fetch<{ maxSeq: number }>()
            seq = maxSeq
          }
          seq++
          lamport++
          seqs.set(plugin, seq)

          // body は 1 回だけ文字列にし、返す body はそれを読み戻したものにする。
          // 保存・手元の consume・配布の値の出所を 1 つにし、JSON で往復できない値を手元でも通さない
          const bodyJson = JSON.stringify(body)
          const stamped: StampedOperation = {
            id: uuidv7(),
            plugin,
            actor: actorId,
            seq,
            lamport,
            type,
            version,
            user,
            body: JSON.parse(bodyJson) as OperationBody,
          }
          await sqlStore.sql`
            INSERT INTO operations (id, plugin, actor, seq, lamport, type, version, user, body, status)
            VALUES (
              ${stamped.id}, ${plugin}, ${actorId}, ${seq}, ${lamport},
              ${type}, ${version}, ${user}, ${bodyJson}, 'applied'
            )
          `.execute()
          stampedOperations.push(stamped)
        }
        return stampedOperations
      },
      /**
       * 受信した operation を、waiting として受け取った順に記録し、新しく記録したもの (`recorded`) を返す。
       * 既にログにある `id` のもの (重複) と、`loadedPlugins` に無いプラグインのものは黙って記録しない。
       * (`plugin`, `actor`, `seq`) がログにある別の `id` の operation と重なるものは記録せず、
       * ログにある operation の `id` と組にして `conflicts` で返す (actorId の使い回しなど、起きないはずの状態)。
       * 外枠は検査済みであること (`core-format.ts` の `checkStampedOperation`)
       */
      async recordReceived(
        operations: readonly StampedOperation[],
        loadedPlugins: ReadonlySet<string>
      ): Promise<{
        recorded: StampedOperation[]
        conflicts: { operation: StampedOperation; existingId: string }[]
      }> {
        const recorded: StampedOperation[] = []
        const conflicts: { operation: StampedOperation; existingId: string }[] =
          []
        for (const operation of operations) {
          if (!loadedPlugins.has(operation.plugin)) {
            continue
          }
          // 受信した値の余分なプロパティは持ち込まない
          const { id, plugin, actor, seq, lamport, type, version, user, body } =
            operation
          const stamped: StampedOperation = {
            id,
            plugin,
            actor,
            seq,
            lamport,
            type,
            version,
            user,
            body,
          }
          const inserted = await sqlStore.sql`
            INSERT INTO operations (id, plugin, actor, seq, lamport, type, version, user, body, status)
            VALUES (
              ${id}, ${plugin}, ${actor}, ${seq}, ${lamport},
              ${type}, ${version}, ${user}, ${JSON.stringify(body)}, 'waiting'
            )
            ON CONFLICT DO NOTHING
            RETURNING id
          `.fetch<{ id: string }>()
          if (0 < inserted.length) {
            recorded.push(stamped)
            continue
          }
          // 記録できなかった: id が既にあれば重複、無ければ (plugin, actor, seq) の重なり
          const [duplicate] = await sqlStore.sql`
            SELECT id FROM operations WHERE id = ${id}
          `.fetch<{ id: string }>()
          if (duplicate) {
            continue
          }
          const [existing] = await sqlStore.sql`
            SELECT id FROM operations
            WHERE plugin = ${plugin} AND actor = ${actor} AND seq = ${seq}
          `.fetch<{ id: string }>()
          if (!existing) {
            throw new Error(`failed to record the operation ${id}`)
          }
          conflicts.push({ operation: stamped, existingId: existing.id })
        }
        return { recorded, conflicts }
      },
      /**
       * operation の状態を書き換える。適用済みにするときは consume と同じトランザクションの中で呼ぶ。
       * 変わらなければ行を書かない (試し直しても waiting のままの operation ごとに、OPFS へ書き込まないため)
       */
      async setStatus(id: string, status: OperationStatus) {
        await sqlStore.sql`
          UPDATE operations SET status = ${status}
          WHERE id = ${id} AND status <> ${status}
        `.execute()
      },
    }
    let writerTaken = false

    return {
      actorId,
      /**
       * ログを書く手段 (記録、状態の書き換え、トランザクション) を取り出す。ログごとに 1 回だけ取り出せ、2 回目は例外を投げる。
       * plugin-runtime が用意されるときに取り出すので、同じ scope の他の処理はログを書けない
       */
      takeWriter() {
        if (writerTaken) {
          throw new Error('the writer of the operation log is already taken')
        }
        writerTaken = true
        return writer
      },
      /**
       * ログに触る処理を 1 本の列で順に実行する。前の処理が失敗しても、次の処理は実行する。
       * `close()` の後は処理を始めずに `WorkspaceClosedError` で reject する
       */
      exclusive<T>(fn: () => Promise<T>): Promise<T> {
        if (closed) {
          return Promise.reject(new WorkspaceClosedError())
        }
        const result = tail.then(() => fn())
        tail = result.catch(() => {})
        return result
      },
      /**
       * ログを閉じる。呼ぶ前に `exclusive` に渡した処理は順に実行し、それらが終わったら resolve する。
       * 以後の `exclusive` は処理を始めずに失敗する (閉じたワークスペースの DB に、遅れた処理が触らないため)。
       * 2 回目以降は 1 回目と同じ Promise を返す。DB は閉じない (閉じるのは DB を開いた側)
       */
      close(): Promise<void> {
        closed ??= tail.then(() => {})
        return closed
      },
      /**
       * 未適用の operation のうち、状態が `statuses` のどれかのものを (`lamport`, `id`) の順に返す。
       * `plugin` を渡せば、そのプラグインのものだけを返す
       */
      async getUnapplied(
        statuses: readonly UnappliedStatus[] = ['waiting', 'broken'],
        plugin?: string
      ): Promise<StampedOperation[]> {
        if (statuses.length <= 0) {
          return []
        }
        const rows =
          plugin === undefined
            ? await sqlStore.sql`
                SELECT * FROM operations
                WHERE status IN ${[...statuses]}
                ORDER BY lamport, id
              `.fetch<OperationRow>()
            : await sqlStore.sql`
                SELECT * FROM operations
                WHERE status IN ${[...statuses]} AND plugin = ${plugin}
                ORDER BY lamport, id
              `.fetch<OperationRow>()
        return rows.map(fromRow)
      },
      /**
       * 適用していない operation (waiting・broken・ignored) のうち、`text` を含むものの body (JSON のテキスト) を返す。
       * プラグインが知らない type や版のものも含む (形を見ずに、テキストのまま探すため)
       */
      async getUnappliedBodies(text: string): Promise<string[]> {
        const rows = await sqlStore.sql`
          SELECT body FROM operations
          WHERE status <> 'applied' AND instr(body, ${text}) > 0
        `.fetch<{ body: string }>()
        return rows.map(({ body }) => body)
      },
      /**
       * プラグインのすべての operation (どの状態のものも) の id を、ログの順 (`lamport`, `id`) に返す。
       * 本体は `getOperations` で少しずつ読む (作り直しで、すべての本体を 1 度にメモリに載せない)
       */
      async getOperationIds(plugin: string): Promise<string[]> {
        const rows = await sqlStore.sql`
          SELECT id FROM operations WHERE plugin = ${plugin} ORDER BY lamport, id
        `.fetch<{ id: string }>()
        return rows.map(({ id }) => id)
      },
      /** id の operation を、渡した順に返す。ログに無い id は除く */
      async getOperations(ids: readonly string[]): Promise<StampedOperation[]> {
        if (ids.length <= 0) {
          return []
        }
        const rows = await sqlStore.sql`
          SELECT * FROM operations WHERE id IN ${[...ids]}
        `.fetch<OperationRow>()
        const byId = new Map(rows.map((row) => [row.id, row]))
        return ids.flatMap((id) => {
          const row = byId.get(id)
          return row === undefined ? [] : [fromRow(row)]
        })
      },
      /** operation の状態。ログに無ければ undefined */
      async getStatus(id: string): Promise<OperationStatus | undefined> {
        const [row] = await sqlStore.sql`
          SELECT status FROM operations WHERE id = ${id}
        `.fetch<{ status: OperationStatus }>()
        return row?.status
      },
      getSummary,
      /**
       * 相手が持っていない operation を、(`lamport`, `id`) の順に上限の件数まで返す。
       * 対象は、相手のプラグインの一覧と `loadedPlugins` の両方にあるプラグインの、
       * 自身が (plugin, actor) ごとに欠けずに持っている範囲のうち、相手の summary より `seq` が大きいもの。
       */
      async getOperationsAfter(
        request: OperationsAfterRequest,
        loadedPlugins: ReadonlySet<string>
      ): Promise<OperationsAfterResponse> {
        const plugins = [
          ...new Set(
            Array.isArray(request.plugins) ? request.plugins : []
          ).values(),
        ].filter((p) => typeof p === 'string' && loadedPlugins.has(p))
        const own = await getSummary(plugins)

        const ranges: {
          plugin: string
          actor: string
          from: number
          to: number
        }[] = []
        for (const plugin of plugins) {
          for (const [actor, to] of Object.entries(own[plugin] ?? {})) {
            const from = seqInSummary(request.summary, plugin, actor)
            if (from < to) {
              ranges.push({ plugin, actor, from, to })
            }
          }
        }
        if (ranges.length <= 0) {
          return { operations: [], hasMore: false }
        }

        const rows = await sqlStore.sql`
          SELECT o.* FROM json_each(${JSON.stringify(ranges)}) AS r
          INNER JOIN operations AS o
            ON o.plugin = json_extract(r.value, '$.plugin')
            AND o.actor = json_extract(r.value, '$.actor')
            AND json_extract(r.value, '$.from') < o.seq
            AND o.seq <= json_extract(r.value, '$.to')
          ORDER BY o.lamport, o.id
          LIMIT ${diffLimit + 1}
        `.fetch<OperationRow>()
        return {
          operations: rows.slice(0, diffLimit).map(fromRow),
          hasMore: diffLimit < rows.length,
        }
      },
    }
  },
})

/**
 * @param options.actorId この端末の actorId。アプリが端末固有の保存先に持ち、ワークスペース DB を新しく作ったら新しくする
 * @param options.mode ワークスペース DB を新しく作ったか、既存の DB を開いたか
 * @param options.diffLimit 差分の応答の上限の件数
 */
export const initOperationLog = operationLogI.register({
  createInternal(
    {},
    {
      actorId,
      mode,
      diffLimit = defaultDiffLimit,
    }: {
      actorId: string
      mode: DbOpenMode
      diffLimit?: number
    }
  ) {
    if (!Number.isSafeInteger(diffLimit) || diffLimit <= 0) {
      throw new Error(`invalid diffLimit: ${diffLimit}`)
    }
    return { actorId, mode, diffLimit }
  },
})
