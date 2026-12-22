import {
  findMergeBase,
  hasConflictMarkers,
  hasMissingBases,
  matchLines,
  mergeLines,
  proposeMerge,
  type MergeVersion,
} from '@nomie/client-web/src/ui/note/merge.ts'
import { describe, expect, test } from 'vitest'

const labels = { ours: 'A', theirs: 'B' }

/** 最長共通部分列の長さ (素直な動的計画法。matchLines の結果と比べる) */
function lcsLength(a: readonly string[], b: readonly string[]) {
  const table = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      table[i]![j] =
        a[i - 1] === b[j - 1]
          ? table[i - 1]![j - 1]! + 1
          : Math.max(table[i - 1]![j]!, table[i]![j - 1]!)
    }
  }
  return table[a.length]![b.length]!
}

/** 決まった種から作る擬似乱数 (テストを繰り返しても同じ並びにする) */
function random(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31
    return state / 2 ** 31
  }
}

function version(
  id: string,
  text: string,
  bases: string[],
  lamport: number,
  user: string | null = null
): MergeVersion {
  return { id, text, user, lamport, time: 0, bases }
}

describe('行の一致 (matchLines)', () => {
  test('一致した行の組は位置の順に増え、どれも同じ行で、数は最長共通部分列と等しい', () => {
    const next = random(1)
    const lines = () =>
      Array.from(
        { length: Math.floor(next() * 10) },
        () => 'abc'[Math.floor(next() * 3)]!
      )
    for (let round = 0; round < 500; round++) {
      const a = lines()
      const b = lines()
      const pairs = matchLines(a, b)
      expect(pairs).toHaveLength(lcsLength(a, b))
      pairs.forEach(([x, y], i) => {
        expect(a[x]).toBe(b[y])
        if (i > 0) {
          expect(x).toBeGreaterThan(pairs[i - 1]![0])
          expect(y).toBeGreaterThan(pairs[i - 1]![1])
        }
      })
    }
  })

  test('片方が空なら一致は無い', () => {
    expect(matchLines([], ['a'])).toEqual([])
    expect(matchLines(['a'], [])).toEqual([])
  })
})

describe('行単位の 3-way マージ (mergeLines)', () => {
  test('別の行の直しは両方を採る', () => {
    expect(mergeLines('a\nb\nc', 'A\nb\nc', 'a\nb\nC', labels)).toEqual({
      text: 'A\nb\nC',
      conflicts: 0,
    })
  })

  test('片方だけが直した所は直した方を、両方が同じに直した所はその内容を採る', () => {
    expect(mergeLines('a\nb', 'a\nb', 'a\nB', labels).text).toBe('a\nB')
    expect(mergeLines('a\nb', 'a\nB', 'a\nb', labels).text).toBe('a\nB')
    expect(mergeLines('a\nb', 'x\nb', 'x\nb', labels)).toEqual({
      text: 'x\nb',
      conflicts: 0,
    })
  })

  test('足した行と消した行を合わせる', () => {
    expect(mergeLines('a\nb\nc', 'a\nc', 'a\nb\nc\nd', labels).text).toBe(
      'a\nc\nd'
    )
  })

  test('隣り合う行の直しは、同じ所の直しとして印で囲む (動かない行を挟まないと、どちらの順か決められない)', () => {
    expect(mergeLines('a\nb\nc', 'A\nb\nc', 'a\nB\nc', labels)).toEqual({
      text: '<<<<<<< A\nA\nb\n======= B\na\nB\n>>>>>>> B\nc',
      conflicts: 1,
    })
  })

  test('同じ所を違って直したら、印の行で囲む (始めの印に片方の、区切りと終わりの印にもう片方のラベル)', () => {
    expect(mergeLines('a', 'b', 'c', labels)).toEqual({
      text: '<<<<<<< A\nb\n======= B\nc\n>>>>>>> B',
      conflicts: 1,
    })
  })

  test('末尾の改行の有無を保つ', () => {
    expect(mergeLines('a\n', 'a\nb\n', 'a\n', labels).text).toBe('a\nb\n')
    expect(mergeLines('a\nb', 'a\nb\n', 'A\nb', labels).text).toBe('A\nb\n')
  })

  test('片方が祖先のままなら、もう片方の本文に戻る (乱数の本文で)', () => {
    const next = random(7)
    const text = () =>
      Array.from(
        { length: Math.floor(next() * 8) },
        () => 'abcd'[Math.floor(next() * 4)]!
      ).join('\n')
    for (let round = 0; round < 300; round++) {
      const base = text()
      const changed = text()
      expect(mergeLines(base, base, changed, labels)).toEqual({
        text: changed,
        conflicts: 0,
      })
      expect(mergeLines(base, changed, base, labels)).toEqual({
        text: changed,
        conflicts: 0,
      })
    }
  })

  test('祖先が無ければ、空の本文を祖先として合わせる (同じなら 1 つ、違えば印で囲む)', () => {
    expect(mergeLines(null, 'a', 'a', labels).text).toBe('a')
    expect(mergeLines(null, 'a', 'b', labels).conflicts).toBe(1)
  })
})

describe('食い違いの印', () => {
  test('3 種類の印の行のどれかがあれば真。記号だけの行 (Markdown の見出しの下線) や行の途中は印でない', () => {
    expect(hasConflictMarkers('x\n<<<<<<< A\ny')).toBe(true)
    expect(hasConflictMarkers('x\n======= B')).toBe(true)
    expect(hasConflictMarkers('>>>>>>> B')).toBe(true)
    expect(hasConflictMarkers('Title\n=======\ntext')).toBe(false)
    expect(hasConflictMarkers('a <<<<<<< A')).toBe(false)
    expect(hasConflictMarkers('<<<<<<<< A')).toBe(false)
  })
})

describe('共通の祖先', () => {
  test('2 つの版の共通の祖先のうち、ほかの共通の祖先の祖先でないものを使う', () => {
    const versions = [
      version('v1', 'a', [], 1),
      version('v2', 'b', ['v1'], 2),
      version('v3', 'c', ['v2'], 3),
      version('v4', 'd', ['v2'], 3),
    ]
    expect(findMergeBase(versions, ['v3'], 'v4')?.id).toBe('v2')
  })

  test('候補が複数なら (lamport, id) が最も後のもの', () => {
    // 交差したマージ: v4 と v5 はどちらも v2 と v3 を元にする
    const versions = [
      version('v1', 'a', [], 1),
      version('v2', 'b', ['v1'], 2),
      version('v3', 'c', ['v1'], 2),
      version('v4', 'd', ['v2', 'v3'], 3),
      version('v5', 'e', ['v2', 'v3'], 3),
    ]
    expect(findMergeBase(versions, ['v4'], 'v5')?.id).toBe('v3')
  })

  test('届いていない版の先はたどらず、共通の祖先が無ければ null', () => {
    const versions = [version('v3', 'c', ['v2'], 3), version('v4', 'd', [], 1)]
    expect(findMergeBase(versions, ['v3'], 'v4')).toBeNull()
  })

  test('bases が循環した版でも、たどりは止まる', () => {
    const versions = [
      version('v1', 'a', ['v2'], 1),
      version('v2', 'b', ['v1'], 2),
      version('v3', 'c', ['v1'], 3),
    ]
    // 共通の祖先がどれも互いの祖先になるので候補が無く、祖先の無いマージになる
    expect(findMergeBase(versions, ['v3'], 'v2')).toBeNull()
    expect(hasMissingBases(versions, ['v3', 'v2'])).toBe(false)
  })

  test('heads の祖先が届いていない版を元にしていれば、届いていない版がある', () => {
    const arrived = [version('v1', 'a', [], 1), version('v3', 'c', ['v2'], 3)]
    expect(hasMissingBases(arrived, ['v1', 'v3'])).toBe(true)
    expect(
      hasMissingBases([...arrived, version('v2', 'b', ['v1'], 2)], ['v3'])
    ).toBe(false)
  })
})

describe('マージの案 (proposeMerge)', () => {
  test('3 つの heads を、表示する版から順に合わせる。2 段目の祖先はそれまでに合わせた版との共通の祖先', () => {
    const versions = [
      version('v1', 'a\nb\nc\nd\ne', [], 1),
      version('v2', 'A\nb\nc\nd\ne', ['v1'], 2, 'alice'),
      version('v3', 'a\nb\nC\nd\ne', ['v1'], 2, 'bob'),
      version('v4', 'a\nb\nc\nd\nE', ['v1'], 2, 'carol'),
    ]
    const proposal = proposeMerge(
      versions,
      ['v2', 'v3', 'v4'],
      (v) => v.user ?? '',
      'merged'
    )
    expect(proposal.text).toBe('A\nb\nC\nd\nE')
    expect(proposal.conflicts).toBe(0)
    expect(proposal.bases.map((base) => base?.id)).toEqual(['v1', 'v1'])
  })

  test('印の行のラベルは、1 段目は両方の版の説明、2 段目以降のそれまでの本文は merged', () => {
    const versions = [
      version('v1', 'a', [], 1),
      version('v2', 'b', ['v1'], 2, 'alice'),
      version('v3', 'c', ['v1'], 2, 'bob'),
      version('v4', 'd', ['v1'], 2, 'carol'),
    ]
    const proposal = proposeMerge(
      versions,
      ['v2', 'v3', 'v4'],
      (v) => v.user ?? '',
      'merged'
    )
    expect(proposal.conflicts).toBe(2)
    const lines = proposal.text.split('\n')
    expect(lines[0]).toBe('<<<<<<< merged')
    expect(lines).toContain('<<<<<<< alice')
    expect(lines).toContain('======= bob')
    expect(lines).toContain('>>>>>>> carol')
  })
})
