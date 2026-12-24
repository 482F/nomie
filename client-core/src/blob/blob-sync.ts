import {
  findMismatch,
  formatSchemaPath,
  type ObjectSchema,
} from '@my/util/json/schema.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import type {
  c2cCommunicatorI,
  C2cConnection,
} from '../communicator/interface.ts'
import { requestAlly, type Sender } from '../communicator/request.ts'
import { messageVersion } from '../core-format.ts'
import { StorageFullError } from '../errors.ts'
import type { BlobDevice, FetchSource, FetchStep } from './blob-device.ts'
import {
  blobFormatVersion,
  blobMessageSchemas,
  heldBlobsLimit,
  manifestPartSize,
  type BlobMessages,
  type BlobMethod,
} from './blob-format.ts'
import { blobIdOf, isBlobId, parseManifest } from './blob-id.ts'
import type { BlobOptions } from './blob-options.ts'
import type { BlobStore } from './blob-store.ts'
import type { BlobState } from './type.ts'

type C2cCommunicator = ExtractAnnotatedPropTypes<
  typeof c2cCommunicatorI
>['instance']

/** 接続中の ally ごとの状態 */
type Ally = {
  id: AllyId
  /** ally を通知した接続。この ally への要求は、この接続から送る */
  connection: C2cConnection
  /** 渡せるかを聞いた答え。番号ごとに、従量制でも渡してほしいか (`allowMetered`) を付けて聞いた値の別に持つ */
  answers: Map<string, { [allowMetered in 'metered' | 'unmetered']?: boolean }>
  /** 答えを捨てるたびに増える (聞いている間に捨てられた「渡せない」を、答えとして残さないため) */
  generation: number
  /** 壊れたかたまりか manifest を返した中身。接続している間は取らない */
  broken: Set<string>
  /** 通信の版が違う。接続している間は聞かない */
  incompatible: boolean
  asking: boolean
  /** 次に失敗したときに待つ時間 */
  retryMs: number
  /** 失敗したので待っている (立っている間は使わない) */
  retryTimer: ReturnType<typeof setTimeout> | undefined
  removed: boolean
}

/** 取っている途中の中身 */
type Fetch = {
  /** まだ求めていないかたまり。undefined は、manifest を取っているか、残りを調べている途中 */
  missing: number[] | undefined
  /** 応答を待っているかたまりの数 */
  waiting: number
}

const flagOf = (allowMetered: boolean) =>
  allowMetered ? 'metered' : 'unmetered'

/** 要求の形を検査する。合わなければ例外を投げ、要求した側への応答を失敗にする */
function assertRequest<S extends ObjectSchema>(
  method: BlobMethod,
  schema: S,
  request: unknown
): asserts request is S extends ObjectSchema<infer T> ? T : never {
  const mismatch = findMismatch(schema, request)
  if (mismatch) {
    throw new Error(
      `invalid ${method} request at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
    )
  }
}

/** 通信の版の違う ally の応答 */
class IncompatibleError extends Error {
  override name = 'IncompatibleError'
}

export type BlobSync = ReturnType<typeof createBlobSync>

/**
 * ワークスペース 1 つの、中身 (blob) の取り寄せ。operation の同期とは別のメソッドと版を使い、ログの列に入らない。
 *
 * - 取るものは、画面が開こうとしているものと、プラグインが要ると言っているもの (`setWanted`)。保存済みの状態から毎回求め直す
 * - 相手ごとに、渡せる中身を聞いておき、渡せる相手の 1 つから、かたまりを 1 つずつ取る。いつ取るかは端末に 1 つの列 (`BlobDevice`) が決める
 * - 失敗した相手は、間をおいて (失敗するたびに倍) から使う。壊れたものを返した相手からは、接続している間、その中身を取らない
 * - 渡す側は、同期を許す前でも応答する (読むだけなので)。従量制なら、`allowMetered` が偽の要求には「渡せない」と答える
 */
export function createBlobSync({
  c2c,
  device,
  options,
  onStateChanged,
}: {
  c2c: C2cCommunicator
  device: BlobDevice
  options: BlobOptions
  /** 状態が変わったかもしれない中身の番号。null は、手元にそろっていないものすべて */
  onStateChanged: (blobs: readonly string[] | null) => void
}) {
  const version = blobFormatVersion
  const allies = new Map<AllyId, Ally>()
  /** 同期を許したか。自身の接続が終わったら戻す */
  let allowed = false
  /** 許す前に検知した ally */
  const pendingAllies = new Map<AllyId, C2cConnection>()

  /** 中身の DB を開いている間だけある */
  let store: BlobStore | undefined
  /** プラグインが要ると言っている中身 (取る順)。値は従量制でも取るか */
  let wanted: ReadonlyMap<string, boolean> = new Map()
  /** 画面が開こうとしている中身と、そろうのを待っているもの */
  const opening = new Map<string, Set<PromiseWithResolvers<void>>>()
  const fetches = new Map<string, Fetch>()

  /** 知らせるまでのまとめの待ち。`announceUrgently` は、取り寄せの途中でも待たずに知らせる */
  let announceUrgently = false
  let announceTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let stopReason: unknown

  function isStored(blob: string) {
    return store?.get(blob)?.stored === true
  }

  /** 要る中身の、従量制でも取るか。要らなければ undefined */
  function demandOf(blob: string): boolean | undefined {
    return opening.has(blob) ? true : wanted.get(blob)
  }

  /** 要る中身 (手元にそろっていないもの) を、取る順に列挙する */
  function* demands(
    urgent: boolean
  ): Generator<{ blob: string; allowMetered: boolean }> {
    if (store === undefined) {
      return
    }
    for (const [blob, allowMetered] of urgent
      ? [...opening.keys()].map((blob) => [blob, true] as const)
      : wanted) {
      if (!isStored(blob)) {
        yield { blob, allowMetered: allowMetered || opening.has(blob) }
      }
    }
  }

  /** この端末の回線で取ってよいか */
  function isAllowedHere(allowMetered: boolean) {
    return allowMetered || !device.isMetered()
  }

  /** ally が渡せるかの答え。聞いていなければ undefined */
  function answerOf(ally: Ally, blob: string, allowMetered: boolean) {
    const answer = ally.answers.get(blob)
    // 従量制でなくても渡せるなら、従量制でもよいときも渡せる。従量制でもよいときに渡せないなら、そうでなくても渡せない
    return allowMetered
      ? (answer?.metered ?? (answer?.unmetered || undefined))
      : (answer?.unmetered ?? (answer?.metered === false ? false : undefined))
  }

  function setAnswer(
    ally: Ally,
    blob: string,
    allowMetered: boolean,
    value: boolean
  ) {
    ally.answers.set(blob, {
      ...ally.answers.get(blob),
      [flagOf(allowMetered)]: value,
    })
  }

  function isUsable(ally: Ally) {
    return !ally.removed && !ally.incompatible && ally.retryTimer === undefined
  }

  /** 渡せる ally。今は使えない (待っている) ものを除く */
  function holderOf(blob: string, allowMetered: boolean): Ally | undefined {
    for (const ally of allies.values()) {
      if (
        isUsable(ally) &&
        !ally.broken.has(blob) &&
        answerOf(ally, blob, allowMetered) === true
      ) {
        return ally
      }
    }
    return undefined
  }

  /** 失敗した ally を、間をおいてから使う */
  function postpone(ally: Ally) {
    if (ally.removed || ally.incompatible || ally.retryTimer !== undefined) {
      return
    }
    ally.retryTimer = setTimeout(() => {
      ally.retryTimer = undefined
      onStateChanged(null)
      void ask(ally)
      device.pump()
    }, ally.retryMs)
    ally.retryMs = Math.min(ally.retryMs * 2, options.retryMaxMs)
    onStateChanged(null)
  }

  /** ally に要求を送り、応答の版と形を確かめて返す。応答が無いか、形が違えば reject する */
  async function request<M extends BlobMethod>(
    ally: Ally,
    method: M,
    call: (sender: Sender) => Promise<{
      responses: { [allyId in AllyId]: unknown }
    }>
  ) {
    // 外れた ally には送らない。確かめてから送るまでに await を挟まない
    if (ally.removed) {
      throw new Error('the ally was removed')
    }
    const value = await requestAlly(ally, call, options.responseTimeoutMs)
    if (messageVersion(value) !== version) {
      ally.incompatible = true
      onStateChanged(null)
      throw new IncompatibleError(
        `the ally ${ally.id} has another version of the blob format`
      )
    }
    const schema = blobMessageSchemas[method].response
    const mismatch = findMismatch(schema, value)
    if (mismatch) {
      throw new Error(
        `invalid ${method} response at ${formatSchemaPath(mismatch.path)}: expected ${mismatch.expected}`
      )
    }
    return value as BlobMessages[M]['response']
  }

  /** ally に、要る中身のうちまだ答えの無いものを渡せるか聞く。1 度に 1 つだけ走らせる */
  async function ask(ally: Ally) {
    if (!allowed || ally.asking || !isUsable(ally)) {
      return
    }
    ally.asking = true
    try {
      for (
        let question = nextQuestion(ally);
        question !== undefined;
        question = nextQuestion(ally)
      ) {
        const { blobs, allowMetered } = question
        const { generation } = ally
        const response = await request(ally, 'getHeldBlobs', (sender) =>
          sender.getHeldBlobs({ version, blobs, allowMetered })
        )
        const held = new Set(response.blobs)
        for (const blob of blobs) {
          // 聞いている間に答えを捨てたら、「渡せない」は古いかもしれないので、聞き直す
          if (held.has(blob) || generation === ally.generation) {
            setAnswer(ally, blob, allowMetered, held.has(blob))
          }
        }
        onStateChanged(null)
        device.pump()
      }
    } catch (error) {
      reportFailure(ally, 'getHeldBlobs', error)
      postpone(ally)
    } finally {
      ally.asking = false
    }
  }

  /** ally に次に聞く番号。無ければ undefined */
  function nextQuestion(ally: Ally) {
    if (ally.removed) {
      return undefined
    }
    const blobs = new Set<string>()
    let flag: boolean | undefined
    for (const urgent of [true, false]) {
      for (const { blob, allowMetered } of demands(urgent)) {
        if (
          (flag === undefined || flag === allowMetered) &&
          isBlobId(blob) &&
          isAllowedHere(allowMetered) &&
          answerOf(ally, blob, allowMetered) === undefined
        ) {
          flag = allowMetered
          blobs.add(blob)
          if (heldBlobsLimit <= blobs.size) {
            return { blobs: [...blobs], allowMetered: flag }
          }
        }
      }
    }
    return flag === undefined
      ? undefined
      : { blobs: [...blobs], allowMetered: flag }
  }

  function askAll() {
    for (const ally of allies.values()) {
      void ask(ally)
    }
  }

  /** 「渡せない」という答えを捨てて、聞き直す */
  function forgetNegativeAnswers() {
    for (const ally of allies.values()) {
      ally.generation++
      for (const [blob, { metered, unmetered }] of ally.answers) {
        const kept = {
          ...(metered === true ? { metered } : {}),
          ...(unmetered === true ? { unmetered } : {}),
        }
        if (metered === true || unmetered === true) {
          ally.answers.set(blob, kept)
        } else {
          ally.answers.delete(blob)
        }
      }
    }
    askAll()
  }

  /** ally とのやりとりの失敗。前の版の端末 (知らないメソッド) でも起きるので、エラーにはしない */
  function reportFailure(ally: Ally, method: BlobMethod, error: unknown) {
    if (!stopped && !ally.removed) {
      console.debug(`failed to ${method} from the ally ${ally.id}`, error)
    }
  }

  /** 番号の中身を取り終えた。待っているものを決着させる */
  function onStored(blob: string) {
    fetches.delete(blob)
    for (const waiter of opening.get(blob) ?? []) {
      waiter.resolve()
    }
  }

  /** 次の 1 歩を選ぶ。選んだ時点で、同じかたまりを 2 度選ばないように印を付ける */
  function next(urgent: boolean): FetchStep | undefined {
    for (const { blob, allowMetered } of demands(urgent)) {
      const fetch = fetches.get(blob)
      if (fetch !== undefined && !fetch.missing?.length) {
        // 残りはすべて応答を待っている
        continue
      }
      const ally = isAllowedHere(allowMetered)
        ? holderOf(blob, allowMetered)
        : undefined
      if (ally === undefined) {
        continue
      }
      if (fetch?.missing === undefined) {
        const started: Fetch = { missing: undefined, waiting: 0 }
        fetches.set(blob, started)
        return () => prepare(ally, blob, allowMetered, started)
      }
      const index = fetch.missing.shift()!
      fetch.waiting++
      return () => fetchChunk(ally, blob, allowMetered, fetch, index)
    }
    return undefined
  }

  /** 中身を消したか、取る必要が無くなって忘れたかで、別の取り寄せに替わっていないか */
  function isCurrent(blob: string, fetch: Fetch) {
    return fetches.get(blob) === fetch
  }

  /** 取り始める: 手元に取っている途中のものがあれば残りを調べ、無ければ manifest を取って確かめる */
  async function prepare(
    ally: Ally,
    blob: string,
    allowMetered: boolean,
    fetch: Fetch
  ) {
    const current = store!
    onStateChanged([blob])
    try {
      if (current.get(blob) === undefined) {
        let manifest: Uint8Array | null
        try {
          manifest = await fetchManifest(ally, blob, allowMetered)
        } catch (error) {
          reportFailure(ally, 'getBlobManifest', error)
          postpone(ally)
          return failed(blob, fetch)
        }
        if (manifest === null) {
          setAnswer(ally, blob, allowMetered, false)
          return failed(blob, fetch)
        }
        if (!(await isManifestOf(blob, manifest))) {
          ally.broken.add(blob)
          return failed(blob, fetch)
        }
        if (stopped || store !== current || !isCurrent(blob, fetch)) {
          return failed(blob, fetch)
        }
        await write(current, blob, () => current.beginFetch(blob, manifest))
      }
      const missing = await write(current, blob, () =>
        current.missingChunks(blob)
      )
      if (current.get(blob)?.stored) {
        finish(blob)
        return { elapsedMs: null, finished: true }
      }
      if (missing === undefined) {
        return failed(blob, fetch)
      }
      fetch.missing = missing
      return { elapsedMs: null, finished: false }
    } catch {
      // 保存に失敗した (`write` が知らせてある)
      return failed(blob, fetch)
    }
  }

  function failed(blob: string, fetch: Fetch) {
    if (isCurrent(blob, fetch)) {
      fetches.delete(blob)
    }
    onStateChanged([blob])
    return { elapsedMs: null, finished: true }
  }

  function finish(blob: string) {
    onStored(blob)
    // 取り終えるたびでなく、手が空いてから知らせる (知らせるたびに、相手は無かったものをすべて聞き直すため)
    announceWhenIdle()
  }

  /** manifest を先頭から一部ずつ取る。渡せないと言われたら null */
  async function fetchManifest(
    ally: Ally,
    blob: string,
    allowMetered: boolean
  ): Promise<Uint8Array | null> {
    const parts: Uint8Array[] = []
    let offset = 0
    for (;;) {
      const { bytes } = await request(ally, 'getBlobManifest', (sender) =>
        sender.getBlobManifest({ version, blob, offset, allowMetered })
      )
      if (bytes === null) {
        return null
      }
      ally.retryMs = options.retryInitialMs
      parts.push(bytes)
      offset += bytes.length
      if (bytes.length < manifestPartSize) {
        break
      }
    }
    const manifest = new Uint8Array(offset)
    let written = 0
    for (const part of parts) {
      manifest.set(part, written)
      written += part.length
    }
    return manifest
  }

  async function isManifestOf(blob: string, manifest: Uint8Array) {
    if ((await blobIdOf(manifest)) !== blob) {
      return false
    }
    try {
      parseManifest(manifest)
      return true
    } catch {
      return false
    }
  }

  async function fetchChunk(
    ally: Ally,
    blob: string,
    allowMetered: boolean,
    fetch: Fetch,
    index: number
  ) {
    const current = store!
    onStateChanged([blob])
    const startedAt = performance.now()
    let elapsedMs: number | null = null
    /** 取れなかったかたまりを、残りの先頭に戻す */
    const putBack = () => {
      fetch.missing!.unshift(index)
    }
    try {
      let bytes: Uint8Array | null
      try {
        const response = await request(ally, 'getBlobChunk', (sender) =>
          sender.getBlobChunk({ version, blob, index, allowMetered })
        )
        bytes = response.bytes
        elapsedMs = performance.now() - startedAt
      } catch (error) {
        reportFailure(ally, 'getBlobChunk', error)
        postpone(ally)
        putBack()
        return { elapsedMs: null, finished: false }
      }
      if (bytes === null) {
        setAnswer(ally, blob, allowMetered, false)
        putBack()
        return { elapsedMs, finished: false }
      }
      ally.retryMs = options.retryInitialMs
      if (stopped || store !== current || !isCurrent(blob, fetch)) {
        return { elapsedMs, finished: true }
      }
      const saved = await write(current, blob, () =>
        current.putChunk(blob, index, bytes)
      )
      switch (saved) {
        case 'saved':
          break
        case 'corrupt':
          ally.broken.add(blob)
          putBack()
          return { elapsedMs, finished: false }
        case 'gone':
          failed(blob, fetch)
          return { elapsedMs, finished: true }
        default: {
          const neverSaved: never = saved
          throw new Error(`invalid result: ${String(neverSaved)}`)
        }
      }
      if (current.get(blob)?.stored) {
        finish(blob)
        return { elapsedMs, finished: true }
      }
      return { elapsedMs, finished: false }
    } catch {
      // 保存に失敗した (`write` が知らせてある)
      failed(blob, fetch)
      return { elapsedMs, finished: true }
    } finally {
      fetch.waiting--
      onStateChanged([blob])
    }
  }

  /** 中身の DB に書く。失敗したら (閉じたためでなければ) 取っている途中のものを消し、端末の取り寄せを止めて、reject する */
  async function write<T>(
    current: BlobStore,
    blob: string,
    fn: () => Promise<T>
  ): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      if (!stopped && store === current) {
        await device.reportWriteFailure(error, () =>
          current.removePartial(blob)
        )
      }
      throw error
    }
  }

  /** 渡せる中身が増えたかもしれないと、つながっている端末に知らせる。続けて呼んだ分は 1 つにまとめる */
  function announce() {
    announceUrgently = true
    announceWhenIdle()
  }

  /** `announce` と同じ知らせを、取り寄せの手が空いてから送る */
  function announceWhenIdle() {
    announceTimer ??= setTimeout(() => {
      announceTimer = undefined
      const isIdle = [...fetches.values()].every(
        ({ missing, waiting }) => missing !== undefined && waiting <= 0
      )
      if (!announceUrgently && !isIdle) {
        announceWhenIdle()
        return
      }
      announceUrgently = false
      for (const ally of allies.values()) {
        if (!ally.incompatible) {
          request(ally, 'blobsMayBeAvailable', (sender) =>
            sender.blobsMayBeAvailable({ version })
          ).catch((error: unknown) =>
            reportFailure(ally, 'blobsMayBeAvailable', error)
          )
        }
      }
    }, options.announceMs)
  }

  // 受信した要求は型のとおりとは限らないので、unknown として版と形を検査してから使う。
  // 版の違う要求には渡さない (相手は応答の版で気付く)
  c2c.handle({
    async getHeldBlobs(_, received) {
      const request: unknown = received
      if (messageVersion(request) !== version) {
        return { version, blobs: [] }
      }
      assertRequest(
        'getHeldBlobs',
        blobMessageSchemas.getHeldBlobs.request,
        request
      )
      if (heldBlobsLimit < request.blobs.length) {
        throw new Error('too many blobs are requested')
      }
      return {
        version,
        blobs: isAllowedHere(request.allowMetered)
          ? request.blobs.filter(isStored)
          : [],
      }
    },
    async getBlobManifest(_, received) {
      const request: unknown = received
      if (messageVersion(request) !== version) {
        return { version, bytes: null }
      }
      assertRequest(
        'getBlobManifest',
        blobMessageSchemas.getBlobManifest.request,
        request
      )
      const { blob, offset, allowMetered } = request
      return {
        version,
        bytes:
          store !== undefined && isAllowedHere(allowMetered)
            ? await store.readManifest(blob, offset, manifestPartSize)
            : null,
      }
    },
    async getBlobChunk(_, received) {
      const request: unknown = received
      if (messageVersion(request) !== version) {
        return { version, bytes: null }
      }
      assertRequest(
        'getBlobChunk',
        blobMessageSchemas.getBlobChunk.request,
        request
      )
      const { blob, index, allowMetered } = request
      return {
        version,
        bytes:
          store !== undefined && isAllowedHere(allowMetered)
            ? await store.readChunk(blob, index)
            : null,
      }
    },
    blobsMayBeAvailable(_, received) {
      // ally が抜けたときと同じく、すべての ally に聞き直す (送り主だけに絞ってはいない)
      if (messageVersion(received) === version) {
        forgetNegativeAnswers()
      }
      return { version }
    },
  })

  function addAlly(id: AllyId, connection: C2cConnection) {
    removeAlly(id)
    const ally: Ally = {
      id,
      connection,
      answers: new Map(),
      generation: 0,
      broken: new Set(),
      incompatible: false,
      asking: false,
      retryMs: options.retryInitialMs,
      retryTimer: undefined,
      removed: false,
    }
    allies.set(id, ally)
    onStateChanged(null)
    void ask(ally)
  }

  function removeAlly(id: AllyId) {
    const ally = allies.get(id)
    if (!ally) {
      return
    }
    allies.delete(id)
    ally.removed = true
    clearTimeout(ally.retryTimer)
    onStateChanged(null)
    // 抜けた端末から先に取り終えた端末がいるかもしれない
    forgetNegativeAnswers()
    device.pump()
  }

  c2c.addEventListener('updateAllies', ({ detail }) => {
    for (const { type, allyId, connection } of detail) {
      if (type === 'removed') {
        pendingAllies.delete(allyId)
        removeAlly(allyId)
      } else if (allowed) {
        addAlly(allyId, connection)
      } else {
        pendingAllies.set(allyId, connection)
      }
    }
  })
  c2c.addEventListener('disconnect', () => {
    // 次の接続では、改めて許される
    allowed = false
    pendingAllies.clear()
  })

  const source: FetchSource = {
    hasWork() {
      for (const urgent of [true, false]) {
        for (const { allowMetered } of demands(urgent)) {
          if (isAllowedHere(allowMetered)) {
            return true
          }
        }
      }
      return false
    },
    next,
    onDeviceChanged() {
      if (device.isBlocked()) {
        for (const waiters of opening.values()) {
          for (const waiter of waiters) {
            waiter.reject(new StorageFullError())
          }
        }
      }
      onStateChanged(null)
      if (!device.isMetered()) {
        announce()
      }
      askAll()
    },
  }
  device.addSource(source)

  /** 要るものが変わったので、聞いていないものを聞き、取り始める */
  function kick() {
    askAll()
    device.pump()
  }

  return {
    /** 今の接続で取り寄せを許す (operation の同期と同じ時点)。接続していないときと、既に許したときは何もしない */
    allowSync() {
      if (!c2c.connected || allowed) {
        return
      }
      allowed = true
      for (const [allyId, connection] of pendingAllies) {
        addAlly(allyId, connection)
      }
      pendingAllies.clear()
    },
    /** 中身の DB を開いたか、捨てるために外した */
    setStore(next: BlobStore | undefined) {
      store = next
      fetches.clear()
      onStateChanged(null)
      if (next) {
        announce()
        kick()
      }
    },
    /** プラグインが要ると言っている中身 (取る順。値は従量制でも取るか) を置き換える */
    setWanted(next: ReadonlyMap<string, boolean>) {
      wanted = next
      onStateChanged(null)
      kick()
    },
    /** 手元の中身が消えたか、別のものに替わったかもしれない。取っている途中の印を合わせる */
    onStoreChanged(blobs: readonly string[]) {
      for (const blob of blobs) {
        const content = store?.get(blob)
        if (content?.stored) {
          onStored(blob)
        } else if (content === undefined) {
          fetches.delete(blob)
        }
      }
      onStateChanged(blobs)
    },
    announce,
    /**
     * 手元に無ければ、何より先に取り、そろったら resolve する。渡せる端末がいなければ、来るまで待つ。
     * 容量が足りなければ `StorageFullError` で、`signal` が中止されたらその理由で reject する
     */
    async open(blob: string, signal: AbortSignal): Promise<void> {
      signal.throwIfAborted()
      if (stopped) {
        throw stopReason
      }
      if (isStored(blob)) {
        return
      }
      const waiter = Promise.withResolvers<void>()
      // 下で待ち始める前に失敗しても、受け手の無い reject にしない
      waiter.promise.catch(() => {})
      const waiters = opening.get(blob) ?? new Set()
      waiters.add(waiter)
      opening.set(blob, waiters)
      const abort = () => waiter.reject(signal.reason)
      signal.addEventListener('abort', abort)
      try {
        onStateChanged([blob])
        askAll()
        // 止まっていれば、空きを調べ直す。足りなければ、待っているものを `onDeviceChanged` と同じく失敗にする
        await device.resume()
        if (device.isBlocked()) {
          waiter.reject(new StorageFullError())
        }
        await waiter.promise
      } finally {
        signal.removeEventListener('abort', abort)
        waiters.delete(waiter)
        if (waiters.size <= 0) {
          opening.delete(blob)
        }
        onStateChanged([blob])
      }
    },
    /** 中身の DB が使えなくなった。そろうのを待っている `open` を失敗させる */
    failOpens(error: Error) {
      for (const waiters of opening.values()) {
        for (const waiter of waiters) {
          waiter.reject(error)
        }
      }
    },
    /** 中身の、この端末での状態 */
    stateOf(blob: string): BlobState {
      const content = store?.get(blob)
      if (content?.stored) {
        return { status: 'stored' }
      }
      const allowMetered = demandOf(blob)
      if (allowMetered === undefined) {
        return { status: 'notRequested' }
      }
      if (device.isBlocked()) {
        return { status: 'storageFull' }
      }
      const fetch = fetches.get(blob)
      if (fetch && content && 0 < fetch.waiting) {
        return {
          status: 'fetching',
          received: content.received,
          size: content.size,
        }
      }
      if (!isAllowedHere(allowMetered)) {
        return { status: 'metered' }
      }
      // まだ聞き終えていない ally がいれば、渡せるかもしれない
      const mayBeHeld = [...allies.values()].some(
        (ally) =>
          !ally.incompatible &&
          !ally.broken.has(blob) &&
          (answerOf(ally, blob, allowMetered) ??
            (ally.retryTimer === undefined && isBlobId(blob)))
      )
      return { status: mayBeHeld ? 'queued' : 'noHolder' }
    },
    /** 要ると言っている中身のうち、手元にそろっていないもの */
    *unfinished(): Generator<string> {
      for (const urgent of [true, false]) {
        for (const { blob } of demands(urgent)) {
          yield blob
        }
      }
    },
    /** 止める。待っている `open` は `reason` で reject する */
    stop(reason: unknown) {
      stopped = true
      stopReason = reason
      device.removeSource(source)
      clearTimeout(announceTimer)
      for (const ally of allies.values()) {
        clearTimeout(ally.retryTimer)
        ally.removed = true
      }
      for (const waiters of opening.values()) {
        for (const waiter of waiters) {
          waiter.reject(reason)
        }
      }
    },
  }
}
