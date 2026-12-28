import { describe, expect, test } from 'vitest'
import { mergeWants } from '@nomie/client-core/blob/device-parts.ts'
import { filePluginDef } from '@nomie/client-core/plugin/builtin/file/index.ts'
import { keepAll } from '@nomie/client-core/plugin/device/keep-all.ts'
import type { BlobRef } from '@nomie/client-core/plugin/type.ts'

/** 端末固有の設定をメモリに持ち、`refs` を返す端末の部分 */
function setup(
  refs: [blob: string, size: number][],
  device: ReturnType<typeof keepAll> = keepAll()
) {
  const stored = new Map<string, unknown>()
  const dropped: string[][] = []
  const part = device({ core: {} })
  const deviceLocal = {
    get: async (key: string) => stored.get(key) as any,
    async set(key: string, value: unknown) {
      if (value === undefined) {
        stored.delete(key)
      } else {
        stored.set(key, value)
      }
    },
    async update(key: string, fn: (value: any) => any) {
      await deviceLocal.set(key, fn(stored.get(key)))
    },
  }
  const context = {
    deviceLocal,
    refs: async () =>
      refs.map(
        ([blob, size], i): BlobRef => ({
          recordId: `r${i}`,
          blob,
          size,
          mediaType: 'image/png',
        })
      ),
    drop: async (blobs: readonly string[]) => {
      dropped.push([...blobs])
      return { kept: [] }
    },
  }
  const { actions, reads } = part
  return {
    fetch: (blobs: string[], options: { allowMetered: boolean }) =>
      actions.fetch(context, blobs, options),
    cancel: (blobs: string[]) => actions.cancel(context, blobs),
    evict: (blobs: string[]) => actions.evict(context, blobs),
    setPolicy: (policy: Parameters<typeof actions.setPolicy>[1]) =>
      actions.setPolicy(context, policy),
    getPolicy: () => reads.getPolicy(context),
    stored,
    dropped,
    /** 要る中身。従量制でも取るものには `!` を付ける */
    wants: async () =>
      (await part.wants(context)).map(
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
    expect([...a.stored]).toEqual([['keep-all-policy', 'manual']])
  })

  test('既定の取り方を渡すと、設定していない端末は、その取り方で取る', async () => {
    const a = setup(
      [
        ['a', 1],
        ['b', 2],
      ],
      keepAll('manual')
    )
    expect(await a.getPolicy()).toBe('manual')
    expect(await a.wants()).toEqual([])
    await a.fetch(['b'], { allowMetered: true })
    expect(await a.wants()).toEqual(['b!'])
    // 設定していなくても、取り方が manual なので消せる
    await a.evict(['b'])
    expect(a.dropped).toEqual([['b']])
    expect(await a.wants()).toEqual([])
    expect([...a.stored]).toEqual([])
    await a.setPolicy('unmetered')
    expect(await a.wants()).toEqual(['a', 'b'])
  })

  test('ビルトインの file は、既定で頼んだものだけを取る', async () => {
    const a = setup(
      [['a', 1]],
      filePluginDef.device as unknown as ReturnType<typeof keepAll>
    )
    expect(await a.getPolicy()).toBe('manual')
    expect(await a.wants()).toEqual([])
  })

  test('頼んだものを先に並べ、従量制でも取るかは、設定か頼み方のどちらかで決まる', async () => {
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

  test('頼んだものは端末固有の設定に書かず、cancel で外す。使う record がまだ無い中身の頼みも覚えておく', async () => {
    const refs: [string, number][] = [
      ['a', 1],
      ['b', 2],
    ]
    const a = setup(refs)
    await a.setPolicy('manual')
    await a.fetch(['a', 'b'], { allowMetered: false })
    expect(await a.wants()).toEqual(['a', 'b'])
    expect([...a.stored.keys()]).toEqual(['keep-all-policy'])
    await a.cancel(['a'])
    expect(await a.wants()).toEqual(['b'])
    refs.splice(1, 1)
    expect(await a.wants()).toEqual([])
    refs.push(['b', 2])
    expect(await a.wants()).toEqual(['b'])
  })

  test('evict は取り方が manual のときだけ消し、頼みも外す。ほかの取り方では断る', async () => {
    const a = setup([
      ['a', 1],
      ['b', 2],
    ])
    await expect(a.evict(['a'])).rejects.toThrowError(
      'blobs can be evicted only when the policy is manual'
    )
    expect(a.dropped).toEqual([])
    await a.setPolicy('manual')
    await a.fetch(['a', 'b'], { allowMetered: false })
    expect(await a.evict(['a'])).toEqual({ kept: [] })
    expect(a.dropped).toEqual([['a']])
    expect(await a.wants()).toEqual(['b'])
  })

  test('取り方に合わない値は書けない', async () => {
    const a = setup([['a', 1]])
    await expect(
      a.setPolicy(
        // @ts-expect-error -- 取り方でない値
        'later-version'
      )
    ).rejects.toThrowError('invalid policy: later-version')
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
