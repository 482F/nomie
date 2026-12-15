<script setup lang="ts">
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { computed } from 'vue'

/* timeline の 1 件の見た目。投稿者 (無ければ「名前なし」)・作成時刻・本文 (改行を保つ)・編集済みと競合の印 */

const props = defineProps<{ message: MessageView }>()

const createdAt = computed(() =>
  new Date(props.message.createdAt).toLocaleString()
)
</script>

<template>
  <article class="timeline-item" :data-message-id="props.message.id">
    <header>
      <span class="author">{{ props.message.author ?? '名前なし' }}</span>
      <time :datetime="new Date(props.message.createdAt).toISOString()">
        {{ createdAt }}
      </time>
      <span v-if="props.message.edited" class="edited">編集済み</span>
      <span v-if="props.message.conflicted" class="conflicted">競合</span>
    </header>
    <p class="text">{{ props.message.text }}</p>
  </article>
</template>

<style scoped>
.text {
  white-space: pre-wrap;
}
</style>
