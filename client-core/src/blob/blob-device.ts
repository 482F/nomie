import { createQueue } from '../queue.ts'
import type { BlobOptions } from './blob-options.ts'

/** 保存先の答える空きがこれを切ったら、取り寄せを止める (バイト) */
export const minFreeBytes = 1024 ** 3

/**
 * 使う人が中身を入れるときに、中身の大きさに加えて要る空き (バイト)。予備の場所と、入れ終えた後に投稿を書ける場所。
 * 取り寄せを止める下限は当てない (自分で選んだものなので)
 */
export const importMarginBytes = 64 * 1024 ** 2

/** 空き容量を調べ直すまでに行う要求の数 (256 KiB ずつなので 16 MiB 分) */
export const stepsPerSpaceCheck = 64

/** 直前の要求がこの時間 (ミリ秒) 以内に返ったら、2 つまで並べる */
const fastResponseMs = 200

/** 中身を置く場所の空き。保存先の口のうち、端末に 1 つのもの */
export type BlobSpace = {
  /** 書ける空きの見込み (バイト)。分からなければ null */
  freeBytes(): Promise<number | null>
  /** 予備の場所 (32 MiB) を取っておく。既にあれば何もしない。取れなければ reject */
  reserve(): Promise<void>
  /** 予備の場所を放す。無ければ何もしない */
  releaseReserve(): Promise<void>
}

/**
 * 従量制の回線かを、どう知るか。
 * - `reported`: 画面の側が知らせる。知らされるまでは従量制とみなす
 * - `unknown`: 知る手段が無い。従量制でないとみなす
 */
export type Metering = 'reported' | 'unknown'

/** 取り寄せの 1 歩 (要求 1 つと、その保存)。`elapsedMs` は応答が返るまでの時間 (要求を送らなかったか、失敗したら null) */
export type FetchStep = () => Promise<{
  elapsedMs: number | null
  /** 1 つの中身を取り終えたか、やめた (次のワークスペースに順番を譲る) */
  finished: boolean
}>

/** ワークスペース 1 つの取り寄せ */
export type FetchSource = {
  /** 手元に無くて要る中身があるか (渡せる端末がいるかによらない) */
  hasWork(): boolean
  /** 次の 1 歩。無ければ undefined。`urgent` なら、画面が開こうとしているものだけから選ぶ */
  next(urgent: boolean): FetchStep | undefined
  /** 従量制か、容量が足りずに止まっているかが変わった */
  onDeviceChanged(): void
}

export type BlobDevice = ReturnType<typeof createBlobDevice>

/**
 * 端末に 1 つの、中身の取り寄せの列。1 度に取る中身を、ワークスペースをまたいで 1 つにする
 * (同じサーバのワークスペースは 1 本の接続を共有するので、並べると、operation の同期を待たせる)。
 * 従量制かどうかと、空き容量もここで持つ
 */
export function createBlobDevice(
  space: BlobSpace,
  metering: Metering,
  options: BlobOptions
) {
  /** 取り寄せを順に回すワークスペース。先頭が今の番 */
  const sources: FetchSource[] = []
  let metered = metering === 'reported'
  let closed = false

  /** 応答を待っている 1 歩の数と、その上限 */
  let running = 0
  let limit = 1

  /**
   * 空き。`unchecked` は、次に取る前に調べる。`low` は、足りないか予備の場所を取れないので、間をおいて調べ直す。
   * `failed` は、書き込みに失敗したので、使う人の操作があるまで取らない (空いた分をまた埋めないため)
   */
  let spaceState: 'unchecked' | 'ok' | 'low' | 'failed' = 'unchecked'
  let checking: Promise<void> | undefined
  /** 書き込みの失敗の数。空きを調べている間に失敗したら、その結果を捨てる */
  let writeFailures = 0
  let stepsUntilCheck = 0
  let recheckTimer: ReturnType<typeof setTimeout> | undefined
  /** 予備の場所を取る・放すの列 (取っている途中に放すと、取った分が残るため) */
  const reserveQueue = createQueue()

  function isBlocked() {
    return spaceState === 'low' || spaceState === 'failed'
  }

  function setSpaceState(next: typeof spaceState) {
    const before = isBlocked()
    spaceState = next
    if (before !== isBlocked()) {
      for (const source of [...sources]) {
        source.onDeviceChanged()
      }
    }
  }

  /** 空きを調べ、足りていれば予備の場所を取る。足りないか取れなければ、間をおいて調べ直す */
  function checkSpace(): Promise<void> {
    checking ??= (async () => {
      const failuresBefore = writeFailures
      const isStale = () => closed || writeFailures !== failuresBefore
      let isEnough = false
      try {
        const free = await space.freeBytes()
        if (isStale()) {
          return
        }
        if (free === null || minFreeBytes <= free) {
          await reserveQueue(() => space.reserve())
          isEnough = true
        }
      } catch (error) {
        console.error('failed to reserve the space for blobs', error)
        await release()
      }
      // 取っている間に書き込みが失敗していれば、取った分は、その失敗が列の後ろで放す
      if (isStale()) {
        return
      }
      if (isEnough) {
        stepsUntilCheck = stepsPerSpaceCheck
        setSpaceState('ok')
        return
      }
      setSpaceState('low')
      clearTimeout(recheckTimer)
      recheckTimer = setTimeout(() => {
        void checkSpace().then(pump)
      }, options.spaceCheckMs)
    })().finally(() => {
      checking = undefined
    })
    return checking
  }

  async function release() {
    try {
      await reserveQueue(() => space.releaseReserve())
    } catch (error) {
      console.error('failed to release the reserved space', error)
    }
  }

  /** 次の 1 歩。画面が開こうとしているものを、どのワークスペースのものでも先にする */
  function nextStep(): FetchStep | undefined {
    for (const urgent of [true, false]) {
      for (const source of sources) {
        const step = source.next(urgent)
        if (step) {
          return step
        }
      }
    }
    return undefined
  }

  /** 進められるだけ進める。要るものか、空き・相手・設定が変わるたびに呼ぶ */
  function pump() {
    if (closed || isBlocked() || !sources.some((source) => source.hasWork())) {
      return
    }
    if (spaceState === 'unchecked') {
      void checkSpace().then(pump)
      return
    }
    while (running < limit) {
      const step = nextStep()
      if (!step) {
        return
      }
      running++
      void step().then(({ elapsedMs, finished }) => {
        running--
        limit = elapsedMs !== null && elapsedMs <= fastResponseMs ? 2 : 1
        if (finished && 1 < sources.length) {
          sources.push(sources.shift()!)
        }
        if (--stepsUntilCheck <= 0 && spaceState === 'ok') {
          spaceState = 'unchecked'
        }
        pump()
      })
    }
  }

  return {
    addSource(source: FetchSource) {
      sources.push(source)
    },
    removeSource(source: FetchSource) {
      const i = sources.indexOf(source)
      if (0 <= i) {
        sources.splice(i, 1)
      }
    },
    pump,
    isMetered: () => metered,
    /** 従量制かどうかを知らせる。知る手段が無いとした端末でも、知らされたら従う */
    setMetered(value: boolean) {
      if (metered === value) {
        return
      }
      metered = value
      for (const source of [...sources]) {
        source.onDeviceChanged()
      }
      pump()
    },
    /** 容量が足りずに止まっているか */
    isBlocked,
    /** 使う人が、開く・求める・消すなどの操作をした。止まっていれば、空きを調べ直してから再開する */
    async resume(): Promise<void> {
      await checking
      if (isBlocked()) {
        clearTimeout(recheckTimer)
        await checkSpace()
      }
      pump()
    },
    /** `size` バイトの中身を入れる前に呼ぶ。入らないと分かっているか、予備の場所を取れなければ false */
    async prepareImport(size: number): Promise<boolean> {
      const free = await space.freeBytes()
      if (free !== null && free < size + importMarginBytes) {
        return false
      }
      try {
        await reserveQueue(() => space.reserve())
        return true
      } catch (error) {
        console.error('failed to reserve the space for blobs', error)
        await release()
        return false
      }
    },
    /**
     * 中身の DB への書き込みに失敗した。予備の場所を放して書ける場所を空けてから `cleanUp` (書きかけを消す) を行い、
     * 使う人の操作があるまで止める
     */
    async reportWriteFailure(
      error: unknown,
      cleanUp: () => Promise<void>
    ): Promise<void> {
      console.error('failed to write a blob', error)
      writeFailures++
      clearTimeout(recheckTimer)
      setSpaceState('failed')
      await release()
      try {
        await cleanUp()
      } catch (cleanUpError) {
        console.error('failed to delete the partial blob', cleanUpError)
      }
    },
    close() {
      closed = true
      clearTimeout(recheckTimer)
    },
  }
}
