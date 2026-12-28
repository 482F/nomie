import type { Ringer, RingingItem } from '../terminal-channel/type.ts'
import { createFiringBook } from './firing-book.ts'
import type { FiringPort } from './type.ts'

/** 1 回の待ちの上限 (ミリ秒)。setTimeout の上限より短くし、長く眠った後にも早めに見直す */
const maxWaitMs = 60_000

/**
 * 時計で鳴らす保存先の口 (web 版の本体の Worker が使う)。予約はメモリだけに持つ (本体が動いている間だけ鳴る)。
 * 時刻が来たら鳴っている予約にし、`ringer` でつながっているページに知らせる (ページが音を鳴らして通知を出す)。
 * ページが止めると `fired`、鳴る前に止めると `cancelled`、時刻を 60 秒より過ぎてから気づいたら `missed`
 */
export function createTimerFiringPort({
  now = () => Date.now(),
}: { now?: () => number } = {}): {
  port: FiringPort
  ringer: Ringer
  close(): void
} {
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const book = createFiringBook({
    now,
    ring: () => true,
    onRingingChanged() {
      for (const listener of [...listeners]) {
        listener()
      }
    },
  })

  /** 次の時刻に見直す */
  function schedule() {
    clearTimeout(timer)
    timer = undefined
    const next = book.nextWake()
    if (closed || next === null) {
      return
    }
    timer = setTimeout(
      () => {
        book.tick()
        schedule()
      },
      Math.min(maxWaitMs, Math.max(0, next - now()))
    )
  }

  const port: FiringPort = {
    ...book.port,
    async replace(scope, firings) {
      await book.port.replace(scope, firings)
      schedule()
    },
  }
  return {
    port,
    ringer: {
      ringing: (): RingingItem[] => book.ringing(),
      stop(scope, id, at) {
        const stopped = book.stop(scope, id, at)
        schedule()
        return stopped
      },
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    close() {
      closed = true
      clearTimeout(timer)
    },
  }
}
