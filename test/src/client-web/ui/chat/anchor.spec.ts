import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  estimatedCursor,
  formatAnchor,
  parseAnchor,
} from '@nomie/client-web/src/ui/chat/anchor.ts'
import { describe, expect, test } from 'vitest'

describe('timeline の at の値', () => {
  test('messages/<id> を解き、作った値と往復する', () => {
    const id = uuidv7()
    expect(formatAnchor(id)).toBe(`messages/${id}`)
    expect(parseAnchor(formatAnchor(id))).toEqual({ kind: 'message', id })
  })

  test('空は none、type が違うか ID が空なら invalid', () => {
    expect(parseAnchor('')).toEqual({ kind: 'none' })
    expect(parseAnchor('tags/x')).toEqual({ kind: 'invalid' })
    expect(parseAnchor('messages/')).toEqual({ kind: 'invalid' })
    expect(parseAnchor('x')).toEqual({ kind: 'invalid' })
  })

  test('まだ届いていない件の位置は、ID の UUIDv7 の時刻。UUIDv7 でなければ null', () => {
    const id = uuidv7(1_700_000_000_000)
    expect(estimatedCursor(id)).toEqual({ createdAt: 1_700_000_000_000, id })
    expect(estimatedCursor('not-a-uuid')).toBeNull()
  })
})
