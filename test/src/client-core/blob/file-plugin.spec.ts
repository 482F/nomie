import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import {
  chunksContent,
  expectSameBytes,
  fastBlobs,
  fastReconnect,
} from '../../helper/blob-device.ts'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../../helper/c2c.ts'
import { setupFileTerminal } from '../../helper/terminal.ts'

/*
 * ビルトインの file プラグインと中身の取り寄せ。2 つの端末で、足したファイルが届き、頼むか開くと中身を手元に置き、元と同じ File に戻せる
 */

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48724)
})
afterAll(() => server.close())

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes) {
    await dispose()
  }
  disposes = []
})

const defs = { file: builtinPluginDefs.file }

/** ファイルの保存先の端末を作り、ワークスペースを (サーバに無ければ作って) 開く */
async function createDevice(
  settings: ReturnType<typeof createWorkspace>['settings']
) {
  const setup = await setupFileTerminal({
    plugins: Object.values(builtinPluginDefs) as PluginDefinition<any>[],
    reconnect: fastReconnect,
    blobOptions: fastBlobs,
  })
  disposes.push(() => setup.dispose())
  // 2 台目からは、同じ名前のワークスペースがあるので失敗する
  await setup.terminal.createWorkspaceOnServer(settings).catch(() => {})
  const { handle, plugins } = await setup.terminal.open(settings, defs)
  return {
    handle,
    plugins,
    async status(blob: string) {
      return (await handle.blobs.states([blob]))[0]!.status
    },
    /** File の中身を入れて、record に付けて足す */
    async addFile(file: File, created: number | null, recordId: string) {
      const { blob, size } = await handle.blobs.import(file)
      await plugins.file.operator.add(
        {
          name: file.name,
          size,
          lastModified: file.lastModified,
          created,
          blob,
        },
        recordId,
        null
      )
      return blob
    },
  }
}

describe('file プラグインの中身', () => {
  test('足したファイルがほかの端末に届き、その端末は頼むと中身を手元に置き、名前・更新日時・バイト列が元と同じ File に戻せる', async () => {
    const { settings } = createWorkspace(server)
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const content = chunksContent(2)
    const original = new File([content], 'photo.jpg', {
      lastModified: 1_700_000_000_000,
    })

    const blob = await a.addFile(original, 1_600_000_000_000, 'message-1')

    // 取り方を設定していない端末は、頼むまで取らない
    await vi.waitFor(
      async () =>
        expect(
          await b.plugins.file.core.getAttached(['message-1'])
        ).toHaveLength(1),
      { timeout: 5000, interval: 5 }
    )
    expect(await b.plugins.file.device.getPolicy()).toBe('manual')
    expect(await b.status(blob)).toBe('notRequested')
    expect(await a.status(blob)).toBe('stored')

    await b.plugins.file.device.fetch([blob], { allowMetered: false })
    await vi.waitFor(async () => expect(await b.status(blob)).toBe('stored'), {
      timeout: 5000,
      interval: 5,
    })
    const [attached] = await b.plugins.file.core.getAttached(['message-1'])
    expect(attached?.file).toMatchObject({
      name: 'photo.jpg',
      size: content.length,
      lastModified: 1_700_000_000_000,
      created: 1_600_000_000_000,
      blob,
    })
    const { file } = attached!
    const bytes = await b.handle.blobs.open(file.blob, {
      signal: AbortSignal.timeout(5000),
    })
    const restored = new File([bytes], file.name, {
      lastModified: file.lastModified,
    })
    expect(restored.name).toBe(original.name)
    expect(restored.lastModified).toBe(original.lastModified)
    expectSameBytes(new Uint8Array(await restored.arrayBuffer()), content)
  })

  test('取り方を設定していない端末が、頼まずに開いた中身は、手元に残る', async () => {
    const { settings } = createWorkspace(server)
    const a = await createDevice(settings)
    const b = await createDevice(settings)
    const content = chunksContent(2)
    const blob = await a.addFile(
      new File([content], 'song.mp3', { lastModified: 1 }),
      null,
      'track-1'
    )
    await vi.waitFor(
      async () =>
        expect(await b.plugins.file.core.getAttached(['track-1'])).toHaveLength(
          1
        ),
      { timeout: 5000, interval: 5 }
    )
    expect(await b.status(blob)).toBe('notRequested')

    const bytes = await b.handle.blobs.open(blob, {
      signal: AbortSignal.timeout(5000),
    })
    expectSameBytes(new Uint8Array(await bytes.arrayBuffer()), content)
    expect(await b.status(blob)).toBe('stored')
  })
})
