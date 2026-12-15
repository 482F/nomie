import { describe, expect, test } from 'vitest'
import {
  isValidTagDisplayName,
  isValidTagName,
  isWellFormedTagDisplayName,
  normalizeTagDisplayName,
  normalizeTagName,
  toTagInput,
} from '@nomie/client-core/plugin/builtin/tag/name.ts'

const zwsp = '​'

/** 割り当て済みのすべてのコードポイント (サロゲートと未割り当てを除く) */
function* assignedCodePoints() {
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (0xd800 <= cp && cp <= 0xdfff) {
      continue
    }
    const char = String.fromCodePoint(cp)
    if (/\p{Cn}/u.test(char)) {
      continue
    }
    yield char
  }
}

/**
 * コードポイントの前後に、変換の境目になりやすい文字を足した入力。
 * すべての組み合わせ (約 2,400 万の入力) は時間がかかるので、TAG_NAME_EXHAUSTIVE=1 のときだけ確かめる。ふだんは境目の代表だけ
 */
const exhaustive = process.env['TAG_NAME_EXHAUSTIVE'] === '1'
const prefixes = exhaustive
  ? ['', '#', '＃', ' ', '　', '\t', '\0', zwsp, '­', '‮', '́', 'a']
  : ['', '#', zwsp]
const suffixes = exhaustive ? ['', '#', ' ', '́', '\0', 'a', ' a'] : ['', ' a']

/** すべての入力で、変換が冪等で、結果が空か規則に合うことを確かめる。合わない入力を返す */
function findViolations(
  normalize: (input: string) => string,
  isValid: (name: string) => boolean
) {
  const violations: string[] = []
  for (const char of assignedCodePoints()) {
    for (const prefix of prefixes) {
      for (const suffix of suffixes) {
        const input = prefix + char + suffix
        const once = normalize(input)
        if (normalize(once) !== once || (once !== '' && !isValid(once))) {
          violations.push(input)
        }
      }
    }
  }
  return violations
}

describe('タグの名前の規則', () => {
  test('変換: 大文字と小文字・全角・先頭の #・書式の文字・空白をそろえる', () => {
    const inputs = [
      ' #ToDo ',
      'ｔｏｄｏ',
      '＃仕事',
      `to${zwsp}do`,
      'Shopping　\tList ',
    ]

    const names = inputs.map(normalizeTagName)

    expect(names).toEqual(['todo', 'todo', '仕事', 'todo', 'shopping-list'])
    expect(names.every(isValidTagName)).toBe(true)
  })

  test('書式の文字の後ろの # と、空白をはさんだ # も除く', () => {
    expect(normalizeTagName(`${zwsp}#todo`)).toBe('todo')
    expect(normalizeTagName('# #todo')).toBe('todo')
  })

  test('規則に合わない名前', () => {
    for (const name of ['', 'a b', 'a\tb', `to${zwsp}do`, '#todo', 'Todo']) {
      expect(isValidTagName(name), name).toBe(false)
    }
    expect(isValidTagName('a'.repeat(1000))).toBe(true)
    expect(isValidTagName('shopping-list')).toBe(true)
  })

  test('冪等: 割り当て済みのすべてのコードポイントの前後に文字を足した入力を 2 回変えても同じで、結果は空か規則に合う', () => {
    expect(findViolations(normalizeTagName, isValidTagName)).toEqual([])
  }, 300_000)
})

describe('タグの表示名の規則', () => {
  test('変換: 大文字と小文字は保ち、全角の英数字を半角にし、向きを変える文字を除く', () => {
    const family = '\u{1f468}‍\u{1f469}‍\u{1f467}'
    const england =
      '\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}'

    expect(normalizeTagDisplayName(' #iPhone ')).toBe('iPhone')
    expect(normalizeTagDisplayName('a‮b')).toBe('ab')
    expect(normalizeTagDisplayName(family)).toBe(family)
    expect(normalizeTagDisplayName(england)).toBe(england)
    expect(normalizeTagDisplayName('ＴｏＤｏ')).toBe('ToDo')
    expect(normalizeTagDisplayName('Shopping　List')).toBe('Shopping List')
  })

  test('規則に合わない表示名', () => {
    for (const name of [
      '',
      '#todo',
      ' todo',
      'todo ',
      'a  b',
      'a\u0007b',
      'a‮b',
    ]) {
      expect(isWellFormedTagDisplayName(name), name).toBe(false)
      expect(isValidTagDisplayName(name), name).toBe(false)
    }
    expect(isValidTagDisplayName('Shopping List')).toBe(true)
    expect(isValidTagDisplayName('ＴｏＤｏ')).toBe(false)
  })

  test('冪等: 割り当て済みのすべてのコードポイントの前後に文字を足した入力を 2 回変えても同じで、結果は空か規則に合う', () => {
    expect(
      findViolations(normalizeTagDisplayName, isValidTagDisplayName)
    ).toEqual([])
  }, 300_000)
})

describe('投稿欄の入力からタグを作る', () => {
  test('名前と表示名をそれぞれ変え、名前が空なら null', () => {
    expect(toTagInput(' #Shopping List ')).toEqual({
      name: 'shopping-list',
      displayName: 'Shopping List',
    })
    expect(toTagInput(' # ')).toBeNull()
    expect(toTagInput(zwsp)).toBeNull()
  })
})
