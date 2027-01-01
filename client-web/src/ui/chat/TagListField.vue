<script setup lang="ts">
import UiChip from '@my/vue/components/chip/UiChip.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { isCommitKey, isSendKey } from './use-post-form.ts'
import type { TagList } from './use-tag-list.ts'

/*
 * タグの並びの入力の見た目 (投稿欄とチャンネルの設定が使う)。手順は useTagList に置き、ここは描いて操作を呼ぶだけにする。
 * 入力欄の Enter はタグを 1 つ確定し (form は送らない。変換中の Enter は止めない)、Ctrl+Enter か Cmd+Enter は `send` を出す。
 * 確定したタグは並べ、× のボタンで外せる
 */

const props = defineProps<{
  tagList: TagList
  disabled: boolean
}>()
const emit = defineEmits<{ send: [] }>()
const { draft } = props.tagList

function onKeydown(event: KeyboardEvent) {
  if (isSendKey(event)) {
    event.preventDefault()
    emit('send')
    return
  }
  if (event.key === 'Enter') {
    // 変換中でない Enter はタグを確定する。どちらも form の既定 (送る) は止め、変換中の Enter は止めない (変換の確定に使う)
    if (isCommitKey(event)) {
      event.preventDefault()
      void props.tagList.commit()
    }
  }
}
</script>

<template>
  <ul v-if="props.tagList.tags.value.length > 0" class="post-tags">
    <li
      v-for="tag in props.tagList.tags.value"
      :key="tag.name"
      class="post-tag"
      :data-tag-name="tag.name"
    >
      <UiChip
        :remove-label="`#${tag.displayName} を外す`"
        :disabled="props.disabled"
        @remove="props.tagList.remove(tag.name)"
      >
        <span class="post-tag-name">#{{ tag.displayName }}</span>
      </UiChip>
    </li>
  </ul>
  <UiTextField
    v-model="draft"
    name="tag"
    placeholder="タグ"
    autocomplete="off"
    :readonly="props.disabled"
    @keydown="onKeydown"
  />
</template>

<style scoped>
.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25em;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
