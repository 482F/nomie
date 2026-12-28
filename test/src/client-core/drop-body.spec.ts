import { describe, expect, test } from 'vitest'
import { findMismatch, serializeSchema } from '@my/util/json/schema.ts'
import { coreFormatVersion } from '@nomie/client-core/core-format.ts'
import {
  createDropBody,
  dropBodySchema,
  dropBodyVersion,
  senderMaxSeq,
} from '@nomie/client-core/drop-body.ts'

describe('投函の本文の形の固定', () => {
  test('本文の形は、版 1 の形と等しい (投函口と配った送り手に残るので変えない)', () => {
    expect(dropBodyVersion).toBe(1)
    const serialized = serializeSchema(dropBodySchema) as {
      entries: { [key in string]: unknown }
    }
    expect(Object.keys(serialized.entries).sort()).toStrictEqual([
      'coreVersion',
      'operations',
      'plugin',
      'version',
    ])
    expect(serialized.entries['version']).toStrictEqual({
      kind: 'literal',
      values: [1],
    })
    expect(serialized.entries['coreVersion']).toStrictEqual({
      kind: 'integer',
    })
    expect(serialized.entries['plugin']).toStrictEqual({ kind: 'string' })
    expect(serialized.entries['operations']).toMatchObject({ kind: 'array' })
  })

  test('コアの形式の版を上げるときは、古い版の投函を今の外枠に変える関数を書く', () => {
    // 投函は期限 (既定 30 日) まで投函口に残り、送り手は古い版のまま送り続けうる。
    // この値を変えるときは、取り込む端末に、coreVersion が古い投函を今の外枠に変える関数を足し、このテストを直す
    expect(coreFormatVersion).toBe(1)
  })

  test('今の版で 1 つのプラグインの本文を作る', () => {
    const body = createDropBody('rss', [])
    expect(body).toStrictEqual({
      version: 1,
      coreVersion: coreFormatVersion,
      plugin: 'rss',
      operations: [],
    })
    expect(findMismatch(dropBodySchema, body)).toBe(undefined)
  })

  test('seq の上限は 2^32', () => {
    expect(senderMaxSeq).toBe(4294967296)
  })
})
