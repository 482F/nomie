import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { SqlStore } from '@my/util/sql-store/interface.ts'
import { prepareBlobDb } from '@nomie/client-core/blob/blob-db.ts'
import {
  blobChunkSize,
  blobIdOf,
  createManifest,
  hashBlobChunk,
} from '@nomie/client-core/blob/blob-id.ts'
import {
  createBlobStore,
  unreferencedRetentionMs,
} from '@nomie/client-core/blob/blob-store.ts'
import { createDeviceValues } from '@nomie/client-core/blob/device-values.ts'
import { prepareLocalDb } from '@nomie/client-core/local-db.ts'
import {
  openStatementGatedConnection,
  openStoreWithConnection,
} from '../../helper/sql-store.ts'

let dir: string
let time = 0
const closers: (() => Promise<void>)[] = []
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nomie-blob-'))
  time = 1_000
})
afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close()
  }
  await rm(dir, { recursive: true })
  vi.restoreAllMocks()
})

/** 端末固有の DB を作って開く (プラグインの端末固有の値の表を持つ) */
async function openLocal() {
  const db = await prepareLocalDb(
    openStatementGatedConnection(join(dir, 'local.sqlite'), async () => {}),
    'create',
    openStoreWithConnection
  )
  closers.push(() => db.close())
  return db
}

/** 同じファイルの中身の DB を開く */
async function open() {
  let raw!: SqlStore
  /** 文の前に呼ぶ (失敗させると、その文が失敗する) */
  const gate = { before: async (_sql: string) => {} }
  const db = await prepareBlobDb(
    openStatementGatedConnection(join(dir, 'blobs.sqlite'), (sql) =>
      gate.before(sql)
    ),
    async (connection) => (raw = await openStoreWithConnection(connection))
  )
  closers.push(() => db.close())
  const changed: string[] = []
  const store = await createBlobStore(db, {
    now: () => time,
    onChanged: (blobs) => changed.push(...blobs),
  })
  return {
    db,
    store,
    gate,
    changed,
    /** 中身の行とかたまりの行の数 */
    async counts() {
      const [row] = await db.run(() =>
        raw.sql`
          SELECT (SELECT COUNT(*) FROM blob_contents) AS contents,
            (SELECT COUNT(*) FROM blob_chunks) AS chunks
        `.fetch<{ contents: number; chunks: number }>()
      )
      return row
    },
    async pageCount() {
      const [row] = await db.run(() =>
        raw.sql`PRAGMA page_count`.fetch<{ pageCount: number }>()
      )
      return row!.pageCount
    },
  }
}
type Opened = Awaited<ReturnType<typeof open>>

/** `seed` ごとに違う中身 */
function contentOf(size: number, seed = 0) {
  return Uint8Array.from({ length: size }, (_, i) => (i * 7 + seed) % 256)
}
function chunksOf(content: Uint8Array) {
  return Array.from(
    { length: Math.ceil(content.length / blobChunkSize) },
    (_, i) => content.slice(i * blobChunkSize, (i + 1) * blobChunkSize)
  )
}
async function put({ store }: Opened, content: Uint8Array) {
  const importing = await store.beginImport()
  for (const chunk of chunksOf(content)) {
    await importing.append(chunk)
  }
  return (await importing.finish()).blob
}
async function read({ store }: Opened, blob: string) {
  const chunks: Uint8Array[] = []
  for (;;) {
    const chunk = await store.readChunk(blob, chunks.length)
    if (chunk === null) {
      return Uint8Array.from(chunks.flatMap((c) => [...c]))
    }
    chunks.push(chunk)
  }
}

describe('中身を入れる', () => {
  test.each([0, 1, blobChunkSize, blobChunkSize * 2 + 5])(
    '%i バイトが往復する',
    async (size) => {
      const opened = await open()
      const content = contentOf(size)
      const blob = await put(opened, content)
      expect(opened.store.get(blob)).toMatchObject({
        size,
        stored: true,
        received: size,
      })
      expect(await read(opened, blob)).toStrictEqual(content)
      const manifest = createManifest(
        size,
        await Promise.all(chunksOf(content).map(hashBlobChunk))
      )
      expect(await opened.store.readManifest(blob, 0, 1000)).toStrictEqual(
        manifest
      )
      expect(await opened.store.readManifest(blob, 3, 4)).toStrictEqual(
        manifest.slice(3, 7)
      )
      const reopened = await open()
      expect(reopened.store.get(blob)?.stored).toBe(true)
    }
  )

  test('同じ中身を 2 回入れても、保存されるのは 1 つ', async () => {
    const opened = await open()
    const content = contentOf(blobChunkSize + 1)
    const blob = await put(opened, content)
    expect(await put(opened, content)).toBe(blob)
    expect(await opened.counts()).toStrictEqual({ contents: 1, chunks: 2 })
    expect(await read(opened, blob)).toStrictEqual(content)
  })

  test('途中でやめると、保存した分が残らない', async () => {
    const opened = await open()
    const importing = await opened.store.beginImport()
    await importing.append(contentOf(blobChunkSize))
    await importing.abort()
    expect(await opened.counts()).toStrictEqual({ contents: 0, chunks: 0 })
  })

  test('途中で落ちると、開き直したときに書きかけが消える', async () => {
    const opened = await open()
    const kept = await put(opened, contentOf(10))
    const importing = await opened.store.beginImport()
    await importing.append(contentOf(blobChunkSize))
    expect(await opened.counts()).toStrictEqual({ contents: 2, chunks: 2 })
    const reopened = await open()
    await vi.waitFor(async () =>
      expect(await reopened.counts()).toStrictEqual({ contents: 1, chunks: 1 })
    )
    expect((await read(reopened, kept)).length).toBe(10)
  })

  test('取りかけの中身を入れたものに替えた後、古いかたまりを消せなくても、入れた中身は残る', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const opened = await open()
    const content = contentOf(blobChunkSize + 5)
    const chunks = chunksOf(content)
    const manifest = createManifest(
      content.length,
      await Promise.all(chunks.map(hashBlobChunk))
    )
    const blob = await blobIdOf(manifest)
    await opened.store.beginFetch(blob, manifest)
    await opened.store.putChunk(blob, 0, chunks[0]!)
    opened.gate.before = async (sql) => {
      if (/DELETE FROM "?blob_chunks/.test(sql)) {
        throw new Error('the disk is full')
      }
    }
    const importing = await opened.store.beginImport()
    for (const chunk of chunks) {
      await importing.append(chunk)
    }
    expect((await importing.finish()).blob).toBe(blob)
    await vi.waitFor(() => expect(errors).toHaveBeenCalled())
    // 確定した後の abort は、何も消さない
    opened.gate.before = async () => {}
    await importing.abort()
    expect(opened.store.get(blob)?.stored).toBe(true)
    expect(await read(opened, blob)).toStrictEqual(content)
    // 消せなかったかたまりは、次に開いたときに消える
    const reopened = await open()
    await vi.waitFor(async () =>
      expect(await reopened.counts()).toStrictEqual({ contents: 1, chunks: 2 })
    )
  })

  test('取っている途中の分だけを消す口は、入れたものに替わっていれば消さない', async () => {
    const opened = await open()
    const stored = await put(opened, contentOf(5))
    const manifest = createManifest(9, [await hashBlobChunk(contentOf(9))])
    await opened.store.beginFetch('b1-x', manifest)
    await opened.store.removePartial(stored)
    await opened.store.removePartial('b1-x')
    expect(await read(opened, stored)).toStrictEqual(contentOf(5))
    expect(opened.store.get('b1-x')).toBeUndefined()
  })

  test('前の起動が書いた行を、状態ごとに読む', async () => {
    // 行に残る状態の名前を固定する (変えると、前の版が書いた行を別の意味で読む)
    const { db } = await open()
    await db.run(async (store) => {
      await store.sql`
        INSERT INTO blob_contents (id, blob, size, manifest, state) VALUES
          (1, 'b1-stored', 3, x'00', 'stored'),
          (2, 'b1-partial', 9, x'00', 'partial'),
          (3, NULL, NULL, NULL, 'importing')
      `.execute()
      await store.sql`
        INSERT INTO blob_chunks (content_id, chunk_index, bytes)
        VALUES (2, 0, x'0102')
      `.execute()
    })
    const { store, counts } = await open()
    expect(store.get('b1-stored')).toMatchObject({ stored: true, received: 3 })
    expect(store.get('b1-partial')).toMatchObject({
      stored: false,
      received: 2,
    })
    expect(await counts()).toStrictEqual({ contents: 2, chunks: 1 })
  })

  test('短いかたまりの後に続けられない', async () => {
    const { store } = await open()
    const importing = await store.beginImport()
    await importing.append(contentOf(3))
    await expect(importing.append(contentOf(3))).rejects.toThrow('every chunk')
    const other = await store.beginImport()
    await expect(other.append(contentOf(blobChunkSize + 1))).rejects.toThrow()
    await expect(other.append(new Uint8Array(0))).rejects.toThrow()
  })
})

describe('中身を取る', () => {
  async function sourceOf(size: number) {
    const content = contentOf(size, 3)
    const chunks = chunksOf(content)
    const manifest = createManifest(
      size,
      await Promise.all(chunks.map(hashBlobChunk))
    )
    return { content, chunks, manifest }
  }

  test('途中で閉じても、残りだけが要る', async () => {
    const { content, chunks, manifest } = await sourceOf(blobChunkSize * 2 + 9)
    const blob = 'b1-x'
    const first = await open()
    await first.store.beginFetch(blob, manifest)
    expect(await first.store.missingChunks(blob)).toStrictEqual([0, 1, 2])
    expect(await first.store.putChunk(blob, 2, chunks[2]!)).toBe('saved')
    expect(await first.store.readChunk(blob, 2)).toBeNull()
    expect(await first.store.readManifest(blob, 0, 10)).toBeNull()
    expect(first.store.get(blob)).toMatchObject({ stored: false, received: 9 })

    const second = await open()
    expect(second.store.get(blob)).toMatchObject({
      stored: false,
      received: 9,
      size: content.length,
    })
    expect(await second.store.missingChunks(blob)).toStrictEqual([0, 1])
    expect(await second.store.putChunk(blob, 0, chunks[0]!)).toBe('saved')
    // 同じかたまりを 2 度保存しても、取れた量は増えない
    expect(await second.store.putChunk(blob, 0, chunks[0]!)).toBe('saved')
    expect(second.store.get(blob)!.stored).toBe(false)
    expect(await second.store.putChunk(blob, 1, chunks[1]!)).toBe('saved')
    expect(second.store.get(blob)).toMatchObject({
      stored: true,
      received: content.length,
    })
    expect(await read(second, blob)).toStrictEqual(content)
    expect(await second.store.missingChunks(blob)).toBeUndefined()
    expect((await open()).store.get(blob)?.stored).toBe(true)
  })

  test('かたまりがそろい、そろった印を書く前に落ちても、続きを求めるとそろう', async () => {
    const { chunks, manifest } = await sourceOf(9)
    const blob = 'b1-x'
    const first = await open()
    await first.store.beginFetch(blob, manifest)
    expect(await first.store.putChunk(blob, 0, chunks[0]!)).toBe('saved')
    await first.db.run((store) =>
      store.sql`UPDATE blob_contents SET state = 'partial'`.execute()
    )
    const { store } = await open()
    expect(store.get(blob)?.stored).toBe(false)
    await store.missingChunks(blob)
    expect(store.get(blob)?.stored).toBe(true)
  })

  test('取り始めたときに知らせる。その前に入れたものに替わっていれば、何もしない', async () => {
    const a = await open()
    const { store, changed } = a
    const { content, manifest } = await sourceOf(9)
    const blob = await blobIdOf(manifest)
    await store.beginFetch(blob, manifest)
    expect(changed).toEqual([blob])
    await put(a, content)
    changed.length = 0
    await store.beginFetch(blob, manifest)
    expect(changed).toEqual([])
    expect(store.get(blob)?.stored).toBe(true)
  })

  test('manifest に合わないかたまりは保存しない', async () => {
    const { chunks, manifest } = await sourceOf(10)
    const { store, counts } = await open()
    await store.beginFetch('b1-x', manifest)
    const broken = chunks[0]!.with(3, chunks[0]![3]! ^ 1)
    expect(await store.putChunk('b1-x', 0, broken)).toBe('corrupt')
    expect(await store.putChunk('b1-x', 1, chunks[0]!)).toBe('corrupt')
    expect(await counts()).toStrictEqual({ contents: 1, chunks: 0 })
  })

  test('空の中身は、かたまりを待たずにそろう', async () => {
    const { manifest } = await sourceOf(0)
    const { store } = await open()
    await store.beginFetch('b1-x', manifest)
    expect(store.get('b1-x')?.stored).toBe(true)
  })

  test('取っている間に消されたか、入れたものに替わったら保存しない', async () => {
    const { content, chunks, manifest } = await sourceOf(blobChunkSize + 1)
    const opened = await open()
    const { store, counts } = opened
    await store.beginFetch('b1-x', manifest)
    await store.putChunk('b1-x', 0, chunks[0]!)
    // 確かめている間に消す
    const putting = store.putChunk('b1-x', 1, chunks[1]!)
    const removing = store.remove(['b1-x'])
    await removing
    expect(await putting).toBe('gone')
    expect(await counts()).toStrictEqual({ contents: 0, chunks: 0 })

    const blob = await put(opened, content)
    await store.remove([blob])
    await store.beginFetch(blob, manifest)
    await store.putChunk(blob, 0, chunks[0]!)
    await put(opened, content)
    expect(await store.putChunk(blob, 1, chunks[1]!)).toBe('gone')
    expect(await counts()).toStrictEqual({ contents: 1, chunks: 2 })
    expect(await read(opened, blob)).toStrictEqual(content)
  })
})

describe('並べて書く', () => {
  test('ほかの処理のトランザクションの失敗に巻き込まれない', async () => {
    const opened = await open()
    const { store, db } = opened
    const importing = await store.beginImport()
    const failing = db.run((raw) =>
      raw.transaction(async (tx) => {
        await tx.sql`CREATE TEMP TABLE scratch (value INTEGER)`.execute()
        await tx.sql`INSERT INTO scratch (value) VALUES (1)`.execute()
        await new Promise((resolve) => setTimeout(resolve, 5))
        throw new Error('rolled back')
      })
    )
    const appended = importing.append(contentOf(5))
    await expect(failing).rejects.toThrow('rolled back')
    await appended
    const { blob } = await importing.finish()
    expect(await read(opened, blob)).toStrictEqual(contentOf(5))
    expect(
      await db.run((raw) =>
        raw.sql`SELECT name FROM sqlite_temp_schema WHERE name = 'scratch'`.fetch()
      )
    ).toEqual([])
  })
})

describe('使われなくなった中身を消す', () => {
  test('使われなくなってから 7 日を過ぎたものを返し、また使えば数え直す', async () => {
    const opened = await open()
    const blob = await put(opened, contentOf(5))
    expect(await opened.store.markReferenced(() => true)).toStrictEqual([])
    time += unreferencedRetentionMs * 2
    expect(await opened.store.markReferenced(() => false)).toStrictEqual([])
    const since = time
    time += unreferencedRetentionMs - 1
    const { store } = await open()
    expect(await store.markReferenced(() => false)).toStrictEqual([])
    time += 1
    expect(await store.markReferenced(() => false)).toStrictEqual([
      { blob, since },
    ])
    expect(await store.markReferenced(() => true)).toStrictEqual([])
    expect(await store.markReferenced(() => false)).toStrictEqual([])
  })

  test('消すと決めた後と、かたまりを消し終える前に同じ中身を入れても、読める', async () => {
    const opened = await open()
    const content = contentOf(blobChunkSize * 20)
    const blob = await put(opened, content)
    time += unreferencedRetentionMs
    const [expired] = await opened.store.markReferenced(() => false)
    // 決めてから、行を消す前に入れる
    await put(opened, content)
    await opened.store.removeExpired([expired!])
    expect((await read(opened, blob)).length).toBe(content.length)

    time += unreferencedRetentionMs
    const again = await opened.store.markReferenced(() => false)
    await opened.store.removeExpired(again)
    expect(opened.store.get(blob)).toBeUndefined()
    // 行を消してから、かたまりを消し終える前に入れる
    await put(opened, content)
    expect((await read(opened, blob)).length).toBe(content.length)
    await vi.waitFor(async () =>
      expect(await opened.counts()).toStrictEqual({ contents: 1, chunks: 20 })
    )
  })

  test('止めると、かたまりを消し終えるのを待たずに区切りで止まり、残りは次に開いたときに消える', async () => {
    const opened = await open()
    const blob = await put(opened, contentOf(blobChunkSize * 40))
    time += unreferencedRetentionMs
    await opened.store.removeExpired(
      await opened.store.markReferenced(() => false)
    )
    opened.store.stop()
    await opened.db.run(async () => {})
    const { chunks, contents } = (await opened.counts())!
    expect(contents).toBe(0)
    expect(chunks).toBeGreaterThan(0)
    const reopened = await open()
    expect(reopened.store.get(blob)).toBeUndefined()
    await vi.waitFor(async () =>
      expect(await reopened.counts()).toStrictEqual({ contents: 0, chunks: 0 })
    )
  })

  test('消した分の場所を、ファイルから返す', async () => {
    const opened = await open()
    const blob = await put(opened, contentOf(blobChunkSize * 20))
    const before = await opened.pageCount()
    await opened.store.remove([blob])
    expect(await opened.counts()).toStrictEqual({ contents: 0, chunks: 0 })
    expect(await opened.pageCount()).toBeLessThan(before / 10)
  })

  test('入れたときと消したときに変わったと知らせる。消すと、今の起動で入れた印も消える', async () => {
    const a = await open()
    const { store, changed } = a
    const blob = await put(a, contentOf(10))
    expect(changed).toEqual([blob])
    expect(store.isImported(blob)).toBe(true)
    await store.remove([blob])
    expect(changed).toEqual([blob, blob])
    // 取り寄せ直したものは、入れたものとして扱わない (使われなくなれば消えるように)
    expect(store.isImported(blob)).toBe(false)
  })

  test('数え直す', async () => {
    const { store, ...opened } = await open()
    const blob = await put({ store, ...opened }, contentOf(5))
    time += unreferencedRetentionMs
    await store.restartRetention([blob, 'b1-unknown'])
    expect(await store.markReferenced(() => false)).toStrictEqual([])
    time += unreferencedRetentionMs
    expect(await store.markReferenced(() => false)).toHaveLength(1)
    expect(store.isImported(blob)).toBe(true)
    expect((await open()).store.isImported(blob)).toBe(false)
  })
})

describe('端末固有の値', () => {
  test('プラグインと鍵ごとに持ち、ほかのプラグインの値は見えない', async () => {
    const db = await openLocal()
    let changed = 0
    const a = createDeviceValues(db, 'a', () => changed++)
    const b = createDeviceValues(db, 'b', () => {})
    await a.set(
      new Map<string, string | { x: number }>([
        ['p:1', { x: 1 }],
        ['p:2', 'two'],
        ['q', 'other'],
      ])
    )
    await b.set(new Map([['p:1', 'b']]))
    expect(changed).toBe(1)
    expect(await a.get('p:1')).toStrictEqual({ x: 1 })
    expect(await a.entries('p:')).toStrictEqual(
      new Map<string, unknown>([
        ['p:1', { x: 1 }],
        ['p:2', 'two'],
      ])
    )
    await a.set(
      new Map([
        ['p:1', undefined],
        ['p:2', 'new'],
      ])
    )
    expect(await a.entries('')).toStrictEqual(
      new Map([
        ['p:2', 'new'],
        ['q', 'other'],
      ])
    )
    expect(await b.get('p:1')).toBe('b')
  })

  test('1 つの文の値の数の上限を超える数の値も、書いて読める', async () => {
    const db = await openLocal()
    const values = createDeviceValues(db, 'p', () => {})
    const count = 12_000
    await values.set(
      new Map(Array.from({ length: count }, (_, i) => [`k:${i}`, 'skip']))
    )
    expect((await values.entries('k:')).size).toBe(count)
  })
})
