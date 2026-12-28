import type { Firing, FiringEvent } from '../plugin/type.ts'
import type { FiringPort, FiringScope } from './type.ts'

/*
 * 鳴らす予約と出来事をメモリに持つ帳面。web 版の保存先の口と、テストの口が使う (Android と PC は同じ決まりを自分の側で持つ)
 */

/** 時刻をこれより過ぎてから気づいた予約は、鳴らさずに `missed` にする (ミリ秒) */
export const firingMissedAfterMs = 60_000
/** 出来事にした `(id, at)` を覚える長さ (`at` から。ミリ秒) */
export const firingRememberMs = 24 * 60 * 60_000

type Entry = {
  scope: FiringScope
  /** まだ鳴らしていない予約 */
  pending: Firing[]
  /** 鳴っている予約 */
  ringing: Firing[]
  events: FiringEvent[]
}

const scopeKey = ({ dataFolder, workspace, plugin }: FiringScope) =>
  JSON.stringify([dataFolder, workspace, plugin])
const doneKey = (scope: FiringScope, id: string, at: number) =>
  JSON.stringify([scopeKey(scope), id, at])

export type FiringBook = ReturnType<typeof createFiringBook>

/**
 * 帳面を作る。時刻は `now` で読み、`tick` を呼ぶたびに、時刻の来た予約を `ring` で鳴らし (鳴らせなければ待つ)、
 * 60 秒より過ぎた予約を `missed` にする。次に `tick` を呼ぶとよい時刻は `nextWake` で読む
 *
 * @param options.ring 鳴らす。鳴らせなかったら false (web でページが無いときなど)
 * @param options.onRingingChanged 鳴っている予約が変わった (web のページに、止める画面を出させる)
 */
export function createFiringBook({
  now,
  ring,
  onRingingChanged = () => {},
}: {
  now: () => number
  ring: (scope: FiringScope, firing: Firing) => boolean
  onRingingChanged?: () => void
}) {
  const entries = new Map<string, Entry>()
  /** 出来事にした `(id, at)` → 忘れてよい時刻 */
  const done = new Map<string, number>()
  const listeners = new Set<(scope: FiringScope) => void>()

  function entryOf(scope: FiringScope): Entry {
    const key = scopeKey(scope)
    let entry = entries.get(key)
    if (entry === undefined) {
      entry = { scope: { ...scope }, pending: [], ringing: [], events: [] }
      entries.set(key, entry)
    }
    return entry
  }

  function record(entry: Entry, kind: FiringEvent['kind'], firing: Firing) {
    entry.events.push({ kind, id: firing.id, at: firing.at })
    done.set(
      doneKey(entry.scope, firing.id, firing.at),
      firing.at + firingRememberMs
    )
    for (const listener of [...listeners]) {
      listener({ ...entry.scope })
    }
  }

  /** 時刻の来た予約を鳴らし、過ぎた予約を `missed` にする */
  function tick() {
    const time = now()
    for (const [key, at] of done) {
      if (at <= time) {
        done.delete(key)
      }
    }
    let ringingChanged = false
    for (const entry of entries.values()) {
      const rest: Firing[] = []
      for (const firing of entry.pending) {
        if (firingMissedAfterMs < time - firing.at) {
          record(entry, 'missed', firing)
        } else if (firing.at <= time && ring(entry.scope, firing)) {
          entry.ringing.push(firing)
          ringingChanged = true
        } else {
          rest.push(firing)
        }
      }
      entry.pending = rest
    }
    if (ringingChanged) {
      onRingingChanged()
    }
  }

  function remove(predicate: (scope: FiringScope) => boolean) {
    let ringingChanged = false
    for (const [key, entry] of entries) {
      if (predicate(entry.scope)) {
        ringingChanged ||= 0 < entry.ringing.length
        entries.delete(key)
      }
    }
    if (ringingChanged) {
      onRingingChanged()
    }
  }

  /** 鳴っている予約か、まだ鳴らしていない予約を外して、出来事にする */
  function finish(
    scope: FiringScope,
    id: string,
    at: number,
    kind: 'fired' | 'cancelled'
  ): boolean {
    const entry = entries.get(scopeKey(scope))
    if (entry === undefined) {
      return false
    }
    const matches = (firing: Firing) => firing.id === id && firing.at === at
    const ringing = entry.ringing.find(matches)
    const pending = entry.pending.find(matches)
    const firing = ringing ?? pending
    if (firing === undefined) {
      return false
    }
    entry.ringing = entry.ringing.filter((f) => f !== firing)
    entry.pending = entry.pending.filter((f) => f !== firing)
    record(entry, ringing ? 'fired' : kind, firing)
    if (ringing) {
      onRingingChanged()
    }
    return true
  }

  const port: FiringPort = {
    async replace(scope, firings) {
      const entry = entryOf(scope)
      const time = now()
      for (const [key, at] of done) {
        if (at <= time) {
          done.delete(key)
        }
      }
      const fresh = firings.filter(
        ({ id, at }) => !done.has(doneKey(scope, id, at))
      )
      const isKept = (firing: Firing) =>
        fresh.some(({ id, at }) => id === firing.id && at === firing.at)
      const ringing = entry.ringing.filter(isKept)
      const changed = ringing.length !== entry.ringing.length
      entry.ringing = ringing
      entry.pending = fresh.filter(
        (firing) =>
          !ringing.some(({ id, at }) => id === firing.id && at === firing.at)
      )
      if (changed) {
        onRingingChanged()
      }
      tick()
    },
    async peek(scope) {
      return [...(entries.get(scopeKey(scope))?.events ?? [])]
    },
    async ack(scope, events) {
      const entry = entries.get(scopeKey(scope))
      if (entry === undefined) {
        return
      }
      entry.events = entry.events.filter(
        (event) =>
          !events.some(
            ({ kind, id, at }) =>
              kind === event.kind && id === event.id && at === event.at
          )
      )
    },
    async retain(dataFolder, workspaces) {
      remove(
        (scope) =>
          scope.dataFolder === dataFolder &&
          !workspaces.includes(scope.workspace)
      )
    },
    async retainPlugins(dataFolder, workspace, plugins) {
      remove(
        (scope) =>
          scope.dataFolder === dataFolder &&
          scope.workspace === workspace &&
          !plugins.includes(scope.plugin)
      )
    },
    async clearWorkspace(dataFolder, workspace) {
      remove(
        (scope) =>
          scope.dataFolder === dataFolder && scope.workspace === workspace
      )
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  return {
    port,
    tick,
    /** 次に `tick` を呼ぶとよい時刻 (予約の時刻か、`missed` になる時刻)。予約が無ければ null */
    nextWake(): number | null {
      const times = [...entries.values()].flatMap(({ pending }) =>
        pending.map(({ at }) =>
          at <= now() ? at + firingMissedAfterMs + 1 : at
        )
      )
      return times.length <= 0 ? null : Math.min(...times)
    },
    /** 鳴っている予約 */
    ringing(): { scope: FiringScope; firing: Firing }[] {
      return [...entries.values()].flatMap(({ scope, ringing }) =>
        ringing.map((firing) => ({ scope: { ...scope }, firing }))
      )
    },
    /** 鳴っている予約を止める (`fired`)。鳴る前なら `cancelled` (通知から止めた) */
    stop: (scope: FiringScope, id: string, at: number) =>
      finish(scope, id, at, 'cancelled'),
  }
}
