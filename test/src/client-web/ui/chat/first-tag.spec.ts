import { firstTagName } from '@nomie/client-web/src/ui/chat/first-tag.ts'
import { describe, expect, test } from 'vitest'

describe('query の最初のタグ (firstTagName)', () => {
  test('and と or の子を前から順に見た最初の #名前。読めないか、タグが無ければ null', () => {
    expect(firstTagName('#b or #a')).toBe('b')
    expect(firstTagName('会議 (@type:messages or #Todo) #x')).toBe('todo')
    expect(firstTagName('word @type:messages')).toBeNull()
    expect(firstTagName('')).toBeNull()
    expect(firstTagName('#a (')).toBeNull()
  })
})
