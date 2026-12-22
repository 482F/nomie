<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { shallowRef, watch } from 'vue'
import { isCommitKey } from './use-post-form.ts'

/*
 * 検索欄。今の検索の文字列を入れておき、Enter か「検索」のボタンで `search` を出す (打っている途中では出さない)。
 * 変換中の Enter は止めない (変換の確定に使う)。検索が外から替わったら (戻る・進む、タグを押す) 欄を合わせる
 */

const props = defineProps<{ query: string }>()
const emit = defineEmits<{ search: [query: string] }>()

const draft = shallowRef(props.query)
watch(
  () => props.query,
  (query) => {
    draft.value = query
  }
)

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
    <UiTextField
      v-model="draft"
      name="query"
      type="search"
      placeholder="#タグ や @type:messages"
      autocomplete="off"
      aria-label="検索"
      @keydown="onKeydown"
    />
    <UiButton type="submit" variant="secondary">検索</UiButton>
  </form>
</template>
