import { describe, expect, test } from 'vitest'
import type { FetchDropsResult } from '@pinipi/client/communicator/interface.ts'
import type { DroppedEntry } from '@nomie/client-core/drop-check.ts'
import {
  createDropIntake,
  dropPendingLifetimeMs,
  type DropFetcher,
  type DropIntakeEvents,
} from '@nomie/client-core/drop-intake.ts'
import { prepareLocalDb, type LocalDb } from '@nomie/client-core/local-db.ts'
import type { DropOutcome } from '@nomie/client-core/plugin-runtime.ts'
import {
  openMemoryConnection,
  openStoreWithConnection,
} from '../helper/sql-store.ts'

type Event = {
  [K in keyof DropIntakeEvents]: [K, DropIntakeEvents[K]]
}[keyof DropIntakeEvents]

/** 投函口の代わり。番号の順に持ち、`afterSeq` より大きいものを `limit` 件まで返す */
function fakeBox(limit = 2) {
  const box = {
    drops: [] as FetchDropsResult['drops'],
    /** 期限か上限で消えた番号の上限 (これ以下は返さない) */
    deletedThrough: 0,
    /** 最後に振った番号 (系列を変えるときに書き換える) */
    lastSeq: 0,
    calls: [] as number[],
    add(seq: number, dropperId = 'd1', body: unknown = { n: seq }) {
      box.drops.push({
        seq,
        dropperId,
        dropperPublicKey: `key-${dropperId}`,
        dropId: `drop-${seq}`,
        body: body as never,
      })
      box.lastSeq = Math.max(box.lastSeq, seq)
    },
    fetcher: {
      async fetchDrops(afterSeq: number): Promise<FetchDropsResult> {
        box.calls.push(afterSeq)
        const alive = box.drops.filter(({ seq }) => box.deletedThrough < seq)
        return {
          oldestSeq: alive[0]?.seq ?? null,
          lastSeq: box.lastSeq,
          drops: alive.filter(({ seq }) => afterSeq < seq).slice(0, limit),
        }
      },
    } satisfies DropFetcher,
  }
  return box
}

async function setup(decide: (drop: DroppedEntry) => DropOutcome) {
  const local: LocalDb = await prepareLocalDb(
    openMemoryConnection(),
    'create',
    openStoreWithConnection
  )
  const events: Event[] = []
  const applied: DroppedEntry[][] = []
  let now = 1_000_000
  const intake = createDropIntake({
    async applyDropped(drops) {
      applied.push(
        drops.map(({ seq, dropperId, dropperPublicKey, dropId, body }) => ({
          seq,
          dropperId,
          dropperPublicKey,
          dropId,
          body,
        }))
      )
      return drops.map(decide)
    },
    local,
    now: () => now,
    dispatch(type, detail) {
      events.push([type, detail] as Event)
    },
  })
  return {
    intake,
    local,
    events,
    applied,
    advance(ms: number) {
      now += ms
    },
    async cursor() {
      const rows = await local.run((store) =>
        store.sql`SELECT seq FROM drop_cursor`.fetch<{ seq: number }>()
      )
      return rows[0]?.seq ?? null
    },
    async pending() {
      return (
        await local.run((store) =>
          store.sql`SELECT seq FROM drop_pending ORDER BY seq`.fetch<{
            seq: number
          }>()
        )
      ).map(({ seq }) => seq)
    },
  }
}

const accept = (): DropOutcome => ({ result: 'accepted' })

describe('投函の取り出し', () => {
  test('lastSeq に届くまで取り出し、取り込みを確定してから読んだ番号を書く', async () => {
    const box = fakeBox(2)
    for (const seq of [1, 2, 3, 4, 5]) box.add(seq)
    const s = await setup(accept)

    await s.intake.pull(box.fetcher)
    expect(s.applied.map((drops) => drops.map(({ seq }) => seq))).toStrictEqual(
      [[1, 2], [3, 4], [5]]
    )
    expect(await s.cursor()).toBe(5)
    expect(s.events).toStrictEqual([])

    // 読んだ番号の続きから取り出す
    box.add(6)
    box.calls.length = 0
    await s.intake.pull(box.fetcher)
    expect(box.calls).toStrictEqual([5])
    expect(s.applied.at(-1)?.map(({ seq }) => seq)).toStrictEqual([6])
  })

  test('続きの番号が残っていれば、読めなかったと知らせない (残る最も古い番号が読んだ番号 + 1・新しい投函が無い)', async () => {
    const box = fakeBox(10)
    for (const seq of [1, 2, 3]) box.add(seq)
    const s = await setup(accept)
    await s.intake.pull(box.fetcher)
    // 読んだ番号 3 までが消え、4 が残る
    box.add(4)
    box.deletedThrough = 3
    await s.intake.pull(box.fetcher)
    // 新しい投函が無い
    await s.intake.pull(box.fetcher)
    expect(s.events).toStrictEqual([])
    expect(s.applied.flat().map(({ seq }) => seq)).toStrictEqual([1, 2, 3, 4])
    expect(await s.cursor()).toBe(4)
  })

  test('読んだ番号より後の投函がすべて消えていれば、最後の番号までを読めなかったと知らせる', async () => {
    const box = fakeBox(10)
    box.add(1)
    const s = await setup(accept)
    await s.intake.pull(box.fetcher)
    box.add(2)
    box.add(3)
    box.deletedThrough = 3
    await s.intake.pull(box.fetcher)
    expect(s.events).toStrictEqual([
      ['dropsMissed', { reason: 'gap', fromSeq: 2, toSeq: 3 }],
    ])
    expect(await s.cursor()).toBe(3)
  })

  test('取り出すものが無ければ、lastSeq を読んだ番号にする', async () => {
    const box = fakeBox()
    box.lastSeq = 7
    const s = await setup(accept)
    await s.intake.pull(box.fetcher)
    expect(s.applied).toStrictEqual([])
    expect(await s.cursor()).toBe(7)
  })

  test('保留する投函を書き、捨てたものと確かめられなかったものを知らせる', async () => {
    const box = fakeBox(10)
    box.add(1, 'known')
    box.add(2, 'unknown')
    box.add(3, 'bad')
    box.drops.push({ seq: 4, failed: true })
    box.lastSeq = 4
    const s = await setup((drop) =>
      drop.dropperId === 'unknown'
        ? { result: 'pending', reason: 'unknownSender' }
        : drop.dropperId === 'bad'
          ? { result: 'rejected', reason: 'userMismatch' }
          : { result: 'accepted' }
    )
    await s.intake.pull(box.fetcher)
    expect(await s.pending()).toStrictEqual([2])
    expect(await s.cursor()).toBe(4)
    expect(s.events).toStrictEqual([
      ['dropRejected', { reason: 'unverified', dropperId: null, seq: 4 }],
      ['dropRejected', { reason: 'userMismatch', dropperId: 'bad', seq: 3 }],
    ])
  })

  test('読んだ番号を持つ端末は、読む前に消えた番号の範囲を知らせる。持たない端末は知らせない', async () => {
    const box = fakeBox(10)
    for (const seq of [1, 2, 3, 4, 5, 6]) box.add(seq)
    box.deletedThrough = 3
    const fresh = await setup(accept)
    await fresh.intake.pull(box.fetcher)
    expect(fresh.events).toStrictEqual([])
    expect(fresh.applied.flat().map(({ seq }) => seq)).toStrictEqual([4, 5, 6])

    const box2 = fakeBox(10)
    box2.add(1)
    const s = await setup(accept)
    await s.intake.pull(box2.fetcher)
    for (const seq of [2, 3, 4, 5]) box2.add(seq)
    box2.deletedThrough = 3
    await s.intake.pull(box2.fetcher)
    expect(s.events).toStrictEqual([
      ['dropsMissed', { reason: 'gap', fromSeq: 2, toSeq: 3 }],
    ])
    expect(s.applied.at(-1)?.map(({ seq }) => seq)).toStrictEqual([4, 5])
  })

  test('lastSeq が読んだ番号より小さければ、系列が変わったと知らせ、残る最も古い番号から読み直す', async () => {
    const box = fakeBox(10)
    for (const seq of [1, 2, 3, 4, 5]) box.add(seq)
    const s = await setup(accept)
    await s.intake.pull(box.fetcher)

    const moved = fakeBox(10)
    for (const seq of [2, 3]) moved.add(seq)
    await s.intake.pull(moved.fetcher)
    expect(s.events).toStrictEqual([['dropsMissed', { reason: 'reset' }]])
    expect(s.applied.at(-1)?.map(({ seq }) => seq)).toStrictEqual([2, 3])
    expect(await s.cursor()).toBe(3)
  })
})

describe('保留した投函の照らし直し', () => {
  test('照らし直して取り込めたものと捨てたものを消し、保留のものを残す。期限を過ぎたものは捨てて知らせる', async () => {
    const box = fakeBox(10)
    box.add(1, 'later')
    box.add(2, 'revoked')
    box.add(3, 'still')
    box.add(4, 'old')
    let registered = false
    const s = await setup((drop) => {
      if (!registered) {
        return { result: 'pending', reason: 'unknownSender' }
      }
      switch (drop.dropperId) {
        case 'later':
          return { result: 'accepted' }
        case 'revoked':
          return { result: 'rejected', reason: 'revoked' }
        default:
          return { result: 'pending', reason: 'unknownSender' }
      }
    })
    await s.intake.pull(box.fetcher)
    expect(await s.pending()).toStrictEqual([1, 2, 3, 4])

    // seq 4 だけを期限の外にする
    await s.local.run((store) =>
      store.sql`UPDATE drop_pending SET received_at = received_at - ${dropPendingLifetimeMs} - 1 WHERE seq = 4`.execute()
    )
    registered = true
    s.applied.length = 0
    await s.intake.recheck()
    expect(s.applied.map((drops) => drops.map(({ seq }) => seq))).toStrictEqual(
      [[1, 2, 3]]
    )
    expect(s.applied[0]?.[0]?.body).toStrictEqual({ n: 1 })
    expect(await s.pending()).toStrictEqual([3])
    expect(s.events).toStrictEqual([
      ['dropRejected', { reason: 'expired', dropperId: 'old', seq: 4 }],
      ['dropRejected', { reason: 'revoked', dropperId: 'revoked', seq: 2 }],
    ])
  })

  test('期限はちょうど 30 日までは残す', async () => {
    expect(dropPendingLifetimeMs).toBe(30 * 24 * 60 * 60 * 1000)
    const box = fakeBox(10)
    box.add(1)
    const s = await setup(() => ({ result: 'pending', reason: 'unknownType' }))
    await s.intake.pull(box.fetcher)
    s.advance(dropPendingLifetimeMs)
    s.applied.length = 0
    await s.intake.recheck()
    expect(await s.pending()).toStrictEqual([1])
    expect(s.applied.map((drops) => drops.map(({ seq }) => seq))).toStrictEqual(
      [[1]]
    )
    s.advance(1)
    s.applied.length = 0
    await s.intake.recheck()
    expect(await s.pending()).toStrictEqual([])
    // 期限切れだけなら、照らし合わせを呼ばない
    expect(s.applied).toStrictEqual([])
  })

  test('取り出しのたびに、先に保留した投函を照らし直す', async () => {
    const box = fakeBox(10)
    box.add(1)
    let registered = false
    const s = await setup(() =>
      registered
        ? { result: 'accepted' }
        : { result: 'pending', reason: 'unknownSender' }
    )
    await s.intake.pull(box.fetcher)
    expect(await s.pending()).toStrictEqual([1])
    registered = true
    s.applied.length = 0
    await s.intake.pull(box.fetcher)
    expect(s.applied.map((drops) => drops.map(({ seq }) => seq))).toStrictEqual(
      [[1]]
    )
    expect(await s.pending()).toStrictEqual([])
  })

  test('閉じたあとの取り出しと照らし直しは何もしない', async () => {
    const box = fakeBox()
    box.add(1)
    const s = await setup(accept)
    await s.intake.close()
    await s.intake.pull(box.fetcher)
    await s.intake.recheck()
    expect(box.calls).toStrictEqual([])
    expect(s.applied).toStrictEqual([])
  })
})
