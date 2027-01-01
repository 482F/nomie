import type { ComboBoxOption } from '@my/vue/components/combo-box/UiComboBox.vue'
import type { TagSuggestion } from '@nomie/client-core/plugin/builtin/tag/suggest.ts'
import { computed, shallowRef, watch, type Ref } from 'vue'

/*
 * タグの入力欄の候補 (change tag-completion の Decision 4)。入力が null なら候補を空にし、そうでなければ `suggest` (tag の core の suggestTags) を呼ぶ。
 * 呼んでいる間に入力が変わったら、返ってから最新の入力で 1 回だけ呼び直す (公開面の core はログの列の中で読むので、打鍵ごとに並べない)。
 * 最新の入力の結果だけを使い、失敗したら候補を空にする
 */

/** 候補を引く関数 (tag の core の suggestTags) */
export type SuggestTags = (
  input: string,
  excludedNames: string[],
  limit: number
) => Promise<TagSuggestion[]>

/** 一度に出す候補の数 */
export const tagSuggestionLimit = 8

/** 候補を `UiComboBox` に渡す形にする。key はタグの名前 */
export function toTagOption(suggestion: TagSuggestion): ComboBoxOption {
  return {
    key: suggestion.name,
    label: `#${suggestion.displayName}`,
    detail: String(suggestion.count),
  }
}

/** タグの候補。`input` は引く文字列 (null なら出さない)、`excluded` は出さないタグの名前 */
export function useTagSuggestions(
  suggest: SuggestTags,
  input: Ref<string | null>,
  excluded: Ref<readonly string[]>
) {
  const suggestions = shallowRef<readonly TagSuggestion[]>([])
  /** 呼んでいる途中か */
  let running = false
  /** 最後に候補にした条件 (呼び直しが要るかの判定) */
  let latestKey: string | null = null

  const request = computed(() =>
    input.value === null
      ? null
      : { input: input.value, excluded: [...excluded.value] }
  )

  async function run() {
    if (running) {
      return
    }
    running = true
    try {
      for (;;) {
        const current = request.value
        const key = JSON.stringify(current)
        if (key === latestKey) {
          return
        }
        latestKey = key
        if (current === null) {
          suggestions.value = []
          continue
        }
        let result: readonly TagSuggestion[]
        try {
          result = await suggest(
            current.input,
            current.excluded,
            tagSuggestionLimit
          )
        } catch (e) {
          console.error('failed to suggest tags', e)
          result = []
        }
        // 呼んでいる間に条件が変わったら、この結果は使わずに呼び直す
        if (JSON.stringify(request.value) === key) {
          suggestions.value = result
        }
      }
    } finally {
      running = false
    }
  }

  watch(
    request,
    () => {
      void run()
    },
    { immediate: true }
  )

  return {
    /** 候補 (付いている数などを含む) */
    suggestions: computed(() => suggestions.value),
    /** `UiComboBox` に渡す候補 */
    options: computed(() => suggestions.value.map(toTagOption)),
  }
}
