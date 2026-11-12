import { describe, expect, test } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { compareOperations } from '@nomie/client-core/operation-order.ts'

describe('compareOperations', () => {
  test('lamport の小さい方が先になる', () => {
    // id の順とは逆にしても、lamport で決まる
    const a = { lamport: 1, id: 'b' }
    const b = { lamport: 2, id: 'a' }
    expect(assertIsNotAny(compareOperations(a, b)).is<number>()).toBeLessThan(0)
    expect(compareOperations(b, a)).toBeGreaterThan(0)
  })

  test('lamport が等しければ、id の小さい方が先になる', () => {
    const a = {
      lamport: 5,
      id: '0190a1b2-0000-7000-8000-000000000000',
    }
    const b = {
      lamport: 5,
      id: '0190a1b2-0000-7000-8000-000000000001',
    }
    expect(compareOperations(a, b)).toBeLessThan(0)
    expect(compareOperations(b, a)).toBeGreaterThan(0)
  })

  test('同じ lamport と id なら 0 になる', () => {
    expect(
      compareOperations({ lamport: 3, id: 'x' }, { lamport: 3, id: 'x' })
    ).toBe(0)
  })

  test('引数を入れ替えると結果が反転し、並べ替えの結果は入力の順によらない', () => {
    const operations = [
      { lamport: 2, id: 'c' },
      { lamport: 1, id: 'z' },
      { lamport: 2, id: 'a' },
      { lamport: 3, id: 'a' },
      { lamport: 1, id: 'b' },
    ]
    for (const a of operations) {
      for (const b of operations) {
        // 0 と -0 を区別しないよう、和が 0 になることで確かめる
        expect(
          Math.sign(compareOperations(a, b)) +
            Math.sign(compareOperations(b, a))
        ).toBe(0)
      }
    }

    const expected = [
      { lamport: 1, id: 'b' },
      { lamport: 1, id: 'z' },
      { lamport: 2, id: 'a' },
      { lamport: 2, id: 'c' },
      { lamport: 3, id: 'a' },
    ]
    expect([...operations].sort(compareOperations)).toEqual(expected)
    expect([...operations].reverse().sort(compareOperations)).toEqual(expected)
  })

  test('lamport を持たない引数は型エラーになる', () => {
    expect(() =>
      compareOperations(
        { lamport: 1, id: 'a' },
        // @ts-expect-error -- lamport が無い
        { id: 'b' }
      )
    )
  })
})
