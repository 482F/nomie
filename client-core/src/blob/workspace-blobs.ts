import type { SqlConnection, SqlStore } from '@my/util/sql-store/interface.ts'
import { createQueue } from '../queue.ts'
import type { LoadedPlugin } from '../plugin/type.ts'
import type { SearchPage, SearchResult, SearchTree } from '../search.ts'
import {
  BlobsUnavailableError,
  StorageFullError,
  WorkspaceClosedError,
} from '../errors.ts'
import type { OpenFailure } from '../terminal-channel/type.ts'
import { prepareBlobDb, type BlobDb } from './blob-db.ts'
import type { BlobDevice } from './blob-device.ts'
import { isBlobId } from './blob-id.ts'
import type { BlobOptions } from './blob-options.ts'
import type { BlobReferences, OwnedBlobRef } from './blob-references.ts'
import {
  createBlobStore,
  type BlobImport,
  type BlobStore,
} from './blob-store.ts'
import { createBlobSync } from './blob-sync.ts'
import { createDeviceParts, mergeWants, refreshWants } from './device-parts.ts'
import {
  createDeviceValues,
  restoreDeviceValues,
  salvageDeviceValues,
  type DeviceValueRows,
} from './device-values.ts'
import type {
  BlobFilter,
  BlobListItem,
  BlobProgress,
  BlobRecords,
  BlobState,
  BlobTarget,
} from './type.ts'

/** 中身の DB の保存先 (ワークスペースの分) */
export type BlobStorage = {
  /** 開く。無ければ作る */
  open(): Promise<SqlConnection>
  /** 消す。無ければ何もしない。開いている間は呼ばない */
  delete(): Promise<void>
}

/** 検索で ID を集めるときの、1 回の件数 */
const searchPageSize = 1000

type Session = { db: BlobDb; store: BlobStore }

/** 種類が絞り込みに合うか */
function matchesMediaType(
  mediaType: string,
  { mediaTypes }: BlobFilter
): boolean {
  return (
    mediaTypes === undefined ||
    mediaTypes.length <= 0 ||
    mediaTypes.some((pattern) =>
      pattern.endsWith('/*')
        ? mediaType.startsWith(pattern.slice(0, -1))
        : mediaType === pattern
    )
  )
}

export type WorkspaceBlobs = ReturnType<typeof createWorkspaceBlobs>

/**
 * ワークスペース 1 つの、中身 (blob) の口。中身の DB・取り寄せ・プラグインの端末の部分・使われなくなった中身の片付けを組み合わせる。
 * 作ると、中身の DB を開き始める (待たない)。開けなくても、ワークスペースと operation の同期は使える
 *
 * @param options.onChanged 状態の変わった中身を、新しい状態とともに知らせる
 */
export function createWorkspaceBlobs({
  storage,
  openSqlStore,
  describeFailure,
  c2c,
  device,
  references,
  plugins,
  getDependencies,
  coreOf,
  search,
  options,
  onChanged,
}: {
  storage: BlobStorage
  openSqlStore: (connection: SqlConnection) => Promise<SqlStore>
  /** 中身の DB を開けなかった理由を、境を越える値にする */
  describeFailure: (error: unknown) => OpenFailure
  c2c: Parameters<typeof createBlobSync>[0]['c2c']
  device: BlobDevice
  references: BlobReferences
  plugins: readonly LoadedPlugin<any>[]
  /** 自分と推移的な依存先の名前 */
  getDependencies: (plugin: string) => ReadonlySet<string>
  /** 1 回の呼び出しごとに順に読む core */
  coreOf: (plugin: LoadedPlugin<any>) => {}
  search: (
    tree: SearchTree,
    page: SearchPage,
    signal?: AbortSignal
  ) => Promise<SearchResult>
  options: BlobOptions
  onChanged: (changes: { blob: string; state: BlobState }[]) => void
}) {
  let closing = false
  let session: Promise<Session>
  /** 今の中身の DB の手元の中身。開いていなければ undefined */
  let store: BlobStore | undefined
  /** 入れている途中の中身 */
  const imports = new Map<string, BlobImport>()
  /** 捨てて作り直す処理の列 */
  const discarding = createQueue()
  /** 捨てるときに読んで、まだ書き戻していない端末固有の値 (読めなかったら `values` が undefined) */
  let unrestored: { values: DeviceValueRows | undefined } | undefined

  // --- 状態の変化の知らせ ---

  /** 最後に知らせた状態。取っている途中なら受け取った量も持つ */
  const known = new Map<string, BlobState>()
  const dirty = new Set<string>()
  let allDirty = false
  let notifyTimer: ReturnType<typeof setTimeout> | undefined
  /** 進みだけが変わったので、間隔が過ぎるまで待たせているもの。待つ間も、状態の変化はすぐに知らせる */
  const progressed = new Set<string>()
  let progressTimer: ReturnType<typeof setTimeout> | undefined
  let progressNotifiedAt = -Infinity

  function markChanged(blobs: readonly string[] | null) {
    if (closing) {
      return
    }
    if (blobs === null) {
      allDirty = true
    } else {
      for (const blob of blobs) {
        dirty.add(blob)
      }
    }
    notifyTimer ??= setTimeout(notify, 0)
  }

  function notify() {
    notifyTimer = undefined
    const targets = new Set(dirty)
    if (allDirty) {
      for (const blob of [...known.keys(), ...sync.unfinished()]) {
        targets.add(blob)
      }
    }
    dirty.clear()
    allDirty = false
    const now = performance.now()
    const mayNotifyProgress = options.progressMs <= now - progressNotifiedAt
    const changes: { blob: string; state: BlobState }[] = []
    for (const blob of targets) {
      const state = sync.stateOf(blob)
      const before = known.get(blob) ?? { status: 'notRequested' }
      if (state.status === before.status) {
        if (
          state.status !== 'fetching' ||
          before.status !== 'fetching' ||
          state.received === before.received
        ) {
          continue
        }
        if (!mayNotifyProgress) {
          progressed.add(blob)
          continue
        }
      }
      if (state.status === 'fetching') {
        progressNotifiedAt = now
      }
      if (state.status === 'notRequested') {
        known.delete(blob)
      } else {
        known.set(blob, state)
      }
      changes.push({ blob, state })
    }
    if (0 < progressed.size) {
      progressTimer ??= setTimeout(
        () => {
          progressTimer = undefined
          const blobs = [...progressed]
          progressed.clear()
          markChanged(blobs)
        },
        Math.max(0, options.progressMs - (now - progressNotifiedAt))
      )
    }
    if (0 < changes.length) {
      onChanged(changes)
    }
  }

  const sync = createBlobSync({
    c2c,
    device,
    options,
    onStateChanged: markChanged,
  })

  // --- 中身の DB ---

  function assertOpen() {
    if (closing) {
      throw new WorkspaceClosedError()
    }
  }

  /** @param values 作り直した DB に、最初に書く端末固有の値 (既定の設定で取り始めないように、使える前に書く) */
  async function openSession(values?: DeviceValueRows): Promise<Session> {
    const db = await prepareBlobDb(await storage.open(), openSqlStore)
    try {
      if (values) {
        await restoreDeviceValues(db, values)
      }
      const opened = await createBlobStore(db, {
        now: options.now,
        onChanged: (blobs) => {
          if (store === opened) {
            sync.onStoreChanged(blobs)
          }
        },
      })
      return { db, store: opened }
    } catch (error) {
      await db.close()
      throw error
    }
  }

  /** 開き始めた中身の DB を、今のものにする。開けたら、取り寄せと片付けを始める。開けなければ、待っている `open` を失敗させる */
  function useSession(opening: Promise<Session>): void {
    session = opening
    opening.then(
      ({ store: opened }) => {
        if (!closing && session === opening) {
          store = opened
          sync.setStore(opened)
          requestRefresh(null)
        }
      },
      (error: unknown) => {
        if (!closing) {
          console.error('failed to open the blob DB', error)
          sync.failOpens(unavailable(error))
        }
      }
    )
  }

  const unavailable = (error: unknown) =>
    new BlobsUnavailableError({ reason: describeFailure(error) })

  /** 開いた中身の DB を待つ。開けなければ `BlobsUnavailableError` */
  async function ready(): Promise<Session> {
    assertOpen()
    let current: Session
    try {
      current = await session
    } catch (error) {
      assertOpen()
      throw unavailable(error)
    }
    assertOpen()
    return current
  }

  // --- 端末の部分と、参照の読み直し ---

  const parts = createDeviceParts(plugins, (plugin) => ({
    core: coreOf(plugin),
    refs: () => references.ofPlugin(plugin.name),
    // 値を置いている DB は捨てて作り直されることがあるので、呼ぶたびに今のものを使う
    values: {
      get: async (key) => (await valuesOf(plugin.name)).get(key),
      entries: async (prefix) => (await valuesOf(plugin.name)).entries(prefix),
      async set(values) {
        await (await valuesOf(plugin.name)).set(values)
        // 使う人が求めるものを変えた。容量不足で止まっていれば、再開を試みる
        await device.resume()
      },
    },
    drop: (blobs) => drop(plugin.name, blobs),
  }))

  async function valuesOf(plugin: string) {
    const { db } = await ready()
    return createDeviceValues(db, plugin, () =>
      requestRefresh(new Set([plugin]))
    )
  }

  /** 使われている中身 (番号 → 登録された大きさ)。1 度も読めていなければ undefined */
  let referenced: ReadonlyMap<string, number> | undefined
  /** 参照を読み直すか */
  let referencesStale = false
  /** 一覧を作り直すプラグイン */
  const staleParts = new Set<string>()
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let refreshedAt = -Infinity
  /** 読み直しは 1 つずつ行う */
  const refreshing = createQueue()

  /** 変わったプラグイン (null はすべて) に応じて、参照と一覧を読み直す。続けて呼んだ分は、間隔を置いて 1 回にまとめる */
  function requestRefresh(changed: ReadonlySet<string> | null) {
    if (closing) {
      return
    }
    for (const name of parts.keys()) {
      if (
        changed === null ||
        [...getDependencies(name)].some((dependency) => changed.has(dependency))
      ) {
        staleParts.add(name)
      }
    }
    referencesStale ||=
      changed === null ||
      [...references.plugins].some((name) => changed.has(name))
    if (!referencesStale && staleParts.size <= 0) {
      return
    }
    refreshTimer ??= setTimeout(
      () => {
        refreshTimer = undefined
        void refresh()
      },
      Math.max(0, refreshedAt + options.refreshMs - performance.now())
    )
  }

  /** 待っている読み直しを行う。失敗は出すだけにする (次の変化で読み直す) */
  function refresh(): Promise<void> {
    return refreshing(async () => {
      if (
        closing ||
        store === undefined ||
        (!referencesStale && staleParts.size <= 0)
      ) {
        return
      }
      const names = [...staleParts]
      const rereads = referencesStale
      staleParts.clear()
      referencesStale = false
      try {
        const sizes = rereads ? await references.sizes() : undefined
        referenced = sizes ?? referenced
        for (const name of names) {
          await refreshWants(parts.get(name)!).catch((error: unknown) => {
            if (!closing) {
              console.error(
                `failed to list the blobs that ${name} plugin wants on this device`,
                error
              )
            }
          })
        }
        updateWanted()
        if (sizes) {
          await sweep(sizes)
        }
      } catch (error) {
        referencesStale ||= rereads
        if (!closing) {
          console.error('failed to refresh the references of blobs', error)
        }
      } finally {
        refreshedAt = performance.now()
      }
    })
  }

  /** プラグインの一覧の和のうち、使っている record のある中身を、取るものにする */
  function updateWanted() {
    const merged = mergeWants(
      [...parts.values()].map(({ wants }) => wants ?? [])
    )
    sync.setWanted(
      new Map([...merged].filter(([blob]) => referenced?.has(blob)))
    )
  }

  /** 使われなくなってから長く経った中身を消す */
  async function sweep(sizes: ReadonlyMap<string, number>) {
    const current = store
    if (current === undefined) {
      return
    }
    const expired = await current.markReferenced((blob) => sizes.has(blob))
    if (expired.length <= 0) {
      return
    }
    // 確かめてから行を消すまでを、参照の記録と並ばせない
    await references.confirmUnused(expired, async ({ unused, used }) => {
      const removable = unused.filter(({ blob }) => !current.isImported(blob))
      await current.restartRetention(
        [...used, ...unused.filter((c) => !removable.includes(c))].map(
          ({ blob }) => blob
        )
      )
      await current.removeExpired(removable)
    })
  }

  /** 端末の部分に渡す `drop` */
  async function drop(plugin: string, blobs: readonly string[]) {
    const { store: current } = await ready()
    // 消した中身を取り直さないように、頼んだプラグインの一覧を先に作り直す
    staleParts.add(plugin)
    await refresh()
    const others = [...parts.values()].filter((part) => part.plugin !== plugin)
    const kept = new Set<string>()
    for (const { plugin: other, wants } of others) {
      // 一覧をまだ作れていないプラグインが使っている中身は、要るかが分からないので残す
      const needed = wants ?? (await references.ofPlugin(other))
      for (const { blob } of needed) {
        kept.add(blob)
      }
    }
    await current.remove(blobs.filter((blob) => !kept.has(blob)))
    // 空いたので、容量不足で止まっていれば、再開を試みる
    await device.resume()
    return { kept: blobs.filter((blob) => kept.has(blob)) }
  }

  // --- 選んだ record の中身 ---

  async function referencesOf(
    target: BlobRecords,
    filter: BlobFilter,
    signal?: AbortSignal
  ): Promise<OwnedBlobRef[]> {
    const found: OwnedBlobRef[] = []
    const collect = async (ids: readonly string[]) => {
      for (const ref of await references.ofRecords(ids)) {
        if (matchesMediaType(ref.mediaType, filter)) {
          found.push(ref)
        }
      }
    }
    if ('records' in target) {
      await collect(target.records)
      return found
    }
    let before: SearchPage['before']
    for (;;) {
      const { records } = await search(
        target.search,
        { limit: searchPageSize, ...(before ? { before } : {}) },
        signal
      )
      await collect(records.map(({ id }) => id))
      const last = records.at(-1)
      if (last === undefined || records.length < searchPageSize) {
        return found
      }
      const { createdAt, id, source } = last
      before = { createdAt, id, source }
    }
  }

  // --- 入れる ---

  function importOf(id: string): BlobImport {
    assertOpen()
    const importing = imports.get(id)
    if (importing === undefined) {
      throw new Error('there is no such import')
    }
    return importing
  }

  /** 入れている途中の書き込み。失敗したら、書きかけを消して、端末の取り寄せを止める */
  async function writeImport<T>(
    id: string,
    fn: (importing: BlobImport) => Promise<T>
  ): Promise<T> {
    const importing = importOf(id)
    try {
      return await fn(importing)
    } catch (error) {
      if (!closing && imports.delete(id)) {
        await device.reportWriteFailure(error, () => importing.abort())
      }
      assertOpen()
      throw error
    }
  }

  useSession(openSession())

  return {
    /** 今の接続で、取り寄せを許す (operation の同期と同じ時点) */
    allowSync: () => sync.allowSync(),
    /** 読み込んだプラグインの変化 (plugin-runtime の `changed`) を受ける */
    onPluginsChanged: (names: readonly string[]) =>
      requestRefresh(new Set(names)),
    /** 端末の部分の、画面から呼ぶ関数の名前 */
    deviceFnsOf: (plugin: string): string[] =>
      Object.keys(parts.get(plugin)?.part.actions ?? {}),
    /** 端末の部分の関数を呼ぶ */
    async callDevice(
      plugin: string,
      fn: string,
      args: unknown[]
    ): Promise<unknown> {
      assertOpen()
      const actions = parts.get(plugin)?.part.actions
      const action =
        actions && Object.hasOwn(actions, fn) ? actions[fn] : undefined
      if (action === undefined) {
        throw new Error(
          `there is no device function '${fn}' in ${plugin} plugin`
        )
      }
      await ready()
      return await action(...args)
    },

    /**
     * 中身を入れ始め、入れる口の ID を返す。`size` は中身の大きさ (バイト)。
     * 空き容量が足りないと分かっているか、予備の場所を取れなければ、書き始める前に `StorageFullError` で失敗する
     */
    async beginImport(size: number): Promise<string> {
      await ready()
      if (!(await device.prepareImport(size))) {
        throw new StorageFullError()
      }
      // 空きを調べる間に、捨てて作り直されていることがある
      const { store: current } = await ready()
      let importing: BlobImport
      try {
        importing = await current.beginImport()
      } catch (error) {
        assertOpen()
        // 捨てるために閉じた DB への書き込みなら、容量の不足ではない
        if (store === current) {
          await device.reportWriteFailure(error, async () => {})
        }
        throw error
      }
      assertOpen()
      // 書いている間に捨てられた。前の DB の口を残すと、次の書き込みの失敗を容量の不足と取り違える
      if (store !== current) {
        throw new Error('the blob DB was discarded during the import')
      }
      const id = crypto.randomUUID()
      imports.set(id, importing)
      return id
    },
    /** 次のかたまりを保存する (最後を除いて `blobChunkSize` バイトちょうど) */
    appendImport: (id: string, bytes: Uint8Array): Promise<void> =>
      writeImport(id, (importing) => importing.append(bytes)),
    /** 入れ終えて、番号を返す */
    async finishImport(id: string): Promise<{ blob: string; size: number }> {
      const result = await writeImport(id, (importing) => importing.finish())
      imports.delete(id)
      sync.announce()
      return result
    },
    /** 入れるのをやめて、保存した分を消す。無ければ何もしない */
    async abortImport(id: string): Promise<void> {
      const importing = imports.get(id)
      imports.delete(id)
      if (!closing) {
        await importing?.abort()
      }
    },

    /** 手元に無ければ何より先に取り、そろったら大きさを返す。渡せる端末がいなければ、来るまで待つ */
    async open(blob: string, signal: AbortSignal): Promise<{ size: number }> {
      if (!isBlobId(blob)) {
        throw new Error('invalid blob ID')
      }
      await ready()
      await sync.open(blob, signal)
      // 待つ間に、捨てて作り直されていることがある
      const { store: current } = await ready()
      const content = current.get(blob)
      if (!content?.stored) {
        throw new Error('the blob was deleted from this device')
      }
      return { size: content.size }
    },
    /** 手元にそろっている中身の、`index` 番目のかたまり */
    async readChunk(blob: string, index: number): Promise<Uint8Array> {
      const { store: current } = await ready()
      const bytes = await current.readChunk(blob, index)
      if (bytes === null) {
        throw new Error('the blob was deleted from this device')
      }
      return bytes
    },
    async states(blobs: readonly string[]): Promise<BlobState[]> {
      await ready()
      return blobs.map((blob) => sync.stateOf(blob))
    },
    /** 選んだ record の使う中身を、状態とともに返す */
    async list(
      target: BlobRecords,
      filter: BlobFilter,
      signal?: AbortSignal
    ): Promise<BlobListItem[]> {
      const { store: current } = await ready()
      return (await referencesOf(target, filter, signal)).map((ref) => ({
        ...ref,
        size: current.get(ref.blob)?.size ?? ref.size,
        state: sync.stateOf(ref.blob),
      }))
    },
    /** まとまりの、手元にそろった分と全体 */
    async progress(
      target: BlobTarget,
      filter: BlobFilter,
      signal?: AbortSignal
    ): Promise<BlobProgress> {
      const { store: current } = await ready()
      const sizes = new Map<string, number>()
      if ('wanted' in target) {
        const part = parts.get(target.wanted)
        if (part === undefined) {
          throw new Error(`${target.wanted} plugin has no device part`)
        }
        // 開いた直後か、設定を変えた直後でも、今の一覧で答える
        await refresh()
        const wants = new Set(part.wants?.map(({ blob }) => blob))
        for (const ref of await references.ofPlugin(target.wanted)) {
          if (wants.has(ref.blob) && matchesMediaType(ref.mediaType, filter)) {
            sizes.set(ref.blob, ref.size)
          }
        }
      } else {
        for (const { blob, size } of await referencesOf(
          target,
          filter,
          signal
        )) {
          sizes.set(blob, size)
        }
      }
      const progress: BlobProgress = {
        stored: { count: 0, bytes: 0 },
        total: { count: 0, bytes: 0 },
      }
      for (const [blob, registeredSize] of sizes) {
        const content = current.get(blob)
        progress.total.count++
        progress.total.bytes += content?.size ?? registeredSize
        progress.stored.count += content?.stored ? 1 : 0
        progress.stored.bytes += content?.received ?? 0
      }
      return progress
    },
    /**
     * 中身の DB だけを捨てて、空で作り直す (開けなかったときにも使う)。要る中身は、つながっている端末から取り直す。
     * この端末にしか無い中身は失う。プラグインの端末固有の値は、読めれば写して残し、残せたかを返す。
     * 途中で失敗したら、中身の口は使えないままになり、もう一度呼べる (読めた端末固有の値は、書き戻せるまで覚えておく)
     */
    discard(): Promise<{ deviceValues: 'kept' | 'lost' }> {
      return discarding(async () => {
        assertOpen()
        store = undefined
        referenced = undefined
        sync.setStore(undefined)
        imports.clear()
        // 作り直し終えるまで、ほかの口は待つ
        const rebuilding = rebuild(session)
        useSession(rebuilding)
        try {
          await rebuilding
        } catch (error) {
          assertOpen()
          throw unavailable(error)
        }
        const kept = unrestored?.values !== undefined
        unrestored = undefined
        // 使う人の操作なので、書き込みの失敗で止まっていれば、再開を試みる
        await device.resume()
        return { deviceValues: kept ? 'kept' : 'lost' }
      })
    },
    /**
     * 閉じる。取り寄せを止め、待っている `open` と入れている途中のものを `WorkspaceClosedError` で決着させ、
     * 走っている処理を待って、中身の DB を閉じる。捨てるのに失敗したままなら、覚えている端末固有の値を書き戻してから閉じる
     */
    async close(): Promise<void> {
      closing = true
      sync.stop(new WorkspaceClosedError())
      clearTimeout(notifyTimer)
      clearTimeout(progressTimer)
      clearTimeout(refreshTimer)
      await discarding(async () => {})
      await refreshing(async () => {})
      const opened = await session
        .catch(async () => {
          const values = unrestored?.values
          return values && (await openSession(values))
        })
        .catch((error: unknown) => {
          console.error('failed to write back the device values', error)
          return undefined
        })
      opened?.store.stop()
      await opened?.db.close()
    },
  }

  /** 今の中身の DB を閉じて消し、端末固有の値だけを写した空の DB を開く */
  async function rebuild(previous: Promise<Session>): Promise<Session> {
    const opened = await previous.catch(() => undefined)
    opened?.store.stop()
    const read = await opened?.db.run(salvageDeviceValues)
    await opened?.db.close()
    const values = unrestored ? unrestored.values : (read ?? (await salvage()))
    // 消し始めた後は、閉じる途中でも、値を書き戻すところまで行う
    assertOpen()
    if (values) {
      unrestored = { values }
    }
    await storage.delete()
    unrestored = { values }
    return await openSession(values)
  }

  /**
   * 中身の DB を開き直して、端末固有の値を読む。形式の違いで開けなかったか、開いていた接続が壊れていて読めなかったときに、
   * この表だけは読めることがある
   */
  async function salvage() {
    let connection: SqlConnection
    try {
      connection = await storage.open()
    } catch {
      return undefined
    }
    try {
      return await salvageDeviceValues(await openSqlStore(connection))
    } catch {
      return undefined
    } finally {
      await connection.close()
    }
  }
}
