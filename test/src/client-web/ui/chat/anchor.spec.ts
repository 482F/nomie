import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  estimatedCursor,
  formatAnchor,
  parseAnchor,
} from '@nomie/client-web/src/ui/chat/anchor.ts'
import { describe, expect, test } from 'vitest'

describe('timeline の at の値', () => {
  test('<type>/<id> を解き、作った値と往復する (ID は / を含みうる)', () => {
    const id = uuidv7()
    expect(formatAnchor('messages', id)).toBe(`messages/${id}`)
    for (const [type, value] of [
      ['messages', id],
      ['tags', 'tag:a/b'],
    ] as const) {
      expect(parseAnchor(formatAnchor(type, value))).toEqual({
        kind: 'record',
        type,
        id: value,
      })
    }
  })

  test('空は none、type か ID が空なら invalid', () => {
    expect(parseAnchor('')).toEqual({ kind: 'none' })
    expect(parseAnchor('messages/')).toEqual({ kind: 'invalid' })
    expect(parseAnchor('/x')).toEqual({ kind: 'invalid' })
    expect(parseAnchor('x')).toEqual({ kind: 'invalid' })
  })

  test('まだ届いていない件の位置は、ID の UUIDv7 の時刻。UUIDv7 でなければ null', () => {
    const id = uuidv7(1_700_000_000_000)
    expect(estimatedCursor(id)).toEqual({
      createdAt: 1_700_000_000_000,
      id,
      source: '',
    })
    expect(estimatedCursor('not-a-uuid')).toBeNull()
  })
})
