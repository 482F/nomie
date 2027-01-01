<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextArea from '@my/vue/components/text-area/UiTextArea.vue'
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import TagListField from './TagListField.vue'
import { isSendKey, usePostForm, type FindTag } from './use-post-form.ts'

/*
 * 投稿欄の見た目。手順は usePostForm に置き、ここは描いて操作を呼ぶだけにする。
 * 本文の欄の Enter は textarea の既定のまま改行する。Ctrl+Enter か Cmd+Enter は、本文の欄でもタグの入力欄でも送る。
 * タグの並びの初期値は `initialTags` (開いたときと送れた後に読む)。送った結果の知らせは、部品の外から slot で出す
 */

const props = defineProps<{
  send: (text: string, tags: TagInput[]) => Promise<void>
  findTag: FindTag
  initialTags: readonly TagInput[]
}>()

const form = usePostForm(
  (text, tags) => props.send(text, tags),
  (name) => props.findTag(name),
  () => props.initialTags
)
const { text } = form

function onKeydown(event: KeyboardEvent) {
  if (isSendKey(event)) {
    event.preventDefault()
    void form.submit()
  }
}
</script>

<template>
  <form class="post-form" @submit.prevent="form.submit">
    <UiTextArea
      v-model="text"
      name="text"
      :readonly="form.sending.value"
      @keydown="onKeydown"
    />
    <TagListField
      :tag-list="form.tagList"
      :disabled="form.sending.value"
      @send="form.submit"
    />
    <UiButton type="submit" :disabled="!form.canSend.value">送る</UiButton>
    <p v-if="form.error.value" class="post-error">{{ form.error.value }}</p>
    <slot />
  </form>
</template>
