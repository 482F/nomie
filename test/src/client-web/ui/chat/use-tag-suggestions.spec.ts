import type { TagSuggestion } from '@nomie/client-core/plugin/builtin/tag/suggest.ts'
import {
  tagSuggestionLimit,
  useTagSuggestions,
} from '@nomie/client-web/src/ui/chat/use-tag-suggestions.ts'
import { describe, expect, test, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'

function suggestion(name: string, count = 0): TagSuggestion {
  return {
    id: `tag:${name}` as TagSuggestion['id'],
    name,
    displayName: name.toUpperCase(),
    color: '',
    count,
  }
}

/** 呼ばれた順に、手で返せる suggest */
function controlledSuggest() {
  const calls: {
    input: string
    excluded: string[]
    resolve: (r: TagSuggestion[]) => void
    reject: (e: unknown) => void
  }[] = []
  const suggest = vi.fn(
    (input: string, excluded: string[], limit: number) =>
      new Promise<TagSuggestion[]>((resolve, reject) => {
        expect(limit).toBe(tagSuggestionLimit)
        calls.push({ input, excluded, resolve, reject })
      })
  )
  return { suggest, calls }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await nextTick()
  }
}

describe('useTagSuggestions', () => {
  test('入力が null なら呼ばずに空、文字があれば呼んで、候補を UiComboBox の形にする', async () => {
    const { suggest, calls } = controlledSuggest()
    const input = shallowRef<string | null>(null)
    const scope = effectScope()
    const result = scope.run(() =>
      useTagSuggestions(suggest, input, shallowRef(['x']))
    )!
    await flush()
    expect(suggest).not.toHaveBeenCalled()

    input.value = 'a'
    await flush()
    expect(calls.map(({ input, excluded }) => [input, excluded])).toEqual([
      ['a', ['x']],
    ])
    calls[0]!.resolve([suggestion('ab', 2)])
    await flush()
    expect(result.options.value).toEqual([
      { key: 'ab', label: '#AB', detail: '2' },
    ])

    input.value = null
    await flush()
    expect(result.options.value).toEqual([])
    scope.stop()
  })

  test('呼んでいる間に入力が変わっても重ねて呼ばず、返ってから最新の入力で 1 回だけ呼び直し、古い結果は使わない', async () => {
    const { suggest, calls } = controlledSuggest()
    const input = shallowRef<string | null>('a')
    const scope = effectScope()
    const result = scope.run(() =>
      useTagSuggestions(suggest, input, shallowRef([]))
    )!
    await flush()
    input.value = 'ab'
    await flush()
    input.value = 'abc'
    await flush()
    expect(calls).toHaveLength(1)

    calls[0]!.resolve([suggestion('a')])
    await flush()
    expect(result.options.value).toEqual([])
    expect(calls.map(({ input }) => input)).toEqual(['a', 'abc'])
    calls[1]!.resolve([suggestion('abc')])
    await flush()
    expect(result.options.value.map(({ key }) => key)).toEqual(['abc'])
    scope.stop()
  })

  test('除く名前が変わっても呼び直し、失敗したら候補を空にする', async () => {
    const { suggest, calls } = controlledSuggest()
    const excluded = shallowRef<readonly string[]>([])
    const scope = effectScope()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = scope.run(() =>
      useTagSuggestions(suggest, shallowRef('a'), excluded)
    )!
    await flush()
    calls[0]!.resolve([suggestion('a')])
    await flush()
    expect(result.options.value).toHaveLength(1)

    excluded.value = ['a']
    await flush()
    expect(calls[1]!.excluded).toEqual(['a'])
    calls[1]!.reject(new Error('boom'))
    await flush()
    expect(result.options.value).toEqual([])
    expect(error).toHaveBeenCalled()
    error.mockRestore()
    scope.stop()
  })
})
