import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import {
  blobChunkSize,
  blobIdOf,
  createManifest,
} from '@nomie/client-core/blob/blob-id.ts'
import {
  StorageFullError,
  WorkspaceClosedError,
} from '@nomie/client-core/errors.ts'
import { keepAll } from '@nomie/client-core/plugin/device/keep-all.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import type { BlobState } from '@nomie/client-core/terminal-channel/connect.ts'
import {
  blobPluginDefs as defs,
  blobSource,
  chunksContent,
  createBlobDevice,
  expectSameBytes,
  fastBlobs,
  fastReconnect,
} from '../../helper/blob-device.ts'
import { filePluginDef } from '../../helper/blob-plugin.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../../helper/c2c.ts'
import {
  setupFileTerminal,
  unreachableSettings,
} from '../../helper/terminal.ts'

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48721)
})
afterAll(() => server.close())

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes) {
    await dispose()
  }
  disposes = []
  vi.restoreAllMocks()
})

const createDevice = async (...args: Parameters<typeof createBlobDevice>) => {
  const device = await createBlobDevice(...args)
  disposes.push(() => device.dispose())
  return device
}
type Workspace = ReturnType<typeof createWorkspace>
type Setting = Parameters<typeof createBlobDevice>[1]

/** つながらない端末 */
const createOfflineDevice = (options?: Setting) =>
  createDevice(unreachableSettings(), options)

/** 応答を待っていたかたまりが届き終えた後、もう取っていないことを確かめる */
async function expectStopped(device: { chunkWrites(): number }, total: number) {
  // 混んだ機械では、待っていた分の届くのが遅れるので、増えなくなるまで待つ
  let written: number
  do {
    written = device.chunkWrites()
    await new Promise((resolve) => setTimeout(resolve, 150))
  } while (device.chunkWrites() !== written)
  expect(written).toBeLessThan(total)
}

const newWorkspace = () => createWorkspace(server)

describe('入れて、取る', () => {
  test('ほかの端末に届き、開いて読める。どちらの端末で入れても番号は同じ', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const content = chunksContent(3)
    const progress: number[] = []
    const { blob, size } = await a.blobs.import(new Blob([content]), {
      onProgress: (imported) => progress.push(imported),
    })
    expect(size).toBe(content.length)
    expect(progress).toEqual([blobChunkSize, blobChunkSize * 2, content.length])
    await a.plugins.file.operator.save('f', 'f', [
      { blob, mediaType: 'image/png', size },
    ])
    await b.waitForStatus(blob, 'stored')
    expectSameBytes(await b.read(blob), content)
    expect(b.chunkWrites()).toBe(3)
    expect((await b.blobs.import(new Blob([content]))).blob).toBe(blob)
    // 空の中身も届く
    const empty = await a.save('empty', new Uint8Array(0))
    await b.waitForStatus(empty, 'stored')
    expect(await b.read(empty)).toHaveLength(0)
  })

  test('途中で中止すると、中止の理由で reject し、保存した分が残らない', async () => {
    const a = await createOfflineDevice()
    const controller = new AbortController()
    const reason = new Error('stop')
    await expect(
      a.blobs.import(new Blob([chunksContent(5)]), {
        signal: controller.signal,
        onProgress: () => controller.abort(reason),
      })
    ).rejects.toBe(reason)
    const store = await a.setup.storage.openDbFile({ blobsOf: a.folder })
    expect(await store.sql`SELECT * FROM blob_contents`.fetch()).toEqual([])
    expect(await store.sql`SELECT content_id FROM blob_chunks`.fetch()).toEqual(
      []
    )
    await store.close()
  })

  test('番号の書式でないものは開けない', async () => {
    const a = await createOfflineDevice()
    await expect(a.blobs.open('any-string')).rejects.toThrow('invalid blob ID')
  })
})

describe('再開', () => {
  const chunkCount = 40

  test('途中で相手が抜けても、同じ中身を持つ別の端末から残りだけを取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const c = await createDevice(settings)
    const content = chunksContent(chunkCount)
    const blob = await a.save('f', content)
    await c.waitForStatus(blob, 'stored')
    // c は、a が抜けるまで渡せないことにする (従量制)
    await c.terminal.setMetered(true)
    const b = await createDevice(settings)
    b.onChunk((writes) => {
      if (writes === 10) {
        void a.setup.host().close()
        void c.terminal.setMetered(false)
      }
    })
    await b.waitForStatus(blob, 'stored')
    expect(b.chunkWrites()).toBe(chunkCount)
    expectSameBytes(await b.read(blob), content)
  })

  test('受け取る側が閉じて開き直しても、残りだけを取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const content = chunksContent(chunkCount)
    const blob = await a.save('f', content)
    const b = await createDevice(settings)
    const reached = Promise.withResolvers<void>()
    b.onChunk((writes) => {
      if (writes === 10) {
        reached.resolve()
      }
    })
    await reached.promise
    await b.restart()
    await b.waitForStatus(blob, 'stored')
    expect(b.chunkWrites()).toBe(chunkCount)
    expectSameBytes(await b.read(blob), content)
  })

  test('送る側が閉じて戻ると、受け取る側は開いたままで残りだけを取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const content = chunksContent(chunkCount)
    const blob = await a.save('f', content)
    const b = await createDevice(settings)
    let restarting: Promise<void> | undefined
    b.onChunk((writes) => {
      if (writes === 10) {
        restarting = a.restart()
      }
    })
    await b.waitForStatus(blob, 'stored')
    await restarting
    expect(b.chunkWrites()).toBe(chunkCount)
    expectSameBytes(await b.read(blob), content)
  })
})

describe('相手の失敗', () => {
  /** 中身を使う record だけを記録した端末 */
  async function createReceiver(
    settings: Workspace['settings'],
    blob: string,
    options?: Setting
  ) {
    const device = await createDevice(settings, options)
    await device.plugins.file.operator.save('f', 'f', [
      { blob, mediaType: 'image/png', size: 1 },
    ])
    return device
  }

  test('壊れたかたまりは保存せず、その相手から取らない', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(3))
    let requests = 0
    await workspace.joinProbe({
      ...source.handlers,
      async getBlobChunk(_, { index }) {
        requests++
        const bytes = source.chunks[index]!.slice()
        bytes[0]! ^= 1
        return { version: 1, bytes }
      },
    })
    const b = await createReceiver(workspace.settings, source.blob)
    await vi.waitFor(() => expect(requests).toBeGreaterThan(0))
    await b.waitForStatus(source.blob, 'noHolder')
    // 正しいものを持つ端末がつながると、そこから取る
    const before = requests
    await workspace.joinProbe(source.handlers)
    await b.waitForStatus(source.blob, 'stored')
    expect(requests).toBe(before)
    expect(b.chunkWrites()).toBe(3)
  })

  test('番号に合わない manifest を受け入れない', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(3))
    const other = await blobSource(chunksContent(3, 1))
    await workspace.joinProbe({
      ...source.handlers,
      getBlobManifest: other.handlers.getBlobManifest,
    })
    const b = await createReceiver(workspace.settings, source.blob)
    await b.waitForStatus(source.blob, 'noHolder')
    expect(b.chunkWrites()).toBe(0)
  })

  test('相手が 1 台だけで応答が途切れても、間をおいて続きを取る', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(6))
    const failedAt: number[] = []
    let sent = 0
    await workspace.joinProbe({
      ...source.handlers,
      async getBlobChunk(_, { index }) {
        if (2 <= sent && failedAt.length < 7) {
          failedAt.push(performance.now())
          throw new Error('interrupted')
        }
        sent++
        return { version: 1, bytes: source.chunks[index]! }
      },
    })
    const b = await createReceiver(workspace.settings, source.blob, {
      blobOptions: { retryInitialMs: 40, retryMaxMs: 100 },
    })
    await b.waitForStatus(source.blob, 'stored')
    expect(b.chunkWrites()).toBe(6)
    // 間は 40 → 80 → 100 (上限) → 100 ...。最初の失敗だけは、並べて求めた 2 つが続けて失敗しうる。その間に 1 つ届くと 40 から数え直す。
    // 倍にしなければ全体は 240 ほどで、上限が無ければ最後の間は 640 を超える
    expect(failedAt).toHaveLength(7)
    expect(failedAt[6]! - failedAt[0]!).toBeGreaterThan(340)
    expect(failedAt[6]! - failedAt[5]!).toBeGreaterThan(95)
    expect(failedAt[6]! - failedAt[5]!).toBeLessThan(500)
  })

  test('応答しない相手は、上限の時間で失敗にする', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(2))
    let hanging = true
    await workspace.joinProbe({
      ...source.handlers,
      async getBlobChunk(_, { index }) {
        if (hanging) {
          hanging = false
          await new Promise((resolve) => setTimeout(resolve, 300))
        }
        return { version: 1, bytes: source.chunks[index]! }
      },
    })
    const b = await createReceiver(workspace.settings, source.blob, {
      blobOptions: { responseTimeoutMs: 100 },
    })
    await b.waitForStatus(source.blob, 'stored')
  })

  test('通信の版の違う相手からは取らず、聞き直さない', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(2))
    let asked = 0
    await workspace.joinProbe({
      ...source.handlers,
      async getHeldBlobs() {
        asked++
        return { version: 2, blobs: [source.blob] } as never
      },
    })
    const b = await createReceiver(workspace.settings, source.blob)
    await vi.waitFor(() => expect(asked).toBe(1))
    await b.waitForStatus(source.blob, 'noHolder')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toBe(1)
  })

  test('blob を知らない端末がいても、中身と operation が届く', async () => {
    const workspace = newWorkspace()
    // blob のメソッドを登録しない端末 (前の版)
    const old = await workspace.join({ file: filePluginDef })
    const a = await createDevice(workspace.settings)
    const b = await createDevice(workspace.settings)
    const blob = await a.save('f', chunksContent(2))
    await b.waitForStatus(blob, 'stored')
    // a の保存した 1 件だけが届く (actorId はフォルダの ID と別なので、件数で見る)
    await vi.waitFor(async () => {
      const summary = await old.operationLog.exclusive(() =>
        old.operationLog.getSummary(['testFile'])
      )
      expect(Object.values(summary['testFile'] ?? {})).toEqual([1])
    })
  })

  test('版の違う要求には渡さず、形の違う要求は失敗にする', async () => {
    const workspace = newWorkspace()
    const a = await createDevice(workspace.settings)
    const blob = await a.save('f', chunksContent(2))
    const probe = await workspace.joinProbe({})
    await vi.waitFor(() => expect(probe.allyIds.size).toBe(1))
    const sender = probe.senderToSoleAlly()
    const responseOf = async (
      call: Promise<{ responses: { [id in string]: unknown } }>
    ) => (await call).responses[probe.soleAllyId()]
    const base = { version: 1, allowMetered: false } as const
    expect(
      await responseOf(sender.getHeldBlobs({ ...base, blobs: [blob, 'b1-x'] }))
    ).toEqual({ succeeded: true, value: { version: 1, blobs: [blob] } })
    for (const [call, value] of [
      [
        sender.getHeldBlobs({ ...base, version: 2 as 1, blobs: [blob] }),
        { version: 1, blobs: [] },
      ],
      [
        sender.getBlobManifest({ ...base, version: 2 as 1, blob, offset: 0 }),
        { version: 1, bytes: null },
      ],
      [
        sender.getBlobChunk({ ...base, version: 2 as 1, blob, index: 0 }),
        { version: 1, bytes: null },
      ],
    ] as const) {
      expect(await responseOf(call)).toEqual({ succeeded: true, value })
    }
    for (const call of [
      sender.getHeldBlobs({ ...base, blobs: [1 as never] }),
      sender.getHeldBlobs({
        ...base,
        blobs: Array.from({ length: 1001 }, () => blob),
      }),
      sender.getBlobManifest({ ...base, blob, offset: 0.5 }),
      sender.getBlobChunk({ ...base, blob, index: '0' as never }),
    ]) {
      expect(await responseOf(call)).toMatchObject({ succeeded: false })
    }
  })

  test('相手の中身の DB が後から開いても、つなぎ直さずに取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(2))
    const b = await createDevice(settings)
    await b.waitForStatus(blob, 'stored')
    await b.plugins.file.device.setPolicy('manual')
    await b.plugins.file.device.evict([blob])
    // a は、中身の DB を開く前につながる
    const stop = a.setup.storage.gate.stop({ call: 'openBlobDb' })
    await a.restart()
    await a.waitForConnected()
    await b.plugins.file.device.fetch([blob], { allowMetered: false })
    await b.waitForStatus(blob, 'noHolder')
    stop.release()
    await b.waitForStatus(blob, 'stored')
  })
})

describe('端末に 1 本の列', () => {
  test('3 つのワークスペースで同時に取っても、待つかたまりの要求は 2 つまで', async () => {
    let waiting = 0
    let max = 0
    const workspaces = [newWorkspace(), newWorkspace(), newWorkspace()]
    const sources = await Promise.all(
      workspaces.map((_, i) => blobSource(chunksContent(6, i)))
    )
    for (const [i, workspace] of workspaces.entries()) {
      const source = sources[i]!
      await workspace.joinProbe({
        ...source.handlers,
        async getBlobChunk(_, { index }) {
          waiting++
          max = Math.max(max, waiting)
          await new Promise((resolve) => setTimeout(resolve, 3))
          waiting--
          return { version: 1, bytes: source.chunks[index]! }
        },
      })
    }
    const setup = await setupFileTerminal({
      plugins: Object.values(defs) as PluginDefinition<any>[],
      reconnect: fastReconnect,
      blobOptions: fastBlobs,
    })
    disposes.push(() => setup.dispose())
    await Promise.all(
      workspaces.map(async ({ settings }, i) => {
        const { handle, plugins } = await setup.terminal.open(settings, defs)
        const { blob } = sources[i]!
        await plugins.file.operator.save('f', 'f', [
          { blob, mediaType: 'image/png', size: 1 },
        ])
        await vi.waitFor(
          async () =>
            expect(await handle.blobs.states([blob])).toEqual([
              { status: 'stored' },
            ]),
          { timeout: 5000 }
        )
      })
    )
    expect(max).toBe(2)
  })

  test('応答の遅い相手には、1 つずつ求める', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(3))
    let waiting = 0
    let max = 0
    await workspace.joinProbe({
      ...source.handlers,
      async getBlobChunk(_, { index }) {
        waiting++
        max = Math.max(max, waiting)
        await new Promise((resolve) => setTimeout(resolve, 220))
        waiting--
        return { version: 1, bytes: source.chunks[index]! }
      },
    })
    const b = await createDevice(workspace.settings)
    const content = b.blobs.open(source.blob)
    expect((await content).size).toBe(chunksContent(3).length)
    expect(max).toBe(1)
  })

  test('取っている間に投稿しても、取り終わるのを待たずに届く', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(3))
    const released = Promise.withResolvers<void>()
    await workspace.joinProbe({
      ...source.handlers,
      async getBlobChunk(_, { index }) {
        await released.promise
        return { version: 1, bytes: source.chunks[index]! }
      },
    })
    const a = await createDevice(workspace.settings)
    const b = await createDevice(workspace.settings)
    const opened = b.blobs.open(source.blob)
    await b.waitForStatus(source.blob, 'fetching')
    await b.plugins.file.operator.save('during', 'during', [])
    await vi.waitFor(async () => {
      const { records } = await a.handle.search(
        { kind: 'plugin', name: 'testFile', query: 'named', args: ['during'] },
        { limit: 1 }
      )
      expect(records).toHaveLength(1)
    })
    expect(await b.status(source.blob)).toBe('fetching')
    released.resolve()
    await opened
  })

  test('画面が開いたものを、一覧の順より先に取る', async () => {
    const workspace = newWorkspace()
    const first = await blobSource(chunksContent(20))
    const urgent = await blobSource(chunksContent(3, 1))
    const order: string[] = []
    const started = Promise.withResolvers<void>()
    const byBlob = new Map(
      [first, urgent].map((source) => [source.blob, source])
    )
    await workspace.joinProbe({
      getHeldBlobs: async (_, { blobs }) => ({
        version: 1,
        blobs: blobs.filter((blob) => byBlob.has(blob)),
      }),
      getBlobManifest: async (_, request) =>
        byBlob.get(request.blob)!.handlers.getBlobManifest(_, request),
      async getBlobChunk(_, request) {
        order.push(request.blob)
        if (order.length === 3) {
          started.resolve()
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
        return byBlob.get(request.blob)!.handlers.getBlobChunk(_, request)
      },
      blobsMayBeAvailable: async () => ({ version: 1 }),
    })
    const b = await createReceiver(workspace.settings, first.blob)
    await started.promise
    await b.blobs.open(urgent.blob)
    expect(await b.status(first.blob)).toBe('fetching')
    await b.waitForStatus(first.blob, 'stored')
    expect(order.filter((blob) => blob === first.blob)).toHaveLength(20)
  })

  async function createReceiver(settings: Workspace['settings'], blob: string) {
    const device = await createDevice(settings)
    await device.plugins.file.operator.save('f', 'f', [
      { blob, mediaType: 'image/png', size: 1 },
    ])
    return device
  }
})

describe('従量制', () => {
  test('従量制と知らされると今のかたまりで止まり、外れると続きから取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(20))
    const b = await createDevice(settings)
    let metered: Promise<void> | undefined
    b.onChunk((writes) => {
      if (writes === 5) {
        metered = b.terminal.setMetered(true)
      }
    })
    await b.waitForStatus(blob, 'metered')
    await metered
    await expectStopped(b, 20)
    await b.terminal.setMetered(false)
    await b.waitForStatus(blob, 'stored')
    expect(b.chunkWrites()).toBe(20)
  })

  test('知る手段があるとした端末は、知らされるまで取らない', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(2))
    const b = await createDevice(settings, { metering: 'reported' })
    await b.waitForStatus(blob, 'metered')
    expect(b.chunkWrites()).toBe(0)
    await b.terminal.setMetered(false)
    await b.waitForStatus(blob, 'stored')
  })

  test('従量制の端末だけが持つ中身は、外れるまで渡されない。開けば渡される', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(2))
    const opened = await a.save('g', chunksContent(2, 1))
    await a.terminal.setMetered(true)
    const b = await createDevice(settings)
    await b.waitForStatus(blob, 'noHolder')
    expectSameBytes(await b.read(opened), chunksContent(2, 1))
    expect(await b.status(blob)).toBe('noHolder')
    await a.terminal.setMetered(false)
    await b.waitForStatus(blob, 'stored')
  })

  test('従量制でも取る設定なら、互いに従量制でも取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(2))
    await a.terminal.setMetered(true)
    const b = await createDevice(settings, { metering: 'reported' })
    await b.waitForStatus(blob, 'metered')
    await b.plugins.file.device.setPolicy('always')
    await b.waitForStatus(blob, 'stored')
  })
})

describe('持っている端末を待つ', () => {
  test('待つ間に中身の DB を捨てて作り直しても、届いたら返る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const content = chunksContent(2, 9)
    const { blob } = await blobSource(content)
    const opening = b.read(blob)
    await b.waitForStatus(blob, 'noHolder')
    await b.blobs.discard()
    await a.blobs.import(new Blob([content]))
    expectSameBytes(await opening, content)
  })

  test('後からつながると、待っていた open が返る', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(2))
    const b = await createDevice(workspace.settings)
    const opened = b.read(source.blob)
    await b.waitForStatus(source.blob, 'noHolder')
    await workspace.joinProbe(source.handlers)
    expectSameBytes(await opened, chunksContent(2))
  })

  test('待っている間に中止するか閉じると、reject する', async () => {
    const b = await createOfflineDevice()
    const { blob } = await blobSource(chunksContent(2))
    const controller = new AbortController()
    const reason = new Error('stop')
    const opened = b.blobs.open(blob, { signal: controller.signal })
    await b.waitForStatus(blob, 'noHolder')
    controller.abort(reason)
    await expect(opened).rejects.toBe(reason)
    await b.waitForStatus(blob, 'notRequested')

    const waiting = b.blobs.open(blob)
    waiting.catch(() => {})
    await b.waitForStatus(blob, 'noHolder')
    await b.setup.host().close()
    await expect(waiting).rejects.toBeInstanceOf(WorkspaceClosedError)
  })
})

describe('空き容量', () => {
  test('空きが下限を切ると取らず、戻ると続きを取る。投稿はできる', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const { space } = b.setup.storage
    space.freeBytes = 1024 ** 3 - 1
    const blob = await a.save('f', chunksContent(3))
    await b.waitForStatus(blob, 'storageFull')
    expect(b.chunkWrites()).toBe(0)
    await expect(b.blobs.open(blob)).rejects.toBeInstanceOf(StorageFullError)
    await b.plugins.file.operator.save('h', 'h', [])
    space.freeBytes = 1024 ** 3
    await b.waitForStatus(blob, 'stored')
    expect(space.reserved).toBe(true)
  })

  test('空きが足りずに止まったまま端末の層を閉じると、空きを調べ直さない', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const { storage } = b.setup
    storage.space.freeBytes = 1024 ** 3 - 1
    const blob = await a.save('f', chunksContent(1))
    await b.waitForStatus(blob, 'storageFull')
    let asks = 0
    const original = storage.freeBytes
    storage.freeBytes = async () => {
      asks++
      return await original.call(storage)
    }
    // 間をおいて調べ直している
    await vi.waitFor(() => expect(asks).toBeGreaterThan(1))

    await b.setup.host().close()
    const asked = asks
    await new Promise((resolve) => setTimeout(resolve, 200))

    expect(asks).toBe(asked)
  })

  test('書き込みに失敗すると、予備を放し、取った分を消して止まる。操作で再開する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(6))
    const b = await createDevice(settings, {
      blobOptions: { refreshMs: 100 },
    })
    const { space } = b.setup.storage
    let writes = 0
    space.failsStatement = (sql) =>
      sql.includes('INSERT INTO blob_chunks') && 3 < ++writes
    await b.waitForStatus(blob, 'storageFull')
    await vi.waitFor(() => expect(space.reserved).toBe(false))
    expect((await b.blobs.progress({ records: ['f'] })).stored.bytes).toBe(0)
    await b.plugins.file.operator.save('h', 'h', [])
    const attempted = writes
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(writes).toBe(attempted)
    // 場所が空いても、操作があるまで再開しない。設定を読むのは操作ではない
    space.failsStatement = () => false
    await b.plugins.file.device.getPolicy()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await b.status(blob)).toBe('storageFull')
    expectSameBytes(await b.read(blob), chunksContent(6))
    expect(space.reserved).toBe(true)
  })

  test('書き込みに失敗して止まっても、中身の DB を捨てて作り直すと再開する', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    b.setup.storage.space.failsStatement = (sql) =>
      sql.includes('INSERT INTO blob_chunks')
    const blob = await a.save('f', chunksContent(2))
    await b.waitForStatus(blob, 'storageFull')
    b.setup.storage.space.failsStatement = () => false
    await b.blobs.discard()
    await b.waitForStatus(blob, 'stored')
  })

  test('取っている途中の書き込みの失敗の片付けは、その間に入れた同じ中身を消さない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const { storage } = b.setup
    const releasing = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const original = storage.releaseReserve
    storage.releaseReserve = async () => {
      releasing.resolve()
      await released.promise
      await original()
    }
    const content = chunksContent(2)
    // 入れ始めて、2 つ目のかたまりの前で待つ
    const resumed = Promise.withResolvers<void>()
    const first = Promise.withResolvers<void>()
    class PausedBlob extends Blob {
      override slice(start: number, end: number) {
        const part = super.slice(start, end)
        const read = part.arrayBuffer.bind(part)
        part.arrayBuffer = async () => {
          await (0 < start ? resumed.promise : undefined)
          return await read()
        }
        return part
      }
    }
    const importing = b.blobs.import(new PausedBlob([content]), {
      onProgress: () => first.resolve(),
    })
    await first.promise
    // 同じ中身を取り始め、その書き込みだけが失敗する
    let failed = false
    storage.space.failsStatement = (sql) =>
      sql.includes('INSERT INTO blob_chunks') && !failed && (failed = true)
    const blob = await a.save('f', content)
    await releasing.promise
    resumed.resolve()
    expect((await importing).blob).toBe(blob)
    released.resolve()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await b.status(blob)).toBe('stored')
    expectSameBytes(await b.read(blob), content)
  })

  test('入れるときは、足りないと分かっていれば書き始めず、書けなければ片付ける', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const a = await createOfflineDevice()
    const { space } = a.setup.storage
    const file = new Blob([chunksContent(4)])
    space.freeBytes = file.size - 1
    await expect(a.blobs.import(file)).rejects.toBeInstanceOf(StorageFullError)
    expect(a.chunkWrites()).toBe(0)
    space.freeBytes = null
    space.failsToReserve = true
    await expect(a.blobs.import(file)).rejects.toBeInstanceOf(StorageFullError)
    space.failsToReserve = false
    let writes = 0
    space.failsStatement = (sql) =>
      sql.includes('INSERT INTO blob_chunks') && 2 < ++writes
    await expect(a.blobs.import(file)).rejects.toThrow('the disk is full')
    expect(space.reserved).toBe(false)
    space.failsStatement = () => false
    const { blob } = await a.blobs.import(file)
    expectSameBytes(await a.read(blob), chunksContent(4))
  })
})

describe('この端末から消す', () => {
  test('つながっていなくても、取った中身も入れた中身も消える', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const fetched = await a.save('f', chunksContent(3))
    const b = await createDevice(settings)
    await b.waitForStatus(fetched, 'stored')
    const imported = await b.save('g', chunksContent(3, 1))
    await a.waitForStatus(imported, 'stored')
    await a.setup.host().close()
    await b.plugins.file.device.setPolicy('manual')
    expect(await b.plugins.file.device.evict([fetched, imported])).toEqual({
      kept: [],
    })
    expect(await b.blobs.states([fetched, imported])).toEqual([
      { status: 'notRequested' },
      { status: 'notRequested' },
    ])
  })

  test('書く関数で要ることにした中身は、読み直しの間隔の中でも、返った直後にほかのプラグインが消すと残る', async () => {
    // 読み直しの間隔を長くして、書く関数の後の一覧の作り直しが間隔を待たないことを確かめる
    const a = await createOfflineDevice({ blobOptions: { refreshMs: 60_000 } })
    const blob = await a.save('f', chunksContent(2))
    await a.plugins.repository.operator.save('r', [blob])
    await a.plugins.repository.device.select('r')
    expect(await a.plugins.repository.device.unselect('r')).toEqual({
      kept: [blob],
    })
    await a.plugins.file.device.setPolicy('manual')
    await a.plugins.repository.device.select('r')
    expect(await a.plugins.file.device.evict([blob])).toEqual({ kept: [blob] })
    expect(await a.status(blob)).toBe('stored')
  })

  test('ほかのプラグインが要る中身は残して返す', async () => {
    const a = await createOfflineDevice()
    const blob = await a.save('f', chunksContent(2))
    await a.plugins.repository.operator.save('r', [blob])
    await a.plugins.repository.device.select('r')
    expect(await a.plugins.repository.device.unselect('r')).toEqual({
      kept: [blob],
    })
    expect(await a.status(blob)).toBe('stored')
    await a.plugins.repository.device.select('r')
    await a.plugins.file.device.setPolicy('manual')
    expect(await a.plugins.file.device.evict([blob])).toEqual({ kept: [blob] })
    await a.plugins.repository.device.unselect('r')
    expect(await a.status(blob)).toBe('notRequested')
  })

  test('取っている途中の中身を消すと、今のかたまりで止まり、取れた分も消える', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(30))
    const b = await createDevice(settings, { metering: 'reported' })
    await b.plugins.file.device.setPolicy('manual')
    await b.terminal.setMetered(false)
    const evicted = Promise.withResolvers<unknown>()
    b.onChunk((writes) => {
      if (writes === 5) {
        evicted.resolve(b.plugins.file.device.evict([blob]))
      }
    })
    await b.plugins.file.device.fetch([blob], { allowMetered: false })
    await evicted.promise
    expect(await b.status(blob)).toBe('notRequested')
    await expectStopped(b, 30)
    expect((await b.blobs.progress({ records: ['f'] })).stored).toEqual({
      count: 0,
      bytes: 0,
    })
  })
})

describe('何を取るか', () => {
  test('選んだ record の中身だけを取り、選び足すと、開き直さずに取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blobs: string[] = []
    for (const id of ['r1', 'r2', 'r3']) {
      const { blob } = await a.blobs.import(
        new Blob([chunksContent(2, blobs.length)])
      )
      await a.plugins.repository.operator.save(id, [blob])
      blobs.push(blob)
    }
    const b = await createDevice(settings)
    await vi.waitFor(async () =>
      expect(await b.plugins.repository.core.getIds()).toHaveLength(3)
    )
    await b.plugins.repository.device.select('r2')
    await b.waitForStatus(blobs[1]!, 'stored')
    expect(await b.blobs.states(blobs)).toEqual([
      { status: 'notRequested' },
      { status: 'stored' },
      { status: 'notRequested' },
    ])
    await b.plugins.repository.device.select('r3')
    await b.waitForStatus(blobs[2]!, 'stored')
    expect(await b.status(blobs[0]!)).toBe('notRequested')
    expect(await b.plugins.repository.device.getSelected()).toEqual([
      'r2',
      'r3',
    ])
    // ほかの端末の値は変わらず、開き直しても残る
    expect(await a.plugins.repository.device.getSelected()).toEqual([])
    await b.restart()
    expect(await b.plugins.repository.device.getSelected()).toEqual([
      'r2',
      'r3',
    ])
  })

  test('2 つのプラグインが同じ中身を使い、片方だけが要ると言っても、1 度だけ取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(3))
    await a.plugins.repository.operator.save('r', [blob])
    const b = await createDevice(settings)
    await b.waitForStatus(blob, 'stored')
    expect(b.chunkWrites()).toBe(3)
  })

  test('取っている途中で一覧を作れなくなっても、前の一覧のまま取り終え、同期も続く', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { settings } = newWorkspace()
    let fails = false
    const fragileDef: typeof filePluginDef = {
      ...filePluginDef,
      device: (context) => {
        const part = keepAll()(context)
        return {
          ...part,
          async wants(context: Parameters<typeof part.wants>[0]) {
            if (fails) {
              throw new Error('broken wants')
            }
            return await part.wants(context)
          },
        }
      },
    }
    const a = await createDevice(settings)
    const b = await createDevice(settings, {
      plugins: [
        fragileDef,
        defs.repository,
        defs.message,
      ] as PluginDefinition<any>[],
    })
    b.onChunk((writes) => {
      if (writes === 1) {
        fails = true
        void b.plugins.file.operator.save('other', 'other', [])
      }
    })
    const blob = await a.save('f', chunksContent(6))
    await b.waitForStatus(blob, 'stored')
    expect(fails).toBe(true)
    await a.plugins.message.operator.post('hello', [], null)
    await vi.waitFor(async () =>
      expect(
        await b.plugins.message.core.getTimeline({ limit: 1 })
      ).toMatchObject([{ text: 'hello' }])
    )
  })

  test('使う record が無い中身は、要ると言われても取らない', async () => {
    const workspace = newWorkspace()
    const source = await blobSource(chunksContent(2))
    await workspace.joinProbe(source.handlers)
    const b = await createDevice(workspace.settings)
    await b.waitForConnected()
    await b.plugins.file.device.fetch([source.blob], { allowMetered: true })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(await b.status(source.blob)).toBe('notRequested')
  })

  test('検索の結果の画像をすべて取る。頼んだことは開き直すと消え、もう一度頼むと続きから取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const wanted = [
      await a.save('i1', chunksContent(20, 1), { name: 'channel' }),
      await a.save('i2', chunksContent(20, 2), { name: 'channel' }),
    ]
    const others = [
      await a.save('p', chunksContent(2, 3), {
        name: 'channel',
        mediaType: 'application/pdf',
      }),
      await a.save('i3', chunksContent(2, 4), { name: 'other' }),
    ]
    const b = await createDevice(settings, { metering: 'reported' })
    await b.plugins.file.device.setPolicy('manual')
    await b.terminal.setMetered(false)
    const channel = {
      kind: 'plugin' as const,
      name: 'testFile',
      query: 'named',
      args: ['channel'],
    }
    const list = () =>
      b.blobs.list({ search: channel }, { mediaTypes: ['image/*'] })
    await vi.waitFor(async () => expect(await list()).toHaveLength(2))
    const images = await list()
    expect(images.map(({ blob }) => blob).toSorted()).toEqual(wanted.toSorted())
    expect(images[0]).toMatchObject({
      plugin: 'testFile',
      mediaType: 'image/png',
      size: chunksContent(20).length,
      state: { status: 'notRequested' },
    })
    expect(
      await b.blobs.list({ search: channel }, { mediaTypes: [] })
    ).toHaveLength(3)
    expect(
      await b.blobs.list(
        { records: ['p', 'i1', 'unknown'] },
        { mediaTypes: ['application/pdf'] }
      )
    ).toHaveLength(1)

    const reached = Promise.withResolvers<void>()
    b.onChunk((writes) => {
      if (writes === 10) {
        reached.resolve()
      }
    })
    await b.plugins.file.device.fetch(
      images.map(({ blob }) => blob),
      { allowMetered: false }
    )
    await reached.promise
    await b.restart()
    await b.terminal.setMetered(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(b.chunkWrites()).toBeLessThan(40)
    expect(
      (await b.blobs.states(wanted)).every(
        ({ status }) => status !== 'stored' && status !== 'fetching'
      )
    ).toBe(true)
    const stored = new Set<string>()
    b.blobs.addEventListener('changed', ({ detail }) => {
      for (const { blob, state } of detail.blobs) {
        if (state.status === 'stored') {
          stored.add(blob)
        }
      }
    })
    await b.plugins.file.device.fetch(wanted, { allowMetered: false })
    await vi.waitFor(() => expect(stored.size).toBe(2), { timeout: 5000 })
    expect([...stored].toSorted()).toEqual(wanted.toSorted())
    expect(b.chunkWrites()).toBe(40)
    expect(await b.blobs.states(others)).toEqual([
      { status: 'notRequested' },
      { status: 'notRequested' },
    ])
  })

  test('取り方が manual の端末で検索の結果の画像を消すと、開き直しても取らない。開くか頼むと戻る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const images = [
      await a.save('i1', chunksContent(2, 1), { name: 'channel' }),
      await a.save('i2', chunksContent(2, 2), { name: 'channel' }),
      await a.save('i3', chunksContent(2, 3), { name: 'channel' }),
    ]
    const pdf = await a.save('p', chunksContent(2, 4), {
      name: 'channel',
      mediaType: 'application/pdf',
    })
    const b = await createDevice(settings)
    for (const blob of [...images, pdf]) {
      await b.waitForStatus(blob, 'stored')
    }
    const listed = await b.blobs.list(
      {
        search: {
          kind: 'plugin',
          name: 'testFile',
          query: 'named',
          args: ['channel'],
        },
      },
      { mediaTypes: ['image/*'] }
    )
    await b.plugins.file.device.setPolicy('manual')
    await b.plugins.file.device.evict(listed.map(({ blob }) => blob))
    await b.restart()
    await b.waitForConnected()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await b.blobs.states([...images, pdf])).toEqual([
      { status: 'notRequested' },
      { status: 'notRequested' },
      { status: 'notRequested' },
      { status: 'stored' },
    ])
    expect(await a.blobs.states(images)).toEqual([
      { status: 'stored' },
      { status: 'stored' },
      { status: 'stored' },
    ])
    await b.read(images[0]!)
    await b.plugins.file.device.fetch([images[1]!], { allowMetered: false })
    await b.waitForStatus(images[1]!, 'stored')
    await b.restart()
    expect(await b.status(images[0]!)).toBe('stored')
    expect(await b.status(images[1]!)).toBe('stored')
    expect(await b.status(images[2]!)).toBe('notRequested')
  })

  test('求めをやめると今のかたまりで止まり、もう一度求めると続きから取る', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(20))
    const b = await createDevice(settings, { metering: 'reported' })
    await b.plugins.file.device.setPolicy('manual')
    await b.terminal.setMetered(false)
    const canceled = Promise.withResolvers<unknown>()
    b.onChunk((writes) => {
      if (writes === 5) {
        canceled.resolve(b.plugins.file.device.cancel([blob]))
      }
    })
    await b.plugins.file.device.fetch([blob], { allowMetered: false })
    await canceled.promise
    await b.waitForStatus(blob, 'notRequested')
    await expectStopped(b, 20)
    await b.plugins.file.device.fetch([blob], { allowMetered: false })
    await b.waitForStatus(blob, 'stored')
    expect(b.chunkWrites()).toBe(20)
  })
})

describe('大きい中身', () => {
  test('manifest が 1 回の応答に収まらない中身も、分けて受け取って取り始める', async () => {
    const workspace = newWorkspace()
    // 2 GB と少し。かたまりは送らないので、中身は作らない
    const chunkCount = 8200
    const size = chunkCount * blobChunkSize
    const manifest = createManifest(
      size,
      Array.from({ length: chunkCount }, (_, i) => new Uint8Array(32).fill(i))
    )
    const blob = await blobIdOf(manifest)
    const offsets: number[] = []
    const { handlers } = await blobSource(chunksContent(1))
    await workspace.joinProbe({
      ...handlers,
      getHeldBlobs: async (_, { blobs }) => ({ version: 1, blobs: [...blobs] }),
      async getBlobManifest(_, { offset }) {
        offsets.push(offset)
        return {
          version: 1,
          bytes: manifest.slice(offset, offset + 256 * 1024),
        }
      },
      getBlobChunk: () => new Promise(() => {}),
    })
    const b = await createDevice(workspace.settings)
    await b.plugins.file.operator.save('f', 'f', [
      { blob, mediaType: 'video/mp4', size },
    ])
    await vi.waitFor(async () =>
      expect(await b.state(blob)).toEqual({
        status: 'fetching',
        received: 0,
        size,
      })
    )
    expect(offsets).toEqual([0, 256 * 1024])
  })
})

describe('進捗', () => {
  test('取る前と途中と後', async () => {
    const workspace = newWorkspace()
    const sizes = [1, 2, 3]
    const sources = await Promise.all(
      sizes.map((count) => blobSource(chunksContent(count, count)))
    )
    const byBlob = new Map(sources.map((source) => [source.blob, source]))
    const bytes = sizes.map((count) => chunksContent(count).length)
    const total = { count: 3, bytes: bytes.reduce((a, b) => a + b) }
    const b = await createDevice(workspace.settings)
    for (const [i, { blob }] of sources.entries()) {
      await b.plugins.file.operator.save(`f${i}`, 'f', [
        { blob, mediaType: 'image/png', size: bytes[i]! },
      ])
    }
    const progress = () => b.blobs.progress({ wanted: 'testFile' })
    expect(await progress()).toEqual({ stored: { count: 0, bytes: 0 }, total })
    const released = Promise.withResolvers<void>()
    await workspace.joinProbe({
      ...sources[0]!.handlers,
      getHeldBlobs: async (_, { blobs }) => ({ version: 1, blobs }),
      getBlobManifest: async (_, request) =>
        byBlob.get(request.blob)!.handlers.getBlobManifest(_, request),
      async getBlobChunk(_, request) {
        // 小さいものから取るので、2 つ目の最後のかたまりで止まる
        if (request.blob !== sources[0]!.blob && request.index !== 0) {
          await released.promise
        }
        return byBlob.get(request.blob)!.handlers.getBlobChunk(_, request)
      },
    })
    await vi.waitFor(async () =>
      expect((await progress()).stored.bytes).toBeGreaterThanOrEqual(
        bytes[0]! + blobChunkSize
      )
    )
    const middle = await progress()
    expect(middle.stored.count).toBe(1)
    expect(middle.total).toEqual(total)
    expect((middle.stored.bytes - bytes[0]!) % blobChunkSize).toBe(0)
    released.resolve()
    await vi.waitFor(async () =>
      expect(await progress()).toEqual({ stored: total, total })
    )
    await expect(b.blobs.progress({ wanted: 'message' })).rejects.toThrow(
      'no device part'
    )
  })

  test('同じ中身を使う record は、1 つに数える', async () => {
    const a = await createOfflineDevice()
    const content = chunksContent(2)
    await a.save('f', content)
    await a.save('g', content)
    const amount = { count: 1, bytes: content.length }
    expect(await a.blobs.progress({ records: ['f', 'g'] })).toEqual({
      stored: amount,
      total: amount,
    })
    expect(
      await a.blobs.progress(
        { records: ['f', 'g'] },
        { mediaTypes: ['video/*'] }
      )
    ).toEqual({
      stored: { count: 0, bytes: 0 },
      total: { count: 0, bytes: 0 },
    })
  })

  test('進みの知らせを、間隔ごとにまとめる', async () => {
    const { settings } = newWorkspace()
    const a = await createDevice(settings)
    const blob = await a.save('f', chunksContent(30))
    const b = await createDevice(settings, {
      metering: 'reported',
      blobOptions: { progressMs: 60_000 },
    })
    const states: BlobState[] = []
    b.blobs.addEventListener('changed', ({ detail }) => {
      states.push(
        ...detail.blobs.filter((c) => c.blob === blob).map((c) => c.state)
      )
    })
    await b.waitForStatus(blob, 'metered')
    await b.terminal.setMetered(false)
    await vi.waitFor(
      () => expect(states.at(-1)).toEqual({ status: 'stored' }),
      { timeout: 5000 }
    )
    expect(
      states.filter(({ status }) => status === 'fetching').length
    ).toBeLessThanOrEqual(1)
  })
})
