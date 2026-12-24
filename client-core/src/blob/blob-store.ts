import { raw, sqlTableName } from '@my/util/sql-store/interface.ts'
import { blobChunksTableDef, blobContentsTableDef } from '../internal-tables.ts'
import type { BlobDb } from './blob-db.ts'
import {
  blobChunkCount,
  blobChunkSize,
  blobChunkSizeAt,
  blobIdOf,
  createManifest,
  hashBlobChunk,
  parseManifest,
  type BlobManifest,
} from './blob-id.ts'

/** 使われなくなった中身を残す時間 (ミリ秒) */
export const unreferencedRetentionMs = 7 * 24 * 60 * 60 * 1000

/** かたまりを 1 度に消す数 (4 MiB 分)。中身の DB の列を長く塞がないように分ける */
const deleteBatchSize = 16

const contents = raw(sqlTableName(blobContentsTableDef))
const chunks = raw(sqlTableName(blobChunksTableDef))

/** 手元の中身 (全部そろったものと、取っている途中のもの) の様子 */
export type StoredContent = {
  readonly id: number
  readonly size: number
  readonly stored: boolean
  /** 手元にあるかたまりの大きさの和 */
  readonly received: number
}

type Content = {
  id: number
  size: number
  stored: boolean
  received: number
  unreferencedSince: number | null
}

/** 中身を入れている途中の口。`append` は順に呼び、最後に `finish` か `abort` を 1 回呼ぶ */
export type BlobImport = {
  /** 次のかたまりを保存する。最後のかたまりを除いて `blobChunkSize` バイトちょうど */
  append(bytes: Uint8Array): Promise<void>
  /** 番号を決めて、読めるようにする */
  finish(): Promise<{ blob: string; size: number }>
  /** 保存した分を消す */
  abort(): Promise<void>
}

export type BlobStore = Awaited<ReturnType<typeof createBlobStore>>

/**
 * 中身の保存。中身の DB の、中身とかたまりの表を読み書きするのはここだけ。
 * 手元にある中身の一覧 (番号・大きさ・そろったか・取れた量) はメモリにも持ち、書き込みが済んでから直す。
 * 作るときに、入れている途中のまま残った中身の行を消す。
 *
 * かたまりは大きいので、行を消した後に、少しずつ裏で消す。途中で失敗するか閉じても、行の無いかたまりは読まれず、次に作ったときに消える。
 * だから、かたまりを消す失敗は、それを始めた処理の失敗にしない
 *
 * @param options.now 今の時刻 (unix 時刻のミリ秒)
 * @param options.onChanged 手元の様子 (そろった・取れた量・消えた) が変わった中身の番号を知らせる
 */
export async function createBlobStore(
  db: BlobDb,
  {
    now,
    onChanged,
  }: { now: () => number; onChanged: (blobs: readonly string[]) => void }
) {
  /** 番号のある中身。番号 → 様子 */
  const byBlob = new Map<string, Content>()
  /** 今の起動の間に入れた中身 (使われていなくても消さない) */
  const imported = new Set<string>()
  /** 取っている途中の中身の manifest (番号 → 中身の ID と manifest) */
  const manifests = new Map<string, { id: number; manifest: BlobManifest }>()

  let nextId = await db.run(async (store) => {
    await store.sql`DELETE FROM ${contents} WHERE state = 'importing'`.execute()
    const [row] = await store.sql`
      SELECT MAX(
        COALESCE((SELECT MAX(id) FROM ${contents}), 0),
        COALESCE((SELECT MAX(content_id) FROM ${chunks}), 0)
      ) + 1 AS next_id
    `.fetch<{ nextId: number }>()
    const rows = await store.sql`
      SELECT id, blob, size, state, unreferenced_since,
        CASE state WHEN 'partial' THEN (
          SELECT COALESCE(SUM(LENGTH(bytes)), 0) FROM ${chunks} WHERE content_id = id
        ) ELSE size END AS received
      FROM ${contents}
    `.fetch<{
      id: number
      blob: string
      size: number
      state: 'partial' | 'stored'
      unreferencedSince: number | null
      received: number
    }>()
    for (const { blob, state, ...rest } of rows) {
      byBlob.set(blob, { ...rest, stored: state === 'stored' })
    }
    return row!.nextId
  })
  /** かたまりを消す処理を止めるか (閉じるのを待たせない) */
  let stopped = false
  void findOrphans().then(deleteChunks, reportCleanUpFailure)

  function reportCleanUpFailure(error: unknown) {
    if (!stopped) {
      console.error('failed to delete the chunks of removed blobs', error)
    }
  }

  /** 中身の行の無いかたまりの、中身の ID (前に閉じるか落ちるかして、消し終えていないもの) */
  async function findOrphans(): Promise<number[]> {
    const orphans = await db.run((store) =>
      store.sql`
        SELECT DISTINCT content_id FROM ${chunks} AS c
        WHERE NOT EXISTS (SELECT 1 FROM ${contents} WHERE id = c.content_id)
      `.fetch<{ contentId: number }>()
    )
    return orphans.map(({ contentId }) => contentId)
  }

  /** 行を消した中身のかたまりを消し、空いた場所をファイルから返す。失敗は出すだけにする。`stop` で、区切りで止まる */
  async function deleteChunks(contentIds: readonly number[]): Promise<void> {
    try {
      for (const contentId of contentIds) {
        await deleteChunksOf(contentId)
      }
    } catch (error) {
      reportCleanUpFailure(error)
    }
  }

  async function deleteChunksOf(contentId: number): Promise<void> {
    let deleted: number
    do {
      if (stopped) {
        return
      }
      deleted = await db.run(async (store) => {
        const rows = await store.sql`
          DELETE FROM ${chunks} WHERE content_id = ${contentId}
            AND chunk_index IN (
              SELECT chunk_index FROM ${chunks}
              WHERE content_id = ${contentId} LIMIT ${deleteBatchSize}
            )
          RETURNING chunk_index
        `.fetch()
        // 1 ページずつ返る結果を読み切るまで実行される実装があるので、`fetch` で実行する
        await store.sql`PRAGMA incremental_vacuum`.fetch()
        return rows.length
      })
    } while (deleteBatchSize <= deleted)
  }

  /**
   * 中身の行を消したと、メモリの一覧に写す。別の行に替わっていれば何もしない。
   * 消した文と同じ `run` の中で呼ぶ (次に列に入る処理が、消えた行をあるものとして扱わないように)
   */
  function forget(blob: string, id: number) {
    if (byBlob.get(blob)?.id !== id) {
      return
    }
    byBlob.delete(blob)
    manifests.delete(blob)
    onChanged([blob])
  }

  /** 番号の中身のうち `matches` に合うものを消す。行をまとめて消してから、かたまりを消す */
  async function removeContents(
    blobs: readonly string[],
    matches: (content: Content) => boolean
  ): Promise<void> {
    const removed = await db.run(async (store) => {
      const targets = blobs.flatMap((blob) => {
        const content = byBlob.get(blob)
        return content && matches(content) ? [{ blob, id: content.id }] : []
      })
      await store.sql`
        DELETE FROM ${contents}
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify(targets.map(({ id }) => id))}))
      `.execute()
      for (const { blob, id } of targets) {
        imported.delete(blob)
        forget(blob, id)
      }
      return targets.map(({ id }) => id)
    })
    await deleteChunks(removed)
  }

  /** 番号の中身のかたまりが、全部そろっていれば、そろったことにする */
  async function completeIfFull(blob: string, content: Content) {
    if (content.received < content.size) {
      return
    }
    await db.run((store) =>
      store.sql`UPDATE ${contents} SET state = 'stored' WHERE id = ${content.id}`.execute()
    )
    content.stored = true
    manifests.delete(blob)
  }

  return {
    /** 手元の中身の様子。1 つも無ければ undefined */
    get(blob: string): StoredContent | undefined {
      return byBlob.get(blob)
    },
    /** 手元の中身の番号 */
    blobs(): Iterable<string> {
      return byBlob.keys()
    },
    /** 中身を入れ始める */
    async beginImport(): Promise<BlobImport> {
      const id = nextId++
      await db.run((store) =>
        store.sql`INSERT INTO ${contents} (id, state) VALUES (${id}, 'importing')`.execute()
      )
      const hashes: Uint8Array[] = []
      let size = 0
      let committed = false
      return {
        async append(bytes) {
          if (
            bytes.length <= 0 ||
            blobChunkSize < bytes.length ||
            size !== hashes.length * blobChunkSize
          ) {
            throw new Error(
              `every chunk but the last must have ${blobChunkSize} bytes`
            )
          }
          const index = hashes.length
          hashes.push(await hashBlobChunk(bytes))
          size += bytes.length
          await db.run((store) =>
            store.sql`INSERT INTO ${chunks} (content_id, chunk_index, bytes) VALUES (${id}, ${index}, ${bytes})`.execute()
          )
        },
        async finish() {
          const manifest = createManifest(size, hashes)
          const blob = await blobIdOf(manifest)
          const unreferencedSince = now()
          // 同じ中身が手元にそろっていれば、それを使い、入れた分を消す。取っている途中のものは、入れたものに置き換える
          const replaced = await db.run(async (store) => {
            const existing = byBlob.get(blob)
            await store.transaction(async (tx) => {
              if (existing?.stored) {
                await tx.sql`DELETE FROM ${contents} WHERE id = ${id}`.execute()
                await tx.sql`UPDATE ${contents} SET unreferenced_since = ${unreferencedSince} WHERE id = ${existing.id}`.execute()
                return
              }
              if (existing) {
                await tx.sql`DELETE FROM ${contents} WHERE id = ${existing.id}`.execute()
              }
              await tx.sql`
                UPDATE ${contents} SET blob = ${blob}, size = ${size}, manifest = ${manifest},
                  state = 'stored', unreferenced_since = ${unreferencedSince}
                WHERE id = ${id}
              `.execute()
            })
            committed = true
            imported.add(blob)
            manifests.delete(blob)
            if (existing?.stored) {
              existing.unreferencedSince = unreferencedSince
              return id
            }
            byBlob.set(blob, {
              id,
              size,
              stored: true,
              received: size,
              unreferencedSince,
            })
            return existing?.id
          })
          onChanged([blob])
          if (replaced !== undefined) {
            void deleteChunks([replaced])
          }
          return { blob, size }
        },
        async abort() {
          // 確定した後の失敗で、入れ終えた中身を消さない
          if (committed) {
            return
          }
          await db.run((store) =>
            store.sql`DELETE FROM ${contents} WHERE id = ${id}`.execute()
          )
          await deleteChunks([id])
        },
      }
    },
    /** 全部そろった中身の manifest の、`offset` から `length` バイトまで。無ければ null */
    async readManifest(
      blob: string,
      offset: number,
      length: number
    ): Promise<Uint8Array | null> {
      const [row] = await db.run((store) =>
        store.sql`
          SELECT substr(manifest, ${offset + 1}, ${length}) AS bytes
          FROM ${contents} WHERE blob = ${blob} AND state = 'stored'
        `.fetch<{ bytes: Uint8Array }>()
      )
      return row?.bytes ?? null
    },
    /** 全部そろった中身の、`index` 番目のかたまり。無ければ null */
    async readChunk(blob: string, index: number): Promise<Uint8Array | null> {
      const [row] = await db.run((store) =>
        store.sql`
          SELECT c.bytes FROM ${contents} AS b
          INNER JOIN ${chunks} AS c ON c.content_id = b.id
          WHERE b.blob = ${blob} AND b.state = 'stored' AND c.chunk_index = ${index}
        `.fetch<{ bytes: Uint8Array }>()
      )
      return row?.bytes ?? null
    },
    /** 中身を取り始める。`manifest` は番号に合うことを確かめ済みのもの。既に行があれば何もしない */
    async beginFetch(blob: string, manifest: Uint8Array): Promise<void> {
      const parsed = parseManifest(manifest)
      const id = nextId++
      await db.run(async (store) => {
        if (byBlob.has(blob)) {
          return
        }
        await store.sql`
          INSERT INTO ${contents} (id, blob, size, manifest, state)
          VALUES (${id}, ${blob}, ${parsed.size}, ${manifest}, 'partial')
        `.execute()
        const content: Content = {
          id,
          size: parsed.size,
          stored: false,
          received: 0,
          unreferencedSince: null,
        }
        byBlob.set(blob, content)
        manifests.set(blob, { id, manifest: parsed })
      })
      const content = byBlob.get(blob)
      if (content?.id === id) {
        // 空の中身は、かたまりを待たずにそろう
        await completeIfFull(blob, content)
        onChanged([blob])
      }
    },
    /** 取っている途中の中身の、まだ無いかたまり (先頭から順)。取っている途中の行が無ければ undefined */
    async missingChunks(blob: string): Promise<number[] | undefined> {
      const content = byBlob.get(blob)
      if (content === undefined || content.stored) {
        return undefined
      }
      const present = await db.run((store) =>
        store.sql`SELECT chunk_index FROM ${chunks} WHERE content_id = ${content.id}`.fetch<{
          chunkIndex: number
        }>()
      )
      // 全部そろった後、そろった印を付ける前に落ちていた
      await completeIfFull(blob, content)
      const have = new Set(present.map(({ chunkIndex }) => chunkIndex))
      return Array.from(
        { length: blobChunkCount(content.size) },
        (_, i) => i
      ).filter((i) => !have.has(i))
    },
    /**
     * 取ったかたまりを確かめて保存する。最後の 1 つなら、中身がそろったことにする。
     * - `corrupt`: manifest に合わないので保存しなかった
     * - `gone`: 取っている間に、中身が消されたか、入れたものに替わった
     */
    async putChunk(
      blob: string,
      index: number,
      bytes: Uint8Array
    ): Promise<'saved' | 'corrupt' | 'gone'> {
      const content = byBlob.get(blob)
      if (content === undefined || content.stored) {
        return 'gone'
      }
      let entry = manifests.get(blob)
      if (entry?.id !== content.id) {
        const [row] = await db.run((store) =>
          store.sql`SELECT manifest FROM ${contents} WHERE id = ${content.id}`.fetch<{
            manifest: Uint8Array
          }>()
        )
        if (row === undefined) {
          return 'gone'
        }
        entry = { id: content.id, manifest: parseManifest(row.manifest) }
        manifests.set(blob, entry)
      }
      if (!(await entry.manifest.matches(index, bytes))) {
        return 'corrupt'
      }
      const saved = await db.run(async (store) => {
        if (byBlob.get(blob)?.id !== content.id) {
          return false
        }
        const rows = await store.sql`
          INSERT INTO ${chunks} (content_id, chunk_index, bytes)
          VALUES (${content.id}, ${index}, ${bytes})
          ON CONFLICT DO NOTHING RETURNING chunk_index
        `.fetch()
        if (0 < rows.length) {
          content.received += blobChunkSizeAt(content.size, index)
        }
        return true
      })
      if (!saved) {
        return 'gone'
      }
      await completeIfFull(blob, content)
      onChanged([blob])
      return 'saved'
    },
    /** 中身を消す。取っている途中のものも消す */
    remove: (blobs: readonly string[]): Promise<void> =>
      removeContents(blobs, () => true),
    /** 取っている途中の分を消す。その間に全部そろったか、入れたものに替わっていれば、消さない */
    removePartial: (blob: string): Promise<void> =>
      removeContents([blob], ({ stored }) => !stored),
    /** 裏でかたまりを消している処理を止める。中身の DB を閉じる前に呼ぶ (残りは、次に作ったときに消える) */
    stop() {
      stopped = true
    },
    /**
     * 使われている中身の番号に合わせて、使われなくなった時刻を直す (使われていれば空に、使われていなければ、空のときだけ今に)。
     * 使われなくなってから `unreferencedRetentionMs` が過ぎた中身を、その時刻とともに返す
     */
    async markReferenced(
      isReferenced: (blob: string) => boolean
    ): Promise<{ blob: string; since: number }[]> {
      const time = now()
      return await db.run(async (store) => {
        const changed = [...byBlob].flatMap(([blob, content]) => {
          const next = isReferenced(blob)
            ? null
            : (content.unreferencedSince ?? time)
          return next === content.unreferencedSince ? [] : [{ content, next }]
        })
        if (0 < changed.length) {
          await store.sql`
            UPDATE ${contents} SET unreferenced_since = json_extract(c.value, '$.next')
            FROM json_each(${JSON.stringify(changed.map(({ content, next }) => ({ id: content.id, next })))}) AS c
            WHERE ${contents}.id = json_extract(c.value, '$.id')
          `.execute()
          for (const { content, next } of changed) {
            content.unreferencedSince = next
          }
        }
        return [...byBlob].flatMap(([blob, { unreferencedSince }]) =>
          unreferencedSince !== null &&
          unreferencedSince + unreferencedRetentionMs <= time
            ? [{ blob, since: unreferencedSince }]
            : []
        )
      })
    },
    /** 今の起動の間に入れたか */
    isImported(blob: string): boolean {
      return imported.has(blob)
    },
    /** 使われなくなった時刻を今にする (数え直す) */
    async restartRetention(blobs: readonly string[]): Promise<void> {
      const time = now()
      await db.run(async (store) => {
        const targets = blobs.flatMap((blob) => byBlob.get(blob) ?? [])
        await store.sql`
          UPDATE ${contents} SET unreferenced_since = ${time}
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(targets.map(({ id }) => id))}))
        `.execute()
        for (const content of targets) {
          content.unreferencedSince = time
        }
      })
    },
    /**
     * 使われなくなった時刻が、判定のときと同じ中身の行だけを消す (間に入れ直したものは残す)。
     * かたまりは裏で消すので、ログの列の中から呼んでよい
     */
    async removeExpired(
      expired: readonly { blob: string; since: number }[]
    ): Promise<void> {
      const removed = await db.run(async (store) => {
        const rows = await store.sql`
          DELETE FROM ${contents} WHERE id IN (
            SELECT b.id FROM ${contents} AS b
            INNER JOIN json_each(${JSON.stringify(expired)}) AS e
              ON b.blob = json_extract(e.value, '$.blob')
              AND b.unreferenced_since = json_extract(e.value, '$.since')
          )
          RETURNING id, blob
        `.fetch<{ id: number; blob: string }>()
        for (const { blob, id } of rows) {
          forget(blob, id)
        }
        return rows.map(({ id }) => id)
      })
      void deleteChunks(removed)
    },
  }
}
