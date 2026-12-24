import type { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import { blobChunkCount, blobChunkSize } from '../blob/blob-id.ts'
import type {
  BlobFilter,
  BlobListItem,
  BlobProgress,
  BlobRecords,
  BlobState,
  BlobTarget,
} from '../blob/type.ts'
import type { JsonValue } from '../plugin/type.ts'
import { assertJsonValue } from './message.ts'
import type { Request } from './type.ts'

/** 中身の口の event */
export type BlobsEvents = {
  /** この端末での状態が変わった中身と、新しい状態。取っている途中の進みは、1 秒に 1 回までにまとめて知らせる */
  changed: { blobs: { blob: string; state: BlobState }[] }
}

/** かたまりを運ぶ要求 */
type ChunkRequest = Extract<Request, { type: 'appendBlobImport' | 'readBlob' }>

/** 境の要求を送る口 */
export type BlobRequester = {
  request: (request: Request) => Promise<JsonValue | undefined>
  /** バイト列を添えて送り、応答に添えられたバイト列を返す */
  requestChunk: (
    request: ChunkRequest,
    bytes?: Uint8Array
  ) => Promise<Uint8Array | undefined>
}

/** 読んだかたまりを、この数ごとに `Blob` にまとめる (16 MiB)。ブラウザは大きい `Blob` をメモリの外に置ける */
const chunksPerPart = 64

export type HandleBlobs = ReturnType<typeof createHandleBlobs>

/**
 * 画面の側のハンドルの、中身 (blob) の口。取る・消す・何を手元に置くかの設定は、プラグインの端末の部分 (公開面の `device`) にある
 */
export function createHandleBlobs(
  workspace: string,
  { request, requestChunk }: BlobRequester,
  assertOpen: () => void,
  addEventListener: ReturnType<
    typeof createTypedEventTarget<BlobsEvents>
  >['addEventListener']
) {
  return {
    addEventListener,
    /**
     * ファイルを入れて、番号と大きさを返す。256 KiB ずつ読むので、全体をメモリに載せない。
     * `signal` が中止されたら、入れた分を消して、中止の理由で reject する。空き容量が足りないと分かれば、書き始める前に `StorageFullError` で失敗する
     * (途中で尽きたら、書き込みの失敗のまま reject する)。番号を使う operation を記録しなければ、7 日後以降に消える
     */
    async import(
      file: Blob,
      options: {
        signal?: AbortSignal
        /** 入れた量 (バイト) を、かたまりごとに知らせる */
        onProgress?: (imported: number) => void
      } = {}
    ): Promise<{ blob: string; size: number }> {
      assertOpen()
      const { signal, onProgress } = options
      signal?.throwIfAborted()
      const importId = (await request({
        type: 'beginBlobImport',
        workspace,
        size: file.size,
      })) as string
      try {
        for (let offset = 0; offset < file.size; offset += blobChunkSize) {
          signal?.throwIfAborted()
          const chunk = file.slice(offset, offset + blobChunkSize)
          await requestChunk(
            { type: 'appendBlobImport', workspace, importId },
            new Uint8Array(await chunk.arrayBuffer())
          )
          onProgress?.(offset + chunk.size)
        }
        signal?.throwIfAborted()
        return (await request({
          type: 'finishBlobImport',
          workspace,
          importId,
        })) as { blob: string; size: number }
      } catch (error) {
        // 片付けの失敗 (閉じた後など) では、元の失敗を隠さない。残った分は、次に開くときに消える
        await request({ type: 'abortBlobImport', workspace, importId }).catch(
          () => {}
        )
        throw error
      }
    },
    /**
     * 中身を読む。手元に無ければ、何より先に取ってから返す (従量制の回線でも取る)。渡せる端末がいなければ、来るまで待つので、
     * 状態の `noHolder` を見て知らせ、`signal` でやめる。空き容量が足りなければ `StorageFullError` で失敗する。
     * 返す `Blob` の種類 (`type`) は空
     */
    async open(
      blob: string,
      options: { signal?: AbortSignal } = {}
    ): Promise<Blob> {
      assertOpen()
      const { signal } = options
      signal?.throwIfAborted()
      const openId = crypto.randomUUID()
      const cancel = () => {
        // やめる要求の失敗 (閉じた後など) は無視する。開く要求の結果が決着を知らせる
        request({ type: 'cancelOpenBlob', workspace, openId }).catch(() => {})
      }
      signal?.addEventListener('abort', cancel)
      let size: number
      try {
        const opened = (await request({
          type: 'openBlob',
          workspace,
          blob,
          openId,
        })) as { size: number }
        size = opened.size
      } catch (error) {
        signal?.throwIfAborted()
        throw error
      } finally {
        signal?.removeEventListener('abort', cancel)
      }
      const parts: Blob[] = []
      let chunks: Uint8Array<ArrayBuffer>[] = []
      const count = blobChunkCount(size)
      for (let index = 0; index < count; index++) {
        signal?.throwIfAborted()
        const chunk = await requestChunk({
          type: 'readBlob',
          workspace,
          blob,
          index,
        })
        // 通り道を通ったバイト列は、共有でないメモリの上にある
        chunks.push(chunk as Uint8Array<ArrayBuffer>)
        if (chunksPerPart <= chunks.length) {
          parts.push(new Blob(chunks))
          chunks = []
        }
      }
      return new Blob([...parts, ...chunks])
    },
    /** 中身の、この端末での状態 (渡した順) */
    async states(blobs: readonly string[]): Promise<BlobState[]> {
      assertOpen()
      return (await request({
        type: 'blobStates',
        workspace,
        blobs: [...blobs],
      })) as BlobState[]
    },
    /** 選んだ record の使う中身を、大きさと状態とともに返す */
    async list(
      target: BlobRecords,
      filter: BlobFilter = {}
    ): Promise<BlobListItem[]> {
      assertOpen()
      assertJsonValue([target, filter])
      return (await request({
        type: 'listBlobs',
        workspace,
        target,
        filter,
      })) as BlobListItem[]
    },
    /**
     * まとまり (検索の条件に合う record・record の ID の一覧・プラグインがこの端末に要ると言っているもの) の、
     * 手元にそろった分と全体を返す。`changed` を受けて呼び直す
     */
    async progress(
      target: BlobTarget,
      filter: BlobFilter = {}
    ): Promise<BlobProgress> {
      assertOpen()
      assertJsonValue([target, filter])
      return (await request({
        type: 'blobProgress',
        workspace,
        target,
        filter,
      })) as BlobProgress
    },
    /**
     * この端末の中身をすべて捨てて、空で作り直す (`BlobsUnavailableError` のときに使う)。要る中身は、つながっている端末から取り直す。
     * この端末にしか無い中身は失う。`deviceValues` が `'lost'` なら、プラグインの端末固有の設定も失ったので、選び直すよう知らせる
     */
    async discard(): Promise<{ deviceValues: 'kept' | 'lost' }> {
      assertOpen()
      return (await request({ type: 'discardBlobs', workspace })) as {
        deviceValues: 'kept' | 'lost'
      }
    },
  }
}
