import { describe, expect, test } from 'vitest'
import {
  blobChunkSize,
  blobIdOf,
  createManifest,
  hashBlobChunk,
  isBlobId,
  parseManifest,
} from '@nomie/client-core/blob/blob-id.ts'

/** 中身を先頭からかたまりに分ける */
function chunksOf(content: Uint8Array) {
  return Array.from(
    { length: Math.ceil(content.length / blobChunkSize) },
    (_, i) => content.subarray(i * blobChunkSize, (i + 1) * blobChunkSize)
  )
}

async function manifestOf(content: Uint8Array) {
  return createManifest(
    content.length,
    await Promise.all(chunksOf(content).map(hashBlobChunk))
  )
}

/** i 番目が `i % 251` のバイト列 */
const sequence = (length: number) =>
  Uint8Array.from({ length }, (_, i) => i % 251)

describe('blob の番号', () => {
  // 別の実装 (dd と sha256sum を使うシェル) で作った値。operation に残るので、変わってはいけない
  test.each([
    [
      '空',
      new Uint8Array(0),
      'b1-af5570f5a1810b7af78caf4bc70a660f0df51e42baf91d4de5b2328de0e83dfc',
    ],
    [
      '1 バイト',
      new TextEncoder().encode('a'),
      'b1-eb4c9d2b4165cf3fde71b70c08bdb17401805c07b638863cb8abbc15478501e6',
    ],
    [
      '262144 バイト',
      sequence(262144),
      'b1-0dc640d6721d7c616523655686c9d3ad72014722f23eb0323ce57a35601837a1',
    ],
    [
      '262145 バイト',
      sequence(262145),
      'b1-38458f852447a37053e2beadc29ce66407aa88ef82cdd10e83a906fa1dec3e6b',
    ],
  ])('固定の値: %s', async (_, content, id) => {
    expect(await blobIdOf(await manifestOf(content))).toBe(id)
  })

  test('書式', () => {
    const hex = '0123456789abcdef'.repeat(4)
    expect(isBlobId(`b1-${hex}`)).toBe(true)
    for (const value of [
      `b2-${hex}`,
      `b1-${hex.toUpperCase()}`,
      `b1-${hex}0`,
      `b1-${hex.slice(1)}`,
      ` b1-${hex}`,
      `b1-${hex}\n`,
      'any-string',
    ]) {
      expect(isBlobId(value)).toBe(false)
    }
  })

  test('manifest のとおりのかたまりだけを受け入れる', async () => {
    const content = sequence(blobChunkSize + 3)
    const [first, last] = chunksOf(content)
    const manifest = parseManifest(await manifestOf(content))
    expect(manifest.size).toBe(content.length)
    expect(manifest.chunkCount).toBe(2)
    expect(await manifest.matches(0, first!)).toBe(true)
    expect(await manifest.matches(1, last!)).toBe(true)
    expect(await manifest.matches(1, first!)).toBe(false)
    expect(await manifest.matches(1, new Uint8Array(3))).toBe(false)
    expect(await manifest.matches(2, last!)).toBe(false)
    expect(await manifest.matches(-1, last!)).toBe(false)
  })

  test('長さが大きさと合わない manifest', async () => {
    const manifest = await manifestOf(sequence(3))
    for (const broken of [
      manifest.subarray(0, 7),
      manifest.subarray(0, 39),
      Uint8Array.of(...manifest, 0),
      // 大きさだけが違う
      Uint8Array.from(manifest, (byte, i) => (i === 0 ? 255 : byte)),
      Uint8Array.from(manifest, (byte, i) => (i === 5 ? 4 : byte)),
    ]) {
      expect(() => parseManifest(broken)).toThrow('manifest')
    }
    expect(() => createManifest(3, [])).toThrow('0 chunks')
  })
})
