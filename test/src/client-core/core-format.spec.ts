import { isDeepStrictEqual } from 'node:util'
import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  checkStampedOperation,
  coreFormatVersion,
  findMessageMismatch,
  messageSchemas,
  messageVersion,
  type StampedOperation,
} from '@nomie/client-core/core-format.ts'
import {
  checkCoreFormat,
  coreFormatLockPath,
  describeCoreFormat,
  describeViolation,
  readCoreFormatLock,
  updateCoreFormatLock,
  writeCoreFormatLock,
} from '../helper/format-lock.ts'

// 形式の固定 (m2)。通常の実行は固定ファイルを読んで比べるだけで、
// `UPDATE_FORMAT=1` のときだけ、今の版が固定されていなければ加えて書く
const update = process.env['UPDATE_FORMAT'] === '1'

function validOperation(): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'tag',
    actor: 'X',
    seq: 1,
    lamport: 1,
    type: 'saveTag',
    version: 1,
    user: null,
    body: { name: 'a', nested: [1, { b: null }] },
  }
}

function rejects(value: unknown) {
  const result = checkStampedOperation(value)
  return result.succeeded ? undefined : result.error
}

describe('外枠の検査', () => {
  test('正しい operation を受け入れる', () => {
    const operation = validOperation()
    const result = checkStampedOperation(operation)
    expect(result).toStrictEqual({ succeeded: true, value: operation })
    if (result.succeeded) {
      assertIsNotAny(result.value).is<StampedOperation>()
    }
    expect(rejects({ ...operation, user: 'alice' })).toBeUndefined()
  })

  test('不正な 1 件 (seq が文字列)', () => {
    expect(rejects({ ...validOperation(), seq: '2' })).toBe(
      'invalid operation at seq: expected integer'
    )
  })

  test('UUIDv7 でない id', () => {
    const v4 = crypto.randomUUID()
    expect(rejects({ ...validOperation(), id: v4 })).toContain(
      'is not a lowercase UUIDv7'
    )
    expect(
      rejects({ ...validOperation(), id: uuidv7().toUpperCase() })
    ).toContain('is not a lowercase UUIDv7')
  })

  test('余分な項目', () => {
    expect(rejects({ ...validOperation(), extra: 'value' })).toBe(
      'invalid operation at extra: expected absent'
    )
  })

  test('項目の不足', () => {
    const { user: _, ...withoutUser } = validOperation()
    expect(rejects(withoutUser)).toBe(
      'invalid operation at user: expected string | null'
    )
  })

  test('1 未満の seq・lamport・version', () => {
    expect(rejects({ ...validOperation(), seq: 0 })).toBe(
      'invalid operation seq: 0 is less than 1'
    )
    expect(rejects({ ...validOperation(), lamport: 0 })).toBe(
      'invalid operation lamport: 0 is less than 1'
    )
    expect(rejects({ ...validOperation(), version: 0 })).toBe(
      'invalid operation version: 0 is less than 1'
    )
  })

  test('user が数', () => {
    expect(rejects({ ...validOperation(), user: 1 })).toBe(
      'invalid operation at user: expected string | null'
    )
  })

  test('body が配列・JSON でない値を含む', () => {
    expect(rejects({ ...validOperation(), body: [1] })).toBe(
      'invalid operation at body: expected jsonObject'
    )
    expect(
      rejects({ ...validOperation(), body: { a: new Uint8Array(1) } })
    ).toBe('invalid operation at body.a: expected json')
  })

  test('オブジェクトでない値', () => {
    for (const value of [null, undefined, 'a', [validOperation()]]) {
      expect(rejects(value)).toBe(
        'invalid operation at (root): expected object'
      )
    }
  })
})

describe('メッセージの検査', () => {
  test('最上位の version', () => {
    expect(messageVersion({ version: 2, plugins: [] })).toBe(2)
    expect(messageVersion(['tag'])).toBeUndefined()
    expect(messageVersion(null)).toBeUndefined()
    expect(messageVersion({})).toBeUndefined()
  })

  test('operations は配列であることだけを見る', () => {
    const schema = messageSchemas.operate.request
    expect(
      findMessageMismatch(schema, {
        version: 1,
        operations: [validOperation(), { invalid: true }],
      })
    ).toBeUndefined()
    expect(
      findMessageMismatch(schema, { version: 1, operations: {} })
    ).toStrictEqual({ path: ['operations'], expected: 'array' })
    expect(findMessageMismatch(schema, { version: 1 })).toStrictEqual({
      path: ['operations'],
      expected: 'array',
    })
    expect(
      findMessageMismatch(schema, { version: 1, operations: [], extra: 1 })
    ).toStrictEqual({ path: ['extra'], expected: 'absent' })
  })

  test('operations を持たないメッセージはスキーマ全体で検査する', () => {
    const schema = messageSchemas.getOperationsAfter.request
    expect(
      findMessageMismatch(schema, {
        version: 1,
        plugins: ['tag'],
        summary: [{ plugin: 'tag', actor: 'X', seq: 1 }],
      })
    ).toBeUndefined()
    expect(
      findMessageMismatch(schema, {
        version: 1,
        plugins: ['tag'],
        summary: { tag: { X: 1 } },
      })
    ).toStrictEqual({ path: ['summary'], expected: 'array' })
    expect(findMessageMismatch(schema, [])).toStrictEqual({
      path: [],
      expected: 'object',
    })
  })
})

describe('コアの形式の固定', () => {
  test('今の版のメッセージのスキーマは、固定ファイルのその版と等しい', async () => {
    const current = describeCoreFormat(messageSchemas)
    let lock = await readCoreFormatLock(coreFormatLockPath)
    if (update) {
      const updated = updateCoreFormatLock(coreFormatVersion, current, lock)
      if (!isDeepStrictEqual(updated, lock)) {
        await writeCoreFormatLock(coreFormatLockPath, updated)
        lock = updated
      }
    }

    expect(
      checkCoreFormat(coreFormatVersion, current, lock).map(describeViolation)
    ).toEqual([])
  })

  test('版 1 の固定ファイルは、4 つのメッセージを持ち、取り寄せの応答の operation に version と user がある', async () => {
    const lock = await readCoreFormatLock(coreFormatLockPath)
    const v1 = lock?.['1']

    expect(
      Object.entries(v1 ?? {}).map(([method, kinds]) => [
        method,
        Object.keys(kinds),
      ])
    ).toEqual([
      ['getPluginNames', ['response']],
      ['getOperationsAfter', ['request', 'response']],
      ['operate', ['request']],
    ])
    expect(v1?.['getOperationsAfter']?.['response']).toMatchObject({
      entries: {
        operations: {
          kind: 'array',
          of: {
            kind: 'object',
            entries: {
              version: { kind: 'integer' },
              user: { kind: 'nullable', of: { kind: 'string' } },
            },
          },
        },
      },
    })
  })
})
