import { isDeepStrictEqual } from 'node:util'
import { describe, expect, test } from 'vitest'
import { findMismatch } from '@my/util/json/schema.ts'
import {
  heldBlobsLimit,
  manifestPartSize,
  blobFormatVersion,
  blobMessageSchemas,
} from '@nomie/client-core/blob/blob-format.ts'
import {
  blobFormatLockPath,
  checkCoreFormat,
  describeCoreFormat,
  describeViolation,
  readCoreFormatLock,
  updateCoreFormatLock,
  writeCoreFormatLock,
} from '../../helper/format-lock.ts'

// 中身の取り寄せの通信の形式の固定。検査と更新の決まりはコアの形式と同じ
/** 今の形式。数の上限と分ける大きさも、相手の読み方が変わる約束なので、同じ版に固定する */
const currentFormat = {
  ...describeCoreFormat(blobMessageSchemas),
  limits: { heldBlobs: heldBlobsLimit, manifestPart: manifestPartSize },
}

const update = process.env['UPDATE_FORMAT'] === '1'

describe('中身の取り寄せの通信の形式の固定', () => {
  test('今の版のメッセージのスキーマは、固定ファイルのその版と等しい', async () => {
    const current = currentFormat
    let lock = await readCoreFormatLock(blobFormatLockPath)
    if (update) {
      const updated = updateCoreFormatLock(blobFormatVersion, current, lock)
      if (!isDeepStrictEqual(updated, lock)) {
        await writeCoreFormatLock(blobFormatLockPath, updated)
        lock = updated
      }
    }
    expect(
      checkCoreFormat(blobFormatVersion, current, lock).map(describeViolation)
    ).toEqual([])
  })

  test('固定ファイルの版 1 は、4 つのメソッドの要求と応答を持つ', async () => {
    const lock = await readCoreFormatLock(blobFormatLockPath)
    expect(Object.keys(lock?.['1'] ?? {}).sort()).toEqual([
      'blobsMayBeAvailable',
      'getBlobChunk',
      'getBlobManifest',
      'getHeldBlobs',
      'limits',
    ])
    const { limits, ...methods } = lock!['1']!
    expect(limits).toEqual({ heldBlobs: 1000, manifestPart: 262144 })
    for (const kinds of Object.values(methods)) {
      expect(Object.keys(kinds).sort()).toEqual(['request', 'response'])
    }
  })

  test('かたまりの応答は、バイト列か null だけを受け入れる', () => {
    const { response } = blobMessageSchemas.getBlobChunk
    const accepts = (bytes: unknown) =>
      findMismatch(response, { version: 1, bytes }) === undefined
    expect(accepts(new Uint8Array(1))).toBe(true)
    expect(accepts(null)).toBe(true)
    expect(accepts([1])).toBe(false)
    expect(accepts('a')).toBe(false)
  })
})
