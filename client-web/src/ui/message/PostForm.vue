<script setup lang="ts">
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import {
  isCommitTagKey,
  isSendKey,
  usePostForm,
  type FindTag,
} from './use-post-form.ts'

/*
 * 投稿欄の見た目。手順は usePostForm に置き、ここは描いて操作を呼ぶだけにする。
 * 本文の欄の Enter は textarea の既定のまま改行し、タグの入力欄の Enter はタグを 1 つ確定する (form は送らない)。
 * Ctrl+Enter か Cmd+Enter は、どちらの欄でも送る。確定したタグは並べ、× のボタンで外せる
 */

const props = defineProps<{
  send: (text: string, tags: TagInput[]) => Promise<void>
  findTag: FindTag
}>()

const form = usePostForm(
  (text, tags) => props.send(text, tags),
  (name) => props.findTag(name)
)
const { text, tagDraft } = form

function onKeydown(event: KeyboardEvent) {
  if (isSendKey(event)) {
    event.preventDefault()
    void form.submit()
  }
}

function onTagKeydown(event: KeyboardEvent) {
  if (isSendKey(event)) {
    event.preventDefault()
    void form.submit()
    return
  }
  if (event.key === 'Enter') {
    // 変換中でない Enter はタグを確定する。どちらも form の既定 (送る) は止め、変換中の Enter は止めない (変換の確定に使う)
    if (isCommitTagKey(event)) {
      event.preventDefault()
      void form.commitTag()
    }
  }
}
</script>

<template>
  <form class="post-form" @submit.prevent="form.submit">
    <textarea
      v-model="text"
      name="text"
      :readonly="form.sending.value"
      @keydown="onKeydown"
    />
    <ul v-if="form.tags.value.length > 0" class="post-tags">
      <li
        v-for="tag in form.tags.value"
        :key="tag.name"
        class="post-tag"
        :data-tag-name="tag.name"
      >
        <span>#{{ tag.displayName }}</span>
        <button
          type="button"
          :aria-label="`#${tag.displayName} を外す`"
          :disabled="form.sending.value"
          @click="form.removeTag(tag.name)"
        >
          ×
        </button>
      </li>
    </ul>
    <input
      v-model="tagDraft"
      name="tag"
      placeholder="タグ"
      autocomplete="off"
      :readonly="form.sending.value"
      @keydown="onTagKeydown"
    />
    <button type="submit" :disabled="!form.canSend.value">送る</button>
    <p v-if="form.error.value" class="post-error">{{ form.error.value }}</p>
  </form>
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
.post-tag {
  border: 1px solid currentColor;
  border-radius: 0.25em;
  padding: 0 0.25em;
  overflow-wrap: anywhere;
}
</style>
