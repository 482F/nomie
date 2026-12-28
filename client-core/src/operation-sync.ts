import * as di from '@my/util/di/injectable.ts'
import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import { formatSchemaPath, type ObjectSchema } from '@my/util/json/schema.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import {
  c2cCommunicatorI,
  type C2cConnection,
} from './communicator/interface.ts'
import {
  defaultResponseTimeoutMs,
  requestAlly,
  type Sender,
} from './communicator/request.ts'
import {
  coreFormatVersion,
  findMessageMismatch,
  messageSchemas,
  messageVersion,
  type Messages,
} from './core-format.ts'
import { operationLogI, type Summary } from './operation-log.ts'
import { pluginManagerI } from './plugin-manager.ts'
import { pluginRuntimeI } from './plugin-runtime.ts'

type Method = 'getPluginNames' | 'getOperationsAfter' | 'operate'

/** 接続中の ally ごとの状態 */
type Ally = {
  id: AllyId
  /** ally を通知した接続 (pinipi の updateAllies に添えられた値)。この ally への要求は、この接続から送る */
  connection: C2cConnection
  /** ally が読み込んでいるプラグインの一覧。問い合わせに失敗したか、版の違う ally なら undefined */
  plugins: Promise<ReadonlySet<string> | undefined>
  /** 応答の版が自身のコアの形式の版と違った (この ally とは同期しない) */
  incompatible: boolean
  /**
   * ally が外れた (removed) 印。外れた ally には送らない (`request` が送る直前に確かめる)。
   * 応答待ちの打ち切りには使わない (ally が抜けたときと自身の接続が終わったときは、pinipi が応答待ちを終える)
   */
  abortController: AbortController
  /** この ally への送信の列の末尾 */
  sendTail: Promise<void>
}

/** summary を通信の形 (組の配列) にする */
function toSummaryEntries(
  summary: Summary
): Messages['getOperationsAfter']['request']['summary'] {
  return Object.entries(summary).flatMap(([plugin, actors]) =>
    Object.entries(actors).map(([actor, seq]) => ({ plugin, actor, seq }))
  )
}

/** 受け取った組の配列を summary にする。同じ (plugin, actor) の組が複数あれば、最も小さい seq を使う (多めに返すだけで済む) */
function fromSummaryEntries(
  entries: Messages['getOperationsAfter']['request']['summary']
): Summary {
  const summary = new Map<string, Map<string, number>>()
  for (const { plugin, actor, seq } of entries) {
    let actors = summary.get(plugin)
    if (!actors) {
      actors = new Map()
      summary.set(plugin, actors)
    }
    actors.set(actor, Math.min(seq, actors.get(actor) ?? seq))
  }
  // Map を経由するので、`__proto__` などの名前も自身のプロパティになる
  return Object.fromEntries(
    [...summary].map(([plugin, actors]) => [plugin, Object.fromEntries(actors)])
  )
}

/** 版が一致した要求の形を検査する。合わなければ例外を投げ、要求した側への応答を失敗にする */
function assertRequest<S extends ObjectSchema>(
  method: Method,
  schema: S,
  request: unknown
): asserts request is S extends ObjectSchema<infer T> ? T : never {
  const mismatch = findMessageMismatch(schema, request)
  if (mismatch) {
    throw new Error(
      `invalid ${method} request at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
    )
  }
}

/**
 * 同じワークスペースの端末間で operation を同期する (composition root)。
 *
 * - c2c の受信ハンドラ (`getPluginNames` / `getOperationsAfter` / `operate`) を登録する
 * - ally を検知したら、プラグインの一覧を問い合わせ、持っていない operation を取り寄せる (1 台ずつ順に)
 * - 手元の operator が operation を記録して適用したら (`applied` の `origin: 'local'`)、そのプラグインを読み込んでいる ally に送る。
 *   投函口から取り込んで適用したもの (`origin: 'dropped'`) も同じく送る
 * - 受信した operation に欠番があれば、接続中の ally から取り寄せる。送り手の actor の欠番は、
 *   この接続で取り寄せても埋まらなかったものなら取り寄せ直さない (change sender の Decision 11)
 *
 * メッセージは最上位にコアの形式の版 `version` を持つ。受信したメッセージは、版、形の順に検査してから使う。
 * - 応答の版が違う ally とは、接続している間は同期せず、`incompatibleAlly` を 1 回だけ発行する
 * - 要求の版が違えば中身を使わずに返す (相手は応答の版で気付く)
 * - 版が一致して形が合わなければ、要求なら失敗を応答し、応答ならそのやりとりの失敗 (`failed`) にする
 *
 * 接続・ログイン・再接続はアプリが行う。ally の検知を取りこぼさないよう、接続より前に作る。
 * プラグインは接続より前に読み込んでおく。
 *
 * 同期は、アプリが接続ごとに許す (`allowSync`) まで始めない。許す前は、検知した ally を記録するだけで問い合わせも取り寄せも送らず、
 * 自身の operation も配布せず、ally からの配布はログに書かずに成功を応答する (許したあとの取り寄せが取り戻す)。
 * 読むだけの要求 (`getPluginNames` / `getOperationsAfter`) には、許す前でも応答する。自身の接続が終わったら、許していない状態に戻る
 */
export const operationSyncI = di.defineInjectable({
  dependencies: {
    c2cCommunicator: c2cCommunicatorI,
    pluginManager: pluginManagerI,
    operationLog: operationLogI,
    pluginRuntime: pluginRuntimeI,
  },
  adapt(
    { c2cCommunicator: c2c, pluginManager, operationLog, pluginRuntime },
    { responseTimeoutMs }: { responseTimeoutMs: number }
  ) {
    const events = createTypedEventTarget<{
      /** ally とのやりとりに失敗した (再送はしない。取り逃しは欠番の検知か次の接続で取り戻す) */
      failed: {
        allyId: AllyId
        method: Method
        error: unknown
      }
      /**
       * ally の応答のコアの形式の版が自身と違うので、その ally とは接続している間は同期しない。接続ごとに 1 回だけ発行する。
       * `version` は受け取った値のまま (無ければ undefined)
       */
      incompatibleAlly: { allyId: AllyId; version: unknown }
    }>()

    const allies = new Map<AllyId, Ally>()

    // 同期を許したか。自身の接続が終わったら戻す
    let allowed = false
    // 許す前に検知した ally (検知した順)。許したら、この順に同期を始める
    const pendingAllies: { allyId: AllyId; connection: C2cConnection }[] = []

    function loadedPlugins() {
      return new Set(pluginManager.getPluginNames())
    }

    function markIncompatible(ally: Ally, version: unknown) {
      if (ally.incompatible) {
        return
      }
      ally.incompatible = true
      events.dispatchEvent('incompatibleAlly', {
        detail: { allyId: ally.id, version },
      })
    }

    /**
     * ally に 1 件の RPC を送り (`requestAlly`)、その ally の結果を `check` に通して返す。
     * 失敗 (`check` の例外を含む) は `failed` で通知して reject する。外れた ally には送らずに reject する (`failed` は出さない)
     */
    async function request<T>(
      ally: Ally,
      method: Method,
      call: (sender: Sender) => Promise<{
        responses: { [allyId in AllyId]: unknown }
      }>,
      check: (value: unknown) => T
    ): Promise<T> {
      // 外れた ally には送らない。確かめてから送るまでに await を挟まない。
      // 送る前に止めるだけで、やりとりの失敗ではないので failed は出さない。
      // 要るのは、接続が続いたまま ally だけが外れた場合 (pinipi は要求を reject せず、サーバに届いて失敗の応答になり、failed が出る)。
      // 接続し直す場合は、要求は ally を通知した接続から送るので、前の接続の ally の要求が新しい接続に届くことは無く、
      // ここで止めなくても pinipi が SessionEndedError で reject する
      if (ally.abortController.signal.aborted) {
        throw new Error('the ally was removed')
      }
      try {
        return check(await requestAlly(ally, call, responseTimeoutMs))
      } catch (error) {
        events.dispatchEvent('failed', {
          detail: { allyId: ally.id, method, error },
        })
        throw error
      }
    }

    /**
     * 応答のメッセージの版と形を確かめる。版が違えば ally を版の違う ally にして undefined を返し、
     * 版が一致して形が合わなければ例外を投げる
     */
    function checkResponse<S extends ObjectSchema>(
      ally: Ally,
      method: Method,
      schema: S
    ) {
      return (
        value: unknown
      ): (S extends ObjectSchema<infer T> ? T : never) | undefined => {
        const version = messageVersion(value)
        if (version !== coreFormatVersion) {
          markIncompatible(ally, version)
          return undefined
        }
        const mismatch = findMessageMismatch(schema, value)
        if (mismatch) {
          throw new Error(
            `invalid ${method} response at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
          )
        }
        return value as S extends ObjectSchema<infer T> ? T : never
      }
    }

    // 取り寄せの列 (1 台ずつ順に取り寄せる)
    const fetchQueue: AllyId[] = []
    let fetching = false

    /** (plugin, actor) の欠番。`have` は 1 から欠けずに持っている最大の seq */
    type Gap = { plugin: string; actor: string; have: number }
    const gapKey = ({ plugin, actor, have }: Gap) =>
      JSON.stringify([plugin, actor, have])
    // 送り手の actor の欠番のうち、この接続の間に取り寄せても埋まらなかったもの。接続し直すと忘れる (change sender の Decision 11)
    const unfillableGaps = new Set<string>()
    // 今の取り寄せの周で確かめる送り手の欠番と、その周に失敗した取り寄せがあったか
    let gapRound: { gaps: Map<string, Gap>; failed: boolean } | undefined

    /** 送り手の一覧にある actor (sender を読み込んでいなければ空) */
    async function readSenderActors(): Promise<Set<string>> {
      const sender = pluginManager.getPluginByName('sender')
      if (!sender) {
        return new Set()
      }
      const core = sender.core as {
        listSenders(): Promise<{ actor: string | null }[]>
      }
      const senders = await operationLog.exclusive(() => core.listSenders())
      return new Set(
        senders.flatMap(({ actor }) => (actor === null ? [] : [actor]))
      )
    }

    /** 取り寄せの周が失敗なく終わったら、まだ埋まらない送り手の欠番を覚える */
    async function settleGapRound(round: {
      gaps: Map<string, Gap>
      failed: boolean
    }) {
      if (round.failed || round.gaps.size <= 0) {
        return
      }
      const gaps = [...round.gaps.values()]
      const summary = await operationLog.exclusive(() =>
        operationLog.getSummary([...new Set(gaps.map(({ plugin }) => plugin))])
      )
      for (const gap of gaps) {
        if ((summary[gap.plugin]?.[gap.actor] ?? 0) === gap.have) {
          unfillableGaps.add(gapKey(gap))
        }
      }
    }

    function enqueueFetch(allyId: AllyId) {
      if (fetchQueue.includes(allyId)) {
        return
      }
      fetchQueue.push(allyId)
      if (!fetching) {
        void runFetchQueue()
      }
    }

    async function runFetchQueue() {
      fetching = true
      try {
        for (
          let allyId = fetchQueue.shift();
          allyId !== undefined;
          allyId = fetchQueue.shift()
        ) {
          const ally = allies.get(allyId)
          if (!ally) {
            continue
          }
          // 失敗したらその ally からの取り寄せをやめる (failed で通知済み)
          await fetchFrom(ally).catch(() => {
            if (gapRound) {
              gapRound.failed = true
            }
          })
        }
      } finally {
        fetching = false
      }
      const round = gapRound
      gapRound = undefined
      if (round) {
        await settleGapRound(round)
      }
    }

    /**
     * 自身の summary を送って、ally から持っていない operation を取り寄せる。続きがあれば繰り返す。
     * 応答の版が違えば (版の違う ally なら) そこで止める
     */
    async function fetchFrom(ally: Ally) {
      for (;;) {
        // 外れた ally には request が送らない
        if (ally.incompatible) {
          return
        }
        const plugins = pluginManager.getPluginNames()
        const summary = await operationLog.exclusive(() =>
          operationLog.getSummary(plugins)
        )
        const response = await request(
          ally,
          'getOperationsAfter',
          (sender) =>
            sender.getOperationsAfter({
              version: coreFormatVersion,
              plugins,
              summary: toSummaryEntries(summary),
            }),
          checkResponse(
            ally,
            'getOperationsAfter',
            messageSchemas.getOperationsAfter.response
          )
        )
        if (!response) {
          return
        }
        const { operations, hasMore } = response
        const recorded = await pluginRuntime.applyReceived(operations)
        // 新しいものが無ければ summary が進まないので、続きを求めない (無限に繰り返さない)
        if (!hasMore || recorded.length <= 0) {
          return
        }
      }
    }

    /**
     * 受信した operation を適用し、欠番があれば接続中の ally から取り寄せる。
     * 欠番は新しく記録した operation で見る (外枠の不正な値の seq で取り寄せを起こさない)
     */
    async function receive(operations: readonly unknown[]) {
      const recorded = await pluginRuntime.applyReceived(operations)
      if (recorded.length <= 0) {
        return
      }
      const summary = await operationLog.exclusive(() =>
        operationLog.getSummary([...new Set(recorded.map((o) => o.plugin))])
      )
      const gaps = new Map<string, Gap>()
      for (const { plugin, actor, seq } of recorded) {
        const have = summary[plugin]?.[actor] ?? 0
        if (have < seq) {
          const gap = { plugin, actor, have }
          gaps.set(gapKey(gap), gap)
        }
      }
      if (gaps.size <= 0) {
        return
      }
      // 送り手の欠番のうち、この接続で取り寄せても埋まらなかったものでは、取り寄せ直さない
      // (送り手の欠番は、投函が期限で消えると、どの ally も持たないことがある)
      const senderActors = await readSenderActors()
      const senderGaps = [...gaps.values()].filter(({ actor }) =>
        senderActors.has(actor)
      )
      if (
        senderGaps.length === gaps.size &&
        senderGaps.every((gap) => unfillableGaps.has(gapKey(gap)))
      ) {
        return
      }
      if (0 < senderGaps.length) {
        gapRound ??= { gaps: new Map(), failed: false }
        for (const gap of senderGaps) {
          gapRound.gaps.set(gapKey(gap), gap)
        }
      }
      for (const allyId of allies.keys()) {
        enqueueFetch(allyId)
      }
    }

    /**
     * ally への送信の列に入れる。プラグインの一覧の応答を待ち、読み込んでいるプラグインの分だけ送る。
     * 版の違う ally には送らない (外れた ally には request が送らない)
     */
    function enqueueSend(
      ally: Ally,
      operations: Messages['operate']['request']['operations']
    ) {
      ally.sendTail = ally.sendTail.then(async () => {
        const plugins = await ally.plugins
        if (!plugins || ally.incompatible) {
          return
        }
        const targets = operations.filter(({ plugin }) => plugins.has(plugin))
        if (targets.length <= 0) {
          return
        }
        // 失敗は failed で通知済み。再送しない。応答は中身を運ばない (null) ので検査しない
        await request(
          ally,
          'operate',
          (sender) =>
            sender.operate({ version: coreFormatVersion, operations: targets }),
          () => null
        ).catch(() => {})
      })
    }

    function addAlly(allyId: AllyId, connection: C2cConnection) {
      removeAlly(allyId)
      const ally: Ally = {
        id: allyId,
        connection,
        plugins: Promise.resolve(undefined),
        incompatible: false,
        abortController: new AbortController(),
        sendTail: Promise.resolve(),
      }
      ally.plugins = request(
        ally,
        'getPluginNames',
        (sender) => sender.getPluginNames(),
        checkResponse(
          ally,
          'getPluginNames',
          messageSchemas.getPluginNames.response
        )
      ).then(
        (response) => (response ? new Set(response.plugins) : undefined),
        () => undefined
      )
      allies.set(allyId, ally)
      enqueueFetch(allyId)
    }

    function removeAlly(allyId: AllyId) {
      const ally = allies.get(allyId)
      if (!ally) {
        return
      }
      allies.delete(allyId)
      ally.abortController.abort()
      const i = fetchQueue.indexOf(allyId)
      if (0 <= i) {
        fetchQueue.splice(i, 1)
      }
    }

    // 受信した要求は型のとおりとは限らないので、unknown として版と形を検査してから使う
    c2c.handle({
      getPluginNames() {
        return {
          version: coreFormatVersion,
          plugins: pluginManager.getPluginNames(),
        }
      },
      async getOperationsAfter(_, received) {
        const request: unknown = received
        if (messageVersion(request) !== coreFormatVersion) {
          // 版の違う要求には operation を返さない。相手は応答の版で気付く
          return { version: coreFormatVersion, operations: [], hasMore: false }
        }
        assertRequest(
          'getOperationsAfter',
          messageSchemas.getOperationsAfter.request,
          request
        )
        const loaded = loadedPlugins()
        const { operations, hasMore } = await operationLog.exclusive(() =>
          operationLog.getOperationsAfter(
            {
              plugins: request.plugins,
              summary: fromSummaryEntries(request.summary),
            },
            loaded
          )
        )
        return { version: coreFormatVersion, operations, hasMore }
      },
      async operate(_, received) {
        const request: unknown = received
        if (messageVersion(request) !== coreFormatVersion) {
          // 版の違う配布は記録しない
          return null
        }
        assertRequest('operate', messageSchemas.operate.request, request)
        if (!allowed) {
          // 許す前の配布はログに書かない (許したあとの取り寄せが取り戻す)
          return null
        }
        await receive(request.operations)
        return null
      },
    })

    // 自身の接続が終わったときも、pinipi が disconnect より前に、すべての ally の removed を通知する
    c2c.addEventListener('updateAllies', ({ detail }) => {
      for (const { type, allyId, connection } of detail) {
        switch (type) {
          case 'added': {
            if (allowed) {
              addAlly(allyId, connection)
            } else if (!pendingAllies.some((p) => p.allyId === allyId)) {
              pendingAllies.push({ allyId, connection })
            }
            break
          }
          case 'removed': {
            const i = pendingAllies.findIndex((p) => p.allyId === allyId)
            if (0 <= i) {
              pendingAllies.splice(i, 1)
            }
            removeAlly(allyId)
            break
          }
          default: {
            const neverType: never = type
            throw new Error(`invalid type: ${neverType}`)
          }
        }
      }
    })
    c2c.addEventListener('disconnect', () => {
      // 次の接続では、アプリが改めて許す
      allowed = false
      pendingAllies.length = 0
      unfillableGaps.clear()
      gapRound = undefined
    })
    pluginRuntime.addEventListener('applied', ({ detail }) => {
      // 受信した operation は配り直さない (送った端末か、取り寄せで届く)。
      // 投函から取り込んだものは配る (投函を取り込めない ally に、次に ally を検知するまで届かないため)
      if (detail.origin === 'received') {
        return
      }
      for (const ally of allies.values()) {
        enqueueSend(ally, detail.operations)
      }
    })

    return {
      addEventListener: events.addEventListener,
      /**
       * 今の接続で同期を許す。許す前に検知した ally の問い合わせと取り寄せを、検知した順に始める。
       * 接続していないときと、既に許したときは何もしない (許した印を次の接続に残さない)
       */
      allowSync(): void {
        if (!c2c.connected || allowed) {
          return
        }
        allowed = true
        for (const { allyId, connection } of pendingAllies.splice(0)) {
          addAlly(allyId, connection)
        }
      },
    }
  },
})

/**
 * @param options.responseTimeoutMs ally の応答を待つ時間の上限
 */
export const initOperationSync = operationSyncI.register({
  createInternal(
    {},
    {
      responseTimeoutMs = defaultResponseTimeoutMs,
    }: { responseTimeoutMs?: number } = {}
  ) {
    return { responseTimeoutMs }
  },
})
