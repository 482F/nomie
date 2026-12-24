import { expect, vi } from 'vitest'
import {
  blobChunkSize,
  blobIdOf,
  createManifest,
  hashBlobChunk,
} from '@nomie/client-core/blob/blob-id.ts'
import type { BlobOptions } from '@nomie/client-core/blob/blob-options.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import type {
  BlobState,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import type { ConnectionSettings } from '@nomie/client-core/terminal-channel/type.ts'
import { filePluginDef, repositoryPluginDef } from './blob-plugin.ts'
import type { C2cHandlers } from './c2c.ts'
import {
  firstCreatedFolder,
  setupFileTerminal,
  unreachableServerUrl,
} from './terminal.ts'

/*
 * 中身 (blob) のテスト用の端末と、中身を持つ相手の役
 */

/** 中身を使うプラグインと、使わないプラグイン */
export const blobPluginDefs = {
  file: filePluginDef,
  repository: repositoryPluginDef,
  message: messagePluginDef,
}
export const fastReconnect = {
  initialIntervalMs: 10,
  maxIntervalMs: 50,
  attemptTimeoutMs: 15_000,
}
/** 待ち時間を短くする (間隔そのものを確かめるテストは、個別に変える) */
export const fastBlobs: Partial<BlobOptions> = {
  retryInitialMs: 20,
  retryMaxMs: 100,
  spaceCheckMs: 20,
  refreshMs: 0,
  announceMs: 5,
  progressMs: 0,
}

type Setting = Parameters<typeof setupFileTerminal>[0]

/** ファイルの保存先の端末を作り、ワークスペースを (サーバに無ければ作って) 開く。接続の設定がつながらないものなら、つながらないまま使える */
export async function createBlobDevice(
  settings: ConnectionSettings,
  options: Setting = {}
) {
  const setup = await setupFileTerminal({
    plugins: Object.values(blobPluginDefs) as PluginDefinition<any>[],
    reconnect: fastReconnect,
    ...options,
    blobOptions: { ...fastBlobs, ...options.blobOptions },
  })
  // 受け取って保存したか、入れたかたまりの数
  let chunkWrites = 0
  const onChunk = { call: () => {} }
  setup.storage.space.failsStatement = (sql) => {
    if (sql.includes('INSERT INTO blob_chunks')) {
      chunkWrites++
      onChunk.call()
    }
    return false
  }
  let { terminal } = setup
  let opened: { handle: WorkspaceHandle } & NonNullable<
    ReturnType<typeof select>
  >
  function select(handle: WorkspaceHandle) {
    return handle.select(blobPluginDefs)
  }
  if (settings.server.url !== unreachableServerUrl) {
    // 2 台目からは、同じ名前のワークスペースがあるので失敗する
    await terminal.createWorkspaceOnServer(settings).catch(() => {})
  }
  opened = await terminal.open(settings, blobPluginDefs)
  const device = {
    setup,
    dispose: () => setup.dispose(),
    get terminal() {
      return terminal
    },
    get handle() {
      return opened.handle
    },
    get blobs() {
      return opened.handle.blobs
    },
    get plugins() {
      return opened.plugins
    },
    /** ワークスペースのフォルダ */
    folder: firstCreatedFolder(setup.storage),
    /** 保存したかたまりの数 */
    chunkWrites: () => chunkWrites,
    resetChunkWrites() {
      chunkWrites = 0
    },
    /** かたまりを保存する直前に、数えてから呼ぶ */
    onChunk(call: (writes: number) => void) {
      onChunk.call = () => call(chunkWrites)
    },
    /** 本体の端末の層を閉じ、同じ保存先で用意し直す */
    async restart(plugins?: readonly PluginDefinition<any>[]) {
      terminal = await setup.restart({ plugins })
      const [entry] = terminal.list()
      if (entry?.status !== 'opened') {
        throw new Error(`the workspace is not opened: ${JSON.stringify(entry)}`)
      }
      opened = { handle: entry.handle, ...select(entry.handle)! }
    },
    async state(blob: string): Promise<BlobState> {
      return (await opened.handle.blobs.states([blob]))[0]!
    },
    async status(blob: string) {
      return (await device.state(blob)).status
    },
    async waitForStatus(blob: string, status: BlobState['status']) {
      await vi.waitFor(
        async () => expect(await device.status(blob)).toBe(status),
        {
          timeout: 5000,
          interval: 5,
        }
      )
    },
    async waitForConnected() {
      await vi.waitFor(() =>
        expect(opened.handle.getConnection().status).toBe('connected')
      )
    },
    /** 中身を入れて、それを使う record を記録する */
    async save(
      id: string,
      content: Uint8Array<ArrayBuffer>,
      { name = id, mediaType = 'image/png' } = {}
    ) {
      const { blob, size } = await opened.handle.blobs.import(
        new Blob([content])
      )
      await opened.plugins.file.operator.save(id, name, [
        { blob, mediaType, size },
      ])
      return blob
    },
    async read(blob: string) {
      const signal = AbortSignal.timeout(5000)
      const content = await opened.handle.blobs.open(blob, { signal })
      return new Uint8Array(await content.arrayBuffer())
    },
  }
  return device
}

/** かたまりごとに違い、`seed` ごとに違う中身 */
export function contentOf(size: number, seed = 0) {
  const pattern = Uint8Array.from({ length: 251 }, (_, i) => (i + seed) % 256)
  return new Uint8Array(Buffer.alloc(size, pattern))
}
/** `count` 個のかたまりになる中身 */
export const chunksContent = (count: number, seed = 0) =>
  contentOf(blobChunkSize * (count - 1) + 10, seed)

/** 中身を持つ ally の役をする、テストが振る舞いを決める相手 */
export async function blobSource(content: Uint8Array) {
  const chunks = Array.from(
    { length: Math.ceil(content.length / blobChunkSize) },
    (_, i) => content.slice(i * blobChunkSize, (i + 1) * blobChunkSize)
  )
  const manifest = createManifest(
    content.length,
    await Promise.all(chunks.map(hashBlobChunk))
  )
  const blob = await blobIdOf(manifest)
  const handlers = {
    getHeldBlobs: async (_, { blobs }) => ({
      version: 1,
      blobs: blobs.filter((b) => b === blob),
    }),
    getBlobManifest: async (_, { offset }) => ({
      version: 1,
      bytes: manifest.slice(offset, offset + 256 * 1024),
    }),
    getBlobChunk: async (_, { index }) => ({
      version: 1,
      bytes: chunks[index]!,
    }),
    blobsMayBeAvailable: async () => ({ version: 1 }),
  } satisfies C2cHandlers
  return { blob, chunks, handlers }
}

/** 大きい中身を比べる (`toEqual` は 1 バイトずつ比べるので、10 MB で 30 秒かかる) */
export function expectSameBytes(actual: Uint8Array, expected: Uint8Array) {
  expect(Buffer.compare(actual, expected)).toBe(0)
}
