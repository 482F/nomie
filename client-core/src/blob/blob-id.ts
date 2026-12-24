/*
 * 中身 (blob) の番号の書式と検証。operation の body に残るので、変えるときは別の印 (`b2-` など) を足す。
 * 中身を先頭から 256 KiB ずつのかたまりに分け、大きさと、かたまりごとの SHA-256 を並べたもの (manifest) のハッシュを番号にする。
 * 受け取った側は、manifest が番号に合うことと、かたまりが manifest に合うことを、かたまりごとに確かめられる
 */

/** かたまりの大きさ (バイト)。最後のかたまりだけ小さくてよい。空の中身はかたまりを持たない */
export const blobChunkSize = 256 * 1024

const hashSize = 32
const sizeFieldSize = 8

/** 番号の印。番号の書式はこのファイルにだけ書く */
export const blobIdPrefix = 'b1-'
const blobIdSource = `${blobIdPrefix}[0-9a-f]{64}`
const blobIdPattern = new RegExp(`^${blobIdSource}$`)
const blobIdsPattern = new RegExp(blobIdSource, 'g')

/** 番号の書式に合うか */
export function isBlobId(value: string): boolean {
  return blobIdPattern.test(value)
}

/** テキスト (operation の body の JSON など) に埋まった番号 */
export function findBlobIds(text: string): string[] {
  return text.match(blobIdsPattern) ?? []
}

/** 大きさから、かたまりの数を求める */
export function blobChunkCount(size: number): number {
  return Math.ceil(size / blobChunkSize)
}

/** 大きさから、`index` 番目のかたまりの大きさを求める */
export function blobChunkSizeAt(size: number, index: number): number {
  return Math.min(blobChunkSize, size - index * blobChunkSize)
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    // 呼ぶ側は SharedArrayBuffer を渡さない (sqlite・通り道・c2c のどれも、ArrayBuffer の Uint8Array を返す)
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  )
}

/** かたまりのハッシュ (manifest に並べるもの) */
export const hashBlobChunk = sha256

/** 大きさと、かたまりごとのハッシュから manifest を作る */
export function createManifest(
  size: number,
  hashes: readonly Uint8Array[]
): Uint8Array {
  if (hashes.length !== blobChunkCount(size)) {
    throw new Error(
      `a blob of ${size} bytes cannot have ${hashes.length} chunks`
    )
  }
  const manifest = new Uint8Array(sizeFieldSize + hashSize * hashes.length)
  new DataView(manifest.buffer).setBigUint64(0, BigInt(size), false)
  hashes.forEach((hash, i) => manifest.set(hash, sizeFieldSize + hashSize * i))
  return manifest
}

/** manifest の中身 */
export type BlobManifest = {
  size: number
  chunkCount: number
  /** `index` 番目のかたまりが、manifest のとおりか */
  matches(index: number, chunk: Uint8Array): Promise<boolean>
}

function isSameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

/** manifest を読む。長さが大きさと合わなければ例外を投げる */
export function parseManifest(manifest: Uint8Array): BlobManifest {
  const size =
    manifest.length < sizeFieldSize
      ? NaN
      : Number(
          new DataView(
            manifest.buffer,
            manifest.byteOffset,
            manifest.byteLength
          ).getBigUint64(0, false)
        )
  if (
    !Number.isSafeInteger(size) ||
    manifest.length !== sizeFieldSize + hashSize * blobChunkCount(size)
  ) {
    throw new Error('the manifest of the blob is broken')
  }
  const chunkCount = blobChunkCount(size)
  return {
    size,
    chunkCount,
    async matches(index, chunk) {
      if (index < 0 || chunkCount <= index) {
        return false
      }
      const offset = sizeFieldSize + hashSize * index
      return (
        chunk.length === blobChunkSizeAt(size, index) &&
        isSameBytes(
          await hashBlobChunk(chunk),
          manifest.subarray(offset, offset + hashSize)
        )
      )
    },
  }
}

/** manifest から番号を作る */
export async function blobIdOf(manifest: Uint8Array): Promise<string> {
  const hash = await sha256(manifest)
  return `${blobIdPrefix}${[...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
