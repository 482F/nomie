import type { Json } from '@my/util/json/index.ts'
import type { FetchDropsResult } from '@pinipi/client/communicator/interface.ts'
import type { DropRejectReason, DroppedEntry } from './drop-check.ts'
import { dropCursorTableDef, dropPendingTableDef } from './internal-tables.ts'
import type { LocalDb } from './local-db.ts'
import type { DropOutcome } from './plugin-runtime.ts'
import { createQueue } from './queue.ts'

/*
 * 投函口からの取り込み (change sender の design の Decision 5・7・8)。
 * 取り出しと照らし直しを 1 本の列で行う。取り出しはログの列の外で行い (サーバとの往復で投稿と同期を止めない)、
 * 照らし合わせと適用は pluginRuntime の `applyDropped` が 1 回の exclusive の中で行う。
 * 保留を書くのも同じ列の中で、読んだ番号を進める前に行う (判定と保留の書き込みの間に登録が適用されても、次の照らし直しが拾う)
 */

/** 保留した投函を捨てるまでの長さ (受けた時刻から 30 日) */
export const dropPendingLifetimeMs = 30 * 24 * 60 * 60 * 1000

/** 取り込みが捨てた理由。照らし合わせの理由に、保留の期限切れを足したもの */
export type DropIntakeRejectReason = DropRejectReason | 'expired'

export type DropIntakeEvents = {
  /** 投函を捨てた。`dropperId` は、pinipi が確かめられなかった投函では null */
  dropRejected: {
    reason: DropIntakeRejectReason
    dropperId: string | null
    seq: number
  }
  /**
   * この端末が読めなかった投函がある (期限か上限で、読む前に投函口から消えた)。ほかの端末が取り込み済みのこともある。
   * `gap` は読めなかった番号の範囲。`reset` は投函口の番号の系列が変わった (サーバの DB を戻した、移した) ので、残る最も古い番号から読み直した
   */
  dropsMissed:
    | { reason: 'gap'; fromSeq: number; toSeq: number }
    | { reason: 'reset' }
}

/** 投函を取り出す口 (pinipi の接続の `fetchDrops`) */
export type DropFetcher = {
  fetchDrops(afterSeq: number): Promise<FetchDropsResult>
}

export type DropIntake = {
  /** 保留した投函を照らし直してから、投函口の `lastSeq` に届くまで取り出して取り込む。列で順に行う */
  pull(fetcher: DropFetcher): Promise<void>
  /** 保留した投函を照らし直す。期限を過ぎたものは捨てる。列で順に行う */
  recheck(): Promise<void>
  /** 走っている取り出しと照らし直しを待つ。以後の `pull` と `recheck` は何もしない */
  close(): Promise<void>
}

export function createDropIntake(options: {
  applyDropped(drops: readonly DroppedEntry[]): Promise<DropOutcome[]>
  local: LocalDb
  now(): number
  dispatch<K extends keyof DropIntakeEvents>(
    type: K,
    detail: DropIntakeEvents[K]
  ): void
}): DropIntake {
  const { applyDropped, local, now, dispatch } = options
  const queue = createQueue()
  let closed = false
  /** 列に入れる。閉じた後に始まる処理は何もしない */
  const enqueue = (fn: () => Promise<void>) =>
    queue(async () => {
      if (!closed) {
        await fn()
      }
    })

  /**
   * 投函を照らし合わせて取り込み、保留するものを書き、捨てたものを知らせる。
   * `cursor` を渡せば、保留を書くのと同じトランザクションで読んだ番号を書く
   */
  async function intake(
    drops: readonly DroppedEntry[],
    rejectedSeqs: readonly number[],
    cursor: number | null
  ) {
    const outcomes = 0 < drops.length ? await applyDropped(drops) : []
    const pending = drops.filter((_, i) => outcomes[i]?.result === 'pending')
    const receivedAt = now()
    await local.run((store) =>
      store.transaction(async (tx) => {
        const table = tx.table(dropPendingTableDef)
        for (const drop of pending) {
          await table.saveAll([
            {
              seq: drop.seq,
              dropperId: drop.dropperId,
              dropperPublicKey: drop.dropperPublicKey,
              dropId: drop.dropId,
              // null の本文は形が違うとして捨てるので、保留しない
              body: drop.body as Exclude<Json, null>,
              receivedAt,
            },
          ])
        }
        if (cursor !== null) {
          await tx.table(dropCursorTableDef).saveAll([{ slot: 1, seq: cursor }])
        }
      })
    )
    for (const seq of rejectedSeqs) {
      dispatch('dropRejected', { reason: 'unverified', dropperId: null, seq })
    }
    drops.forEach((drop, i) => {
      const outcome = outcomes[i]
      if (outcome?.result === 'rejected') {
        dispatch('dropRejected', {
          reason: outcome.reason,
          dropperId: drop.dropperId,
          seq: drop.seq,
        })
      }
    })
  }

  /** 保留した投函を照らし直す。期限を過ぎたものは捨てる。列の中で呼ぶ */
  async function recheckPending() {
    const rows = await local.run(
      (store) => store.table(dropPendingTableDef).select`ORDER BY seq`
    )
    if (rows.length <= 0) {
      return
    }
    const deadline = now() - dropPendingLifetimeMs
    const expired = rows.filter(({ receivedAt }) => receivedAt < deadline)
    const alive = rows.filter(({ receivedAt }) => deadline <= receivedAt)
    const outcomes = 0 < alive.length ? await applyDropped(alive) : []
    const settled = alive.filter((_, i) => outcomes[i]?.result !== 'pending')
    await local.run((store) =>
      store.transaction(async (tx) => {
        for (const { seq } of [...expired, ...settled]) {
          await tx.sql`DELETE FROM drop_pending WHERE seq = ${seq}`.execute()
        }
      })
    )
    for (const { seq, dropperId } of expired) {
      dispatch('dropRejected', { reason: 'expired', dropperId, seq })
    }
    alive.forEach(({ seq, dropperId }, i) => {
      const outcome = outcomes[i]
      if (outcome?.result === 'rejected') {
        dispatch('dropRejected', { reason: outcome.reason, dropperId, seq })
      }
    })
  }

  return {
    pull: (fetcher) =>
      enqueue(async () => {
        // 前の取り出しで保留したものを、取り出しのたびに照らし直す (Decision 5)
        await recheckPending()
        const [row] = await local.run(
          (store) => store.table(dropCursorTableDef).select`WHERE slot = 1`
        )
        // 読んだ番号を持たない端末 (初めて取り出す、後から加わった) は、残っている投函をすべて取り出し、読めなかったと知らせない
        let cursor = row?.seq ?? null
        let after = cursor ?? 0
        for (;;) {
          const result = await fetcher.fetchDrops(after)
          const firstAvailable = result.oldestSeq ?? result.lastSeq + 1
          if (cursor !== null && result.lastSeq < cursor) {
            // 番号の系列が変わった。残る最も古い番号の 1 つ前から読み直す
            dispatch('dropsMissed', { reason: 'reset' })
            cursor = null
            after = firstAvailable - 1
            continue
          }
          if (cursor !== null && after + 1 < firstAvailable) {
            dispatch('dropsMissed', {
              reason: 'gap',
              fromSeq: after + 1,
              toSeq: firstAvailable - 1,
            })
          }
          const drops: DroppedEntry[] = []
          const rejectedSeqs: number[] = []
          for (const drop of result.drops) {
            if ('failed' in drop) {
              rejectedSeqs.push(drop.seq)
            } else {
              drops.push({
                seq: drop.seq,
                dropperId: drop.dropperId,
                dropperPublicKey: drop.dropperPublicKey,
                dropId: drop.dropId,
                body: drop.body,
              })
            }
          }
          const next = result.drops.at(-1)?.seq ?? result.lastSeq
          await intake(drops, rejectedSeqs, next)
          cursor = next
          after = next
          if (result.lastSeq <= after) {
            break
          }
        }
      }),
    recheck: () => enqueue(recheckPending),
    close: async () => {
      closed = true
      await queue(async () => {})
    },
  }
}
