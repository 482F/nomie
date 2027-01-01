import { describe, expect, test } from 'vitest'
import {
  completeTagToken,
  findTagTokenAt,
  parseQuery,
  type Query,
} from '@nomie/client-core/query-language.ts'

/** `|` を caret として取り除いた文字列と caret の位置 */
function atCaret(marked: string): [string, number] {
  const caret = marked.indexOf('|')
  return [marked.slice(0, caret) + marked.slice(caret + 1), caret]
}

/** 条件の木のタグの名前を、出てくる順に並べる */
function tagNames(query: Query): string[] {
  if ('connection' in query) {
    return query.children.flatMap(tagNames)
  }
  return query.kind === 'tag' ? [query.name] : []
}

/** 語以外を `#` の語の名前に置き換えた条件 (置き換えの前後で、ほかの条件が同じかを比べる) */
function withoutTags(query: Query): unknown {
  if ('connection' in query) {
    return {
      connection: query.connection,
      children: query.children.map(withoutTags),
    }
  }
  return query.kind === 'tag' ? 'tag' : query
}

describe('検索欄の # の語', () => {
  test.each([
    ['#to|', { start: 0, end: 3, value: 'to' }],
    ['#|', { start: 0, end: 1, value: '' }],
    ['#t|odo', { start: 0, end: 5, value: 't' }],
    ['@type:messages #to|', { start: 15, end: 18, value: 'to' }],
    ['＃ｔｏ|', { start: 0, end: 3, value: 'ｔｏ' }],
    ["don't #to|", { start: 6, end: 9, value: 'to' }],
    ['#"foo b|', { start: 0, end: 7, value: 'foo b' }],
    ['#"foo b|ar', { start: 0, end: 7, value: 'foo b' }],
    ["#'Foo Bar|' x", { start: 0, end: 10, value: 'Foo Bar' }],
    ['#"a\\"b|"', { start: 0, end: 7, value: 'a"b' }],
    ['@type:"a b" #x|', { start: 12, end: 14, value: 'x' }],
    ['(#a or #b|)', { start: 7, end: 9, value: 'b' }],
    ['"#x y" #z|', { start: 7, end: 9, value: 'z' }],
    ['(#a|', { start: 1, end: 3, value: 'a' }],
    ['#"a "|', { start: 0, end: 5, value: 'a ' }],
    ['#"a\\b|', { start: 0, end: 5, value: 'a\\b' }],
    ['#"a\\\\|', { start: 0, end: 5, value: 'a\\' }],
    ['#"a\\|', { start: 0, end: 4, value: 'a\\' }],
  ])('%s', (marked, expected) => {
    const [text, caret] = atCaret(marked)
    expect(findTagTokenAt(text, caret)).toStrictEqual(expected)
  })

  test.each([
    'to|',
    '|#to',
    '#to |',
    '-#to|',
    '－#to|',
    '@type:mes|',
    '"#x |y"',
    "'#x|'",
    'x @type:"a #b|"',
    '#a (|',
    '',
  ])('%s には語を返さない', (marked) => {
    const [text, caret] = marked === '' ? ['', 0] : atCaret(marked)
    expect(findTagTokenAt(text, caret)).toBeNull()
  })

  test('読める文字列の # の語のどの位置でも、語の範囲を置き換えると、その語だけが別のタグになる', () => {
    const texts = [
      '#a',
      '#todo @type:messages',
      "don't #to x",
      '#"foo bar" or #b',
      "(#x or #'Y Z') word",
      '@type:"a b" #c',
      '#C# #d',
      '＃ａｂ',
    ]
    for (const text of texts) {
      const parsed = parseQuery(text)
      expect(parsed.succeeded).toBe(true)
      const before = parsed.succeeded ? parsed.query : null!
      for (let caret = 0; caret <= text.length; caret++) {
        const token = findTagTokenAt(text, caret)
        if (!token) {
          continue
        }
        const completed = completeTagToken(text, token, 'zzz')
        const after = parseQuery(completed.text)
        expect(after, `${text} at ${caret}`).toMatchObject({ succeeded: true })
        const query = after.succeeded ? after.query : null!
        // 置き換えた語だけが zzz になり、ほかの条件は変わらない
        expect(tagNames(query).filter((n) => n === 'zzz')).toHaveLength(1)
        expect(tagNames(query).length).toBe(tagNames(before).length)
        expect(withoutTags(query)).toStrictEqual(withoutTags(before))
        expect(completed.text.slice(completed.caret - 5, completed.caret)).toBe(
          '#zzz '
        )
      }
    }
  })
})

describe('# の語を置き換える', () => {
  test('後ろに空白が無ければ足し、caret をその後ろにする', () => {
    const [text, caret] = atCaret('@type:messages #to|')
    const token = findTagTokenAt(text, caret)!
    expect(completeTagToken(text, token, 'todo')).toStrictEqual({
      text: '@type:messages #todo ',
      caret: 21,
    })
  })

  test('後ろに空白があれば足さない', () => {
    const [text, caret] = atCaret('#t|o x')
    const token = findTagTokenAt(text, caret)!
    expect(completeTagToken(text, token, 'todo')).toStrictEqual({
      text: '#todo x',
      caret: 6,
    })
  })

  test('囲む必要のある名前は囲む', () => {
    const [text, caret] = atCaret('#a|')
    const token = findTagTokenAt(text, caret)!
    const completed = completeTagToken(text, token, 'a、b')
    expect(completed.text).toBe('#"a、b" ')
    expect(parseQuery(completed.text)).toStrictEqual({
      succeeded: true,
      query: { kind: 'tag', name: 'a、b' },
    })
  })

  test('閉じていない囲みは caret までを置き換え、後ろを残す', () => {
    const [text, caret] = atCaret('#"foo| bar')
    const token = findTagTokenAt(text, caret)!
    expect(completeTagToken(text, token, 'foo').text).toBe('#foo bar')
  })

  test('条件に書けない名前は例外を投げる', () => {
    expect(() => completeTagToken('#a', { start: 0, end: 2 }, 'A')).toThrow()
  })
})
