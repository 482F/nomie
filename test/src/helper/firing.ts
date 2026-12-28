import { createFiringBook } from '@nomie/client-core/firing/firing-book.ts'
import type { Firing, FiringScope } from '@nomie/client-core/firing/type.ts'
import type { Ringer } from '@nomie/client-core/terminal-channel/type.ts'

/**
 * テスト用の、手で時刻を進める鳴らす土台の保存先の口 (web 版と同じ帳面)。鳴らしたものは `rang` に、`replace` に渡った一覧は `replaced` に並ぶ。
 * `gate` で `replace` を止められる
 */
export function createMemoryFiringPort(start = 1_000_000) {
  let time = start
  const rang: { scope: FiringScope; firing: Firing }[] = []
  const replaced: { scope: FiringScope; firings: Firing[] }[] = []
  let gate: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const book = createFiringBook({
    now: () => time,
    ring(scope, firing) {
      rang.push({ scope, firing })
      return true
    },
    onRingingChanged() {
      for (const listener of [...listeners]) {
        listener()
      }
    },
  })
  /** 鳴っている予約をページに知らせるもの (境の本体の側に渡す) */
  const ringer: Ringer = {
    ringing: () => book.ringing(),
    stop: (scope, id, at) => book.stop(scope, id, at),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    ...book,
    port: {
      ...book.port,
      async replace(scope: FiringScope, firings: readonly Firing[]) {
        await gate
        replaced.push({ scope, firings: [...firings] })
        await book.port.replace(scope, firings)
      },
    },
    ringer,
    rang,
    replaced,
    /** `replace` を止める。返す関数で放す */
    stopReplace(): () => void {
      const { promise, resolve } = Promise.withResolvers<void>()
      gate = promise
      return () => {
        gate = undefined
        resolve()
      }
    },
    /** 時刻を進めて、時刻の来た予約を鳴らす */
    advance(ms: number) {
      time += ms
      book.tick()
    },
    now: () => time,
  }
}
