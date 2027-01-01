import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import {
  BlobsUnavailableError,
  NotJsonError,
  WorkspaceClosedError,
} from '@nomie/client-core/errors.ts'
import { blobRefsIndexDef } from '@nomie/client-core/plugin/builtin/blobRefs/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import {
  blobPluginDefs,
  chunksContent,
  createBlobDevice,
  expectSameBytes,
} from '../../helper/blob-device.ts'
import { filePluginDef } from '../../helper/blob-plugin.ts'
import { createWorkspace, startRelayServer } from '../../helper/c2c.ts'
import { unreachableSettings } from '../../helper/terminal.ts'

const day = 24 * 60 * 60 * 1000

let disposes: (() => Promise<void>)[] = []
let time: number
beforeEach(() => {
  time = Date.UTC(2027, 0, 1)
})
afterEach(async () => {
  for (const dispose of disposes) {
    await dispose()
  }
  disposes = []
  vi.restoreAllMocks()
})

type Options = Parameters<typeof createBlobDevice>[1]

async function createDevice(
  options: Options = {},
  settings: Parameters<typeof createBlobDevice>[0] = unreachableSettings()
) {
  const device = await createBlobDevice(settings, {
    ...options,
    blobOptions: { now: () => time, ...options.blobOptions },
  })
  disposes.push(() => device.dispose())
  return {
    ...device,
    get blobs() {
      return device.blobs
    },
    get plugins() {
      return device.plugins
    },
    get handle() {
      return device.handle
    },
    get terminal() {
      return device.terminal
    },
    /** 参照の読み直しと、使われなくなった中身の片付けが終わるのを待つ */
    async settle() {
      await device.blobs.progress({ wanted: 'testFile' })
    },
    /** `days` 日後に開き直す */
    async reopenAfter(
      days: number,
      plugins?: readonly PluginDefinition<any>[]
    ) {
      await device.setup.host().close()
      time += days * day
      await device.restart(plugins)
      await this.settle()
    },
  }
}

/** どの端末にも無い中身 */
const missingBlob = `b1-${'0'.repeat(64)}`

const save = (blob: string) => [
  { blob, mediaType: 'image/png', size: chunksContent(2).length },
]

describe('使われなくなった中身を消す', () => {
  test('入れたのに記録しなかった中身は、6 日後には残り、8 日後には消える', async () => {
    const a = await createDevice()
    const { blob } = await a.blobs.import(new Blob([chunksContent(2)]))
    await a.reopenAfter(6)
    expect(await a.status(blob)).toBe('stored')
    await a.reopenAfter(2)
    expect(await a.status(blob)).toBe('notRequested')
    const store = await a.setup.storage.openDbFile({ blobsOf: a.folder })
    expect(await store.sql`SELECT content_id FROM blob_chunks`.fetch()).toEqual(
      []
    )
    await store.close()
  })

  test('どの record も使わなくなってから 7 日で消える', async () => {
    const a = await createDevice()
    const content = chunksContent(2)
    const blob = await a.save('f', content)
    await a.save('g', content)
    await a.plugins.file.operator.remove('f')
    await a.settle()
    await a.reopenAfter(8)
    expect(await a.status(blob)).toBe('stored')
    await a.plugins.file.operator.remove('g')
    await a.settle()
    await a.reopenAfter(6)
    expect(await a.status(blob)).toBe('stored')
    await a.reopenAfter(2)
    expect(await a.status(blob)).toBe('notRequested')
  })

  test('また使われたら、数え直す', async () => {
    const a = await createDevice()
    const blob = await a.save('f', chunksContent(2))
    await a.plugins.file.operator.remove('f')
    await a.settle()
    await a.reopenAfter(6)
    await a.plugins.file.operator.save('g', 'g', save(blob))
    await a.settle()
    await a.reopenAfter(2)
    expect(await a.status(blob)).toBe('stored')
  })

  test('起動したまま 7 日を過ぎても、この起動で入れた中身は残る', async () => {
    const a = await createDevice()
    const { blob } = await a.blobs.import(new Blob([chunksContent(2)]))
    time += 8 * day
    await a.plugins.file.operator.save('f', 'f', [])
    await a.settle()
    expect(await a.status(blob)).toBe('stored')
    // 数え直したので、開き直してもすぐには消えない
    await a.reopenAfter(6)
    expect(await a.status(blob)).toBe('stored')
    await a.reopenAfter(1)
    expect(await a.status(blob)).toBe('notRequested')
  })

  test('作り直しで参照が消えても、適用していない operation にある中身は残る', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    const blob = await a.save('f', chunksContent(2))
    // 表の形が違い、consume が必ず失敗する定義に替える (作り直されて、すべて broken になる)
    const brokenDef = {
      ...filePluginDef,
      table: {
        files: createTableDef('testFiles', ({ string }) => ({
          id: { type: string(), notNull: true },
          name: { type: string(), notNull: true },
          extra: { type: string() },
        })),
      },
      consumer: () => ({
        async save() {
          throw new Error('broken')
        },
        async remove() {
          throw new Error('broken')
        },
      }),
    } as unknown as typeof filePluginDef
    const others = [blobPluginDefs.repository, blobPluginDefs.message]
    const restartWith = async (def: typeof filePluginDef, days: number) => {
      await a.setup.host().close()
      time += days * day
      const terminal = await a.setup.restart({
        plugins: [def, ...others] as PluginDefinition<any>[],
      })
      const [entry] = terminal.list()
      if (entry?.status !== 'opened') {
        throw new Error('the workspace is not opened')
      }
      await entry.handle.blobs.progress({ wanted: 'testFile' })
      return entry.handle.blobs
    }
    const blobs = await restartWith(brokenDef, 0)
    expect(await blobs.list({ records: ['f'] })).toEqual([])
    const later = await restartWith(brokenDef, 8)
    expect(await later.states([blob])).toEqual([{ status: 'stored' }])
    const restored = await restartWith(filePluginDef, 1)
    expect(await restored.list({ records: ['f'] })).toMatchObject([
      { blob, state: { status: 'stored' } },
    ])
  })
})

describe('中身の番号の書式', () => {
  test('手元の operator が書式の違う番号を返すと、記録せずに reject する', async () => {
    const a = await createDevice()
    await expect(
      a.plugins.file.operator.save('f', 'f', save('any-string'))
    ).rejects.toThrow('invalid blob ID')
    await a.setup.host().close()
    const store = await a.setup.storage.openDbFile({ workspaceOf: a.folder })
    expect(await store.sql`SELECT id FROM operations`.fetch()).toEqual([])
    expect(await store.sql`SELECT id FROM test_files`.fetch()).toEqual([])
    await store.close()
  })

  test('受信した operation の、後の版の書式の番号は、適用して、取り寄せない', async () => {
    const server = await startRelayServer(48722)
    disposes.push(async () => server.close())
    const { settings, createClient } = createWorkspace(server)
    const asked: string[] = []
    const old = await createClient({ file: filePluginDef })
    // 書式を検査しない版の端末のつもりで、ログに直接書く代わりに、受信させる
    old.c2c.handle({
      getHeldBlobs: async (_, { blobs }) => {
        asked.push(...blobs)
        return { version: 1, blobs: [...blobs] }
      },
    })
    const a = await createDevice({}, settings)
    await old.connect()
    await a.waitForConnected()
    const real = await a.save('g', chunksContent(1))
    const [operation] = await vi.waitFor(async () => {
      const operations = await old.operationLog.exclusive(async () => {
        const { operations } = await old.operationLog.getOperationsAfter(
          { plugins: ['testFile'], summary: {} },
          new Set(['testFile'])
        )
        return operations
      })
      expect(operations).toHaveLength(1)
      return operations
    })
    const forged = {
      ...operation!,
      id: operation!.id.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
      actor: 'forged',
      lamport: 100,
      body: { id: 'f', name: 'f', uses: save('b2-x') },
    }
    await old.pluginRuntime.applyReceived([forged])
    await a.setup.host().close()
    await a.restart()
    await vi.waitFor(async () =>
      expect(await a.blobs.list({ records: ['f'] })).toMatchObject([
        { blob: 'b2-x', state: { status: 'noHolder' } },
      ])
    )
    expect(asked).not.toContain('b2-x')
    expect(await a.status(real)).toBe('stored')
  })
})

describe('中身の DB を開けない', () => {
  /** 中身の DB の、持ち主の形式の記録を、今と違う値に書き換える */
  async function breakFormat(
    a: Awaited<ReturnType<typeof createDevice>>,
    names: string[]
  ) {
    await a.setup.host().close()
    const store = await a.setup.storage.openDbFile({ blobsOf: a.folder })
    for (const name of names) {
      await store.sql`UPDATE table_formats SET format = '{}' WHERE name = ${name}`.execute()
    }
    await store.close()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await a.restart()
  }

  test('形式が違っても、ワークスペースは開き、端末固有の設定は書ける。捨てると取り直し、端末固有の設定は変わらない', async () => {
    const server = await startRelayServer(48723)
    disposes.push(async () => server.close())
    const { settings } = createWorkspace(server)
    const holder = await createDevice({}, settings)
    const blob = await holder.save('f', chunksContent(3))
    const other = await holder.save('g', chunksContent(3, 1))
    const a = await createDevice({}, settings)
    await a.waitForStatus(blob, 'stored')
    await a.waitForStatus(other, 'stored')
    await a.plugins.file.device.setPolicy('manual')
    await a.plugins.file.device.evict([other])
    await breakFormat(a, ['blob_contents'])

    const error = await a.blobs.states([blob]).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(error).toBeInstanceOf(BlobsUnavailableError)
    expect((error as BlobsUnavailableError).reason).toEqual({
      kind: 'formatChanged',
      owner: { kind: 'blob', name: 'blob_contents' },
    })
    await expect(a.blobs.open(blob)).rejects.toBeInstanceOf(
      BlobsUnavailableError
    )
    // 端末固有の設定と、中身を使わない書く関数は、中身の DB を待たない
    await a.plugins.file.device.setPolicy('manual')
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
    await a.plugins.file.device.fetch([blob], { allowMetered: false })
    await a.plugins.message.operator.post('hello', [], null)
    await vi.waitFor(async () =>
      expect(
        await holder.plugins.message.core.getTimeline({ limit: 10 })
      ).toMatchObject([{ text: 'hello' }])
    )

    a.resetChunkWrites()
    await a.blobs.discard()
    await a.waitForStatus(blob, 'stored')
    expect(a.chunkWrites()).toBe(3)
    expectSameBytes(await a.read(blob), chunksContent(3))
    // 頼んでいない中身は、取り方が manual なので取らない
    expect(await a.status(other)).toBe('notRequested')
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
    await a.plugins.message.operator.post('again', [], null)
  })

  test('端末固有の設定は端末固有の DB にあり、捨てても変わらず、作り直した中身の DB に device_settings の表は無い', async () => {
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    await breakFormat(a, ['blob_contents'])
    await a.blobs.discard()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
    await a.setup.host().close()
    const store = await a.setup.storage.openDbFile({ blobsOf: a.folder })
    try {
      expect(
        await store.sql`SELECT name FROM sqlite_schema WHERE name IN ('device_values', 'device_settings')`.fetch()
      ).toEqual([])
    } finally {
      await store.close()
    }
  })

  test('開けている中身の DB も捨てられる', async () => {
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('always')
    const blob = await a.save('f', chunksContent(2))
    await a.blobs.discard()
    expect(await a.plugins.file.device.getPolicy()).toBe('always')
    await a.waitForStatus(blob, 'noHolder')
    expect((await a.blobs.import(new Blob([chunksContent(2)]))).blob).toBe(blob)
    await a.waitForStatus(blob, 'stored')
  })

  test('捨てる途中で DB を消せないと、口は使えないままになり、もう一度捨てると使え、端末固有の値は変わらない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    const { blob } = await a.blobs.import(new Blob([chunksContent(2)]))
    const waiting = a.blobs.open(missingBlob)
    waiting.catch(() => {})
    await a.waitForStatus(missingBlob, 'noHolder')
    const { storage } = a.setup
    const original = storage.deleteBlobDb
    storage.deleteBlobDb = async () => {
      throw new Error('cannot delete')
    }
    await expect(a.blobs.discard()).rejects.toBeInstanceOf(
      BlobsUnavailableError
    )
    await expect(waiting).rejects.toBeInstanceOf(BlobsUnavailableError)
    await expect(a.blobs.states([blob])).rejects.toBeInstanceOf(
      BlobsUnavailableError
    )
    await expect(
      a.blobs.import(new Blob([chunksContent(1)]))
    ).rejects.toBeInstanceOf(BlobsUnavailableError)
    storage.deleteBlobDb = original
    await a.blobs.discard()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
    expect(await a.status(blob)).toBe('notRequested')
    expect((await a.blobs.import(new Blob([chunksContent(2)]))).blob).toBe(blob)
  })

  test('捨てて作り直した DB を開けなくても、次に捨てると使え、端末固有の値は変わらない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    const { storage } = a.setup
    const original = storage.openBlobDb
    storage.openBlobDb = async () => {
      throw new Error('cannot open')
    }
    await expect(a.blobs.discard()).rejects.toBeInstanceOf(
      BlobsUnavailableError
    )
    storage.openBlobDb = original
    await a.blobs.discard()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
  })

  test('捨てて作り直した DB を開けないまま閉じても、端末固有の値は残る', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    const { storage } = a.setup
    const original = storage.openBlobDb
    storage.openBlobDb = async () => {
      throw new Error('cannot open')
    }
    await expect(a.blobs.discard()).rejects.toBeInstanceOf(
      BlobsUnavailableError
    )
    storage.openBlobDb = original
    await a.setup.host().close()
    expect(storage.blobOpenCount(a.folder)).toBe(0)
    await a.restart()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
  })

  test('文が失敗するようになった接続でも、捨てると端末固有の値が残る', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    const { storage } = a.setup
    storage.space.failsStatement = () => true
    const original = storage.openBlobDb
    storage.openBlobDb = async (actorId) => {
      storage.space.failsStatement = () => false
      return await original(actorId)
    }
    await a.blobs.discard()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
  })

  test('入れ始めの文の途中で捨てても、容量の不足とは扱わない', async () => {
    const a = await createDevice()
    await a.plugins.file.operator.save('f', 'f', save(missingBlob))
    await a.waitForStatus(missingBlob, 'noHolder')
    const releases = vi.spyOn(a.setup.storage, 'releaseReserve')
    const stop = a.setup.storage.gate.stop({
      statementsOf: { blobsOf: a.folder },
    })
    const importing = a.blobs.import(new Blob([chunksContent(2)]))
    importing.catch(() => {})
    await stop.reached
    const discarding = a.blobs.discard()
    stop.release()
    await discarding
    await expect(importing).rejects.toThrow()
    expect(releases).not.toHaveBeenCalled()
    await a.waitForStatus(missingBlob, 'noHolder')
  })

  test('捨てている間に閉じても、端末固有の値は残る', async () => {
    const a = await createDevice()
    await a.plugins.file.device.setPolicy('manual')
    const stop = a.setup.storage.gate.stop({ call: 'openBlobDb' })
    const discarding = a.blobs.discard()
    discarding.catch(() => {})
    await stop.reached
    const closing = a.setup.host().close()
    stop.release()
    await closing
    expect(a.setup.storage.blobOpenCount(a.folder)).toBe(0)
    await a.restart()
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
  })

  test('捨てる途中で前の中身の DB を閉じている間に閉じると、中身の DB を消さずに reject する', async () => {
    const a = await createDevice()
    const { storage } = a.setup
    // 作り直した中身の DB の close を、放すまで止められるようにする
    const held = Promise.withResolvers<void>()
    const closeCalled = Promise.withResolvers<void>()
    const original = storage.openBlobDb
    storage.openBlobDb = async (folder) => {
      const connection = await original(folder)
      const close = connection.close
      connection.close = async () => {
        closeCalled.resolve()
        await held.promise
        await close()
      }
      return connection
    }
    await a.blobs.discard()
    const blob = await a.save('f', chunksContent(2))

    const discarding = a.blobs.discard()
    discarding.catch(() => {})
    await closeCalled.promise
    const closing = a.setup.host().close()
    held.resolve()
    await closing

    await expect(discarding).rejects.toThrow()
    storage.openBlobDb = original
    await a.restart()
    expect(await a.status(blob)).toBe('stored')
  })

  test('書き込みの失敗で止まっているとき、捨てると、空きを調べ直して再開してから resolve する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createDevice()
    const { storage } = a.setup
    storage.space.failsStatement = (sql) =>
      sql.includes('INSERT INTO blob_chunks')
    await expect(a.blobs.import(new Blob([chunksContent(1)]))).rejects.toThrow()
    await vi.waitFor(() => expect(storage.space.reserved).toBe(false))
    storage.space.failsStatement = () => false
    // 捨てた後の空きの問い合わせを、放すまで止める
    const free = Promise.withResolvers<number | null>()
    const asked = Promise.withResolvers<void>()
    const originalFree = storage.freeBytes
    storage.freeBytes = () => {
      asked.resolve()
      return free.promise
    }

    let settled = false
    const discarding = a.blobs.discard().finally(() => {
      settled = true
    })
    await asked.promise
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(settled).toBe(false)
    free.resolve(null)
    await discarding
    expect(storage.space.reserved).toBe(true)
    storage.freeBytes = originalFree
  })

  test('空きを調べる間に捨てても、入れられ、取り寄せは止まらない', async () => {
    const a = await createDevice()
    const { storage } = a.setup
    const free = Promise.withResolvers<number | null>()
    const asked = Promise.withResolvers<void>()
    const original = storage.freeBytes
    storage.freeBytes = () => {
      asked.resolve()
      return free.promise
    }
    const importing = a.blobs.import(new Blob([chunksContent(1)]))
    await asked.promise
    await a.blobs.discard()
    storage.freeBytes = original
    free.resolve(null)
    const { blob } = await importing
    expect(await a.status(blob)).toBe('stored')
    await a.plugins.file.operator.save('f', 'f', save(missingBlob))
    await a.waitForStatus(missingBlob, 'noHolder')
  })

  test('中身の DB を持たない版で登録したワークスペースも開き、空で作られる', async () => {
    const a = await createDevice()
    await a.save('f', chunksContent(1))
    await a.setup.host().close()
    await a.setup.storage.deleteBlobDb(a.folder)
    const recordsOf = async (
      target: { workspaceOf: string } | { localOf: string }
    ) => {
      const store = await a.setup.storage.openDbFile(target)
      const rows =
        await store.sql`SELECT * FROM table_formats ORDER BY kind, name`.fetch()
      await store.close()
      return rows
    }
    const readRecords = async () => [
      await recordsOf({ localOf: a.folder }),
      await recordsOf({ workspaceOf: a.folder }),
    ]
    const before = await readRecords()
    await a.restart()
    await a.settle()
    await a.setup.host().close()
    expect(await readRecords()).toEqual(before)
    await a.restart()
    expect(await a.blobs.progress({ records: ['f'] })).toMatchObject({
      stored: { count: 0, bytes: 0 },
      total: { count: 1 },
    })
  })
})

describe('端末の部分', () => {
  test('関数を呼んでも、ログには何も増えない', async () => {
    const a = await createDevice()
    const blob = await a.save('f', chunksContent(1))
    await a.plugins.file.device.setPolicy('manual')
    await a.plugins.file.device.evict([blob])
    await expect(
      a.plugins.file.device.setPolicy('unknown' as never)
    ).rejects.toThrow('invalid policy')
    expect(await a.plugins.file.device.getPolicy()).toBe('manual')
    await a.setup.host().close()
    const store = await a.setup.storage.openDbFile({ workspaceOf: a.folder })
    expect(await store.sql`SELECT type FROM operations`.fetch()).toEqual([
      { type: 'save' },
    ])
    await store.close()
  })

  test('関数の引数にバイト列は渡せない', async () => {
    const a = await createDevice()
    await expect(
      a.plugins.file.device.evict([new Uint8Array(1)] as never)
    ).rejects.toBeInstanceOf(NotJsonError)
    await expect(
      a.plugins.file.operator.save('f', new Uint8Array(1) as never, [])
    ).rejects.toBeInstanceOf(NotJsonError)
  })

  test('一覧を作れなくなっても、前の一覧のまま取り、ほかのプラグインと同期は続く', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const entries = createTableDef('testEntries', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    let fails = false
    const fragileDef = definePlugin()
      .name('testFragile')
      .indexes({ blobRefs: blobRefsIndexDef })
      .table({ entries })
      .schema(({ string, lazy }) => ({
        save: { version: 1, body: { id: string(), blob: lazy() } },
      }))
      .consumer(({ derived }) => ({
        async save(_, { id, blob }) {
          await derived.blobRefs.set(id, [
            { blob, mediaType: 'image/png', size: 1 },
          ])
        },
      }))
      .operation(() => ({ save: (id: string, blob: string) => [{ id, blob }] }))
      .device(() => ({
        async wants({ refs }) {
          if (fails) {
            throw new Error('broken wants')
          }
          return (await refs()).map(({ blob }) => ({
            blob,
            allowMetered: false,
          }))
        },
        actions: {},
      }))
      .define()
    const a = await createDevice({
      plugins: [
        ...Object.values(blobPluginDefs),
        fragileDef,
      ] as PluginDefinition<any>[],
    })
    const { plugins } = await a.terminal.open(unreachableSettings(), {
      fragile: fragileDef,
      file: filePluginDef,
    })
    const handle = a.setup.terminal
      .list()
      .flatMap((entry) => (entry.status === 'opened' ? [entry.handle] : []))[1]!
    const { blob: first } = await a.blobs.import(new Blob([chunksContent(1)]))
    const { blob: second } = await a.blobs.import(
      new Blob([chunksContent(1, 1)])
    )
    await plugins.fragile.operator.save('e', first)
    const statusOf = async (blob: string) =>
      (await handle.blobs.states([blob]))[0]!.status
    await vi.waitFor(async () => expect(await statusOf(first)).toBe('noHolder'))
    fails = true
    await plugins.fragile.operator.save('e2', second)
    await plugins.file.operator.save('f', 'f', save(second))
    await vi.waitFor(async () =>
      expect(await statusOf(second)).toBe('noHolder')
    )
    expect(await statusOf(first)).toBe('noHolder')
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('testFragile'),
      expect.objectContaining({ message: 'broken wants' })
    )
    // 一覧を作れなくなっても、最後の一覧にある中身は、ほかのプラグインから消せない
    await plugins.file.operator.save('f2', 'f2', save(first))
    await plugins.file.device.setPolicy('manual')
    expect(await plugins.file.device.evict([first])).toEqual({ kept: [first] })
  })
})

describe('閉じる・外す', () => {
  test('外すと、中身の DB も消える', async () => {
    const a = await createDevice()
    await a.save('f', chunksContent(2))
    const { storage } = a.setup
    expect(await storage.blobsExist(a.folder)).toBe(true)
    await a.terminal.remove(a.handle.id)
    expect(await storage.exists(a.folder)).toBe(false)
    expect(await storage.blobsExist(a.folder)).toBe(false)
  })

  test('中身の DB を消せないと、その失敗で reject し、一覧からは消え、外す途中の印の残ったフォルダは次の用意で消える', async () => {
    const a = await createDevice()
    const { storage } = a.setup
    const original = storage.deleteBlobDb
    storage.deleteBlobDb = async () => {
      throw new Error('cannot delete')
    }
    await expect(a.terminal.remove(a.handle.id)).rejects.toThrow(
      'cannot delete'
    )
    expect(a.terminal.list()).toEqual([])
    // 中身の DB で止まるので、ワークスペース DB と端末固有の DB は残る
    expect(await storage.blobsExist(a.folder)).toBe(true)
    expect(await storage.exists(a.folder)).toBe(true)
    expect(await storage.localExists(a.folder)).toBe(true)
    storage.deleteBlobDb = original
    const terminal = await a.setup.restart()
    expect(terminal.list()).toEqual([])
    expect(await storage.folderExists(a.folder)).toBe(false)
  })

  test.each(['close', 'remove'] as const)(
    '中身の DB を開いている途中に %s しても、接続が残らない',
    async (kind) => {
      const a = await createDevice()
      const { storage } = a.setup
      const stop = storage.gate.stop({ call: 'openBlobDb' })
      await a.restart()
      await stop.reached
      const waiting = a.blobs.states([])
      waiting.catch(() => {})
      const finished =
        kind === 'close'
          ? a.setup.host().close()
          : a.terminal.remove(a.handle.id)
      // 本体が閉じ始めてから放す (外し始めたら、一覧から除かれる)
      await vi.waitFor(() => expect(a.terminal.list()).toEqual([]))
      stop.release()
      await finished
      await expect(waiting).rejects.toBeInstanceOf(WorkspaceClosedError)
      expect(storage.blobOpenCount(a.folder)).toBe(0)
      expect(await storage.blobsExist(a.folder)).toBe(kind === 'close')
      expect(await storage.exists(a.folder)).toBe(kind === 'close')
    }
  )

  test.each(['close', 'remove'] as const)(
    '%s した後のハンドルの中身の口は、捨てる要求を送らずに WorkspaceClosedError で reject する',
    async (kind) => {
      const a = await createDevice()
      const { handle } = a
      const blobs = a.blobs
      if (kind === 'close') {
        await a.setup.host().close()
      } else {
        await a.terminal.remove(handle.id)
      }
      await vi.waitFor(() =>
        expect(handle.getConnection().status).toBe('closed')
      )

      await expect(blobs.discard()).rejects.toBeInstanceOf(WorkspaceClosedError)
    }
  )

  test('入れている途中に閉じると reject し、開き直すと書きかけは無い', async () => {
    const a = await createDevice()
    let closing: Promise<void> | undefined
    await expect(
      a.blobs.import(new Blob([chunksContent(5)]), {
        onProgress: () => {
          closing ??= a.setup.host().close()
        },
      })
    ).rejects.toBeInstanceOf(WorkspaceClosedError)
    await closing
    expect(a.setup.storage.blobOpenCount(a.folder)).toBe(0)
    await a.restart()
    await a.settle()
    const store = await a.setup.storage.openDbFile({ blobsOf: a.folder })
    expect(await store.sql`SELECT id FROM blob_contents`.fetch()).toEqual([])
    expect(await store.sql`SELECT content_id FROM blob_chunks`.fetch()).toEqual(
      []
    )
    await store.close()
  })
})
