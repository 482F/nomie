import { describe, expect, test } from 'vitest'
import { mergeWants } from '@nomie/client-core/blob/device-parts.ts'
import { keepAll } from '@nomie/client-core/plugin/device/keep-all.ts'
import type { BlobRef, DeviceValue } from '@nomie/client-core/plugin/type.ts'

/** 端末固有の値をメモリに持ち、`refs` を返す端末の部分 */
function setup(refs: [blob: string, size: number][]) {
  const stored = new Map<string, DeviceValue>()
  const dropped: string[][] = []
  const part = keepAll()({
    refs: async () =>
      refs.map(
        ([blob, size], i): BlobRef => ({
          recordId: `r${i}`,
          blob,
          size,
          mediaType: 'image/png',
        })
      ),
    values: {
      get: async (key) => stored.get(key),
      entries: async (prefix) =>
        new Map([...stored].filter(([key]) => key.startsWith(prefix))),
      async set(values) {
        for (const [key, value] of values) {
          if (value === undefined) {
            stored.delete(key)
          } else {
            stored.set(key, value)
          }
        }
      },
    },
    drop: async (blobs) => {
      dropped.push([...blobs])
      return { kept: [] }
    },
  })
  return {
    ...part.actions,
    stored,
    dropped,
    /** 要る中身。従量制でも取るものには `!` を付ける */
    wants: async () =>
      (await part.wants()).map(
        ({ blob, allowMetered }) => blob + (allowMetered ? '!' : '')
      ),
  }
}

describe('keepAll', () => {
  test('設定ごとの一覧。小さいものから並べ、同じ中身は 1 つにする', async () => {
    const a = setup([
      ['big', 30],
      ['small', 10],
      ['middle', 20],
      ['small', 10],
    ])
    expect(await a.getPolicy()).toBe('unmetered')
    expect(await a.wants()).toEqual(['small', 'middle', 'big'])
    await a.setPolicy('always')
    expect(await a.wants()).toEqual(['small!', 'middle!', 'big!'])
    await a.setPolicy('manual')
    expect(await a.wants()).toEqual([])
  })

  test('求めたものを先に並べ、従量制でも取るかは、設定か求め方のどちらかで決まる', async () => {
    const a = setup([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ])
    await a.fetch(['c'], { allowMetered: false })
    await a.fetch(['b'], { allowMetered: true })
    expect(await a.wants()).toEqual(['b!', 'c', 'a'])
    await a.setPolicy('manual')
    expect(await a.wants()).toEqual(['b!', 'c'])
    await a.setPolicy('always')
    expect(await a.wants()).toEqual(['b!', 'c!', 'a!'])
  })

  test('同じ番号には、後から呼んだほうが残る。cancel は「取らない」を消さない', async () => {
    const a = setup([
      ['a', 1],
      ['b', 2],
    ])
    await a.fetch(['a'], { allowMetered: false })
    expect(await a.evict(['a'])).toEqual({ kept: [] })
    expect(a.dropped).toEqual([['a']])
    expect(await a.wants()).toEqual(['b'])
    await a.cancel(['a', 'b'])
    expect(await a.wants()).toEqual(['b'])
    await a.fetch(['a'], { allowMetered: false })
    expect(await a.wants()).toEqual(['a', 'b'])
    await a.setPolicy('manual')
    await a.cancel(['a'])
    expect(await a.wants()).toEqual([])
    expect([...a.stored.keys()]).toEqual(['policy'])
  })

  test('読めない値は、無いものとして扱う', async () => {
    const a = setup([['a', 1]])
    a.stored.set('policy', { kind: 'later-version' })
    a.stored.set('blob:a', 'later-version')
    expect(await a.getPolicy()).toBe('unmetered')
    expect(await a.wants()).toEqual(['a'])
  })
})

describe('mergeWants', () => {
  const want = (blob: string, allowMetered = false) => ({ blob, allowMetered })

  test('一覧を先頭から交互に並べ、同じ中身は 1 つにして、どれかが従量制でも取るならそうする', () => {
    expect([
      ...mergeWants([
        [want('a'), want('b'), want('c')],
        [want('x'), want('a', true)],
        [],
      ]),
    ]).toEqual([
      ['a', true],
      ['x', false],
      ['b', false],
      ['c', false],
    ])
    expect(
      [...mergeWants([[want('a', true)], [want('a')]])].map(
        ([, metered]) => metered
      )
    ).toEqual([true])
    expect(mergeWants([])).toEqual(new Map())
  })
})
