<script setup lang="ts">
import { isSendKey, usePostForm } from './use-post-form.ts'

/*
 * 投稿欄の見た目。手順は usePostForm に置き、ここは描いて操作を呼ぶだけにする。
 * Enter だけは textarea の既定のまま改行し、Ctrl+Enter か Cmd+Enter で送る
 */

const props = defineProps<{ send: (text: string) => Promise<void> }>()

const form = usePostForm((text) => props.send(text))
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
    <textarea
      v-model="text"
      name="text"
      :readonly="form.sending.value"
      @keydown="onKeydown"
    />
    <button type="submit" :disabled="!form.canSend.value">送る</button>
    <p v-if="form.error.value" class="post-error">{{ form.error.value }}</p>
  </form>
</template>
