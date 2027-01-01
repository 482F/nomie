<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiComboBox from '@my/vue/components/combo-box/UiComboBox.vue'
import {
  completeTagToken,
  findTagTokenAt,
} from '@nomie/client-core/query-language.ts'
import { computed, shallowRef, watch } from 'vue'
import { isCommitKey } from './use-post-form.ts'
import { useTagSuggestions, type SuggestTags } from './use-tag-suggestions.ts'

/*
 * 検索欄。今の検索の文字列を入れておき、Enter か「検索」のボタンで `search` を出す (打っている途中では出さない)。
 * 変換中の Enter は止めない (変換の確定に使う)。検索が外から替わったら (戻る・進む、タグを押す) 欄を合わせる。
 * caret のある語が `#` で始まれば、その値で引いたタグの候補を出し、選ぶと語をそのタグの条件と空白に置き換える (検索はしない。change tag-completion)
 */

const props = defineProps<{ query: string; suggestTags: SuggestTags }>()
const emit = defineEmits<{ search: [query: string] }>()

const draft = shallowRef(props.query)
const caret = shallowRef(props.query.length)
watch(
  () => props.query,
  (query) => {
    draft.value = query
  }
)

const token = computed(() => findTagTokenAt(draft.value, caret.value))
const { options } = useTagSuggestions(
  (input, excluded, limit) => props.suggestTags(input, excluded, limit),
  computed(() => token.value?.value ?? null),
  computed(() => [])
)

function onSelect(name: string) {
  const current = token.value
  if (!current) {
    return
  }
  const completed = completeTagToken(draft.value, current, name)
  draft.value = completed.text
  caret.value = completed.caret
}

function submit() {
  emit('search', draft.value)
}

function onKeydown(event: KeyboardEvent) {
  if (isCommitKey(event)) {
    // form の既定 (送る) と重ねて出さない
    event.preventDefault()
    submit()
  }
}
</script>

<template>
  <form class="search-box" role="search" @submit.prevent="submit">
    <UiComboBox
      v-model="draft"
      v-model:caret="caret"
      :options="options"
      name="query"
      type="search"
      placeholder="#タグ や @type:messages"
      autocomplete="off"
      aria-label="検索"
      @select="onSelect"
      @keydown="onKeydown"
    />
    <UiButton type="submit" variant="secondary">検索</UiButton>
  </form>
</template>
