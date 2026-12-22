<script setup lang="ts">
import UiChip from '@my/vue/components/chip/UiChip.vue'
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { chatUi } from './ui.ts'

/*
 * timeline の 1 件の見た目。投稿者 (無ければ「名前なし」)・作成時刻・本文 (改行を保つ)・編集済みと競合の印と、
 * 付いているタグ (`#表示名`。表示名に空白が入りうるので、タグごとに要素を分けて細い枠で区切る。色は使わない仮の見た目)。
 * 作成時刻はその件へのリンク (`r/messages/<id>`。既定の見方の画面で開く)。`highlighted` の件 (`at` で開いた件) には印を付ける
 */

const props = defineProps<{
  message: MessageView
  tags: readonly Tag[]
  highlighted?: boolean
}>()
const link = chatUi.useLink()

const createdAt = computed(() =>
  new Date(props.message.createdAt).toLocaleString()
)
</script>

<template>
  <article
    class="timeline-item"
    :data-message-id="props.message.id"
    :data-highlighted="props.highlighted ? '' : undefined"
  >
    <header>
      <span class="author">{{ props.message.author ?? '名前なし' }}</span>
      <RouterLink
        class="record-link"
        :to="link.record(messages, props.message.id)"
      >
        <time :datetime="new Date(props.message.createdAt).toISOString()">
          {{ createdAt }}
        </time>
      </RouterLink>
      <span v-if="props.message.edited" class="edited">編集済み</span>
      <span v-if="props.message.conflicted" class="conflicted">競合</span>
    </header>
    <p class="text">{{ props.message.text }}</p>
    <ul v-if="props.tags.length > 0" class="tags">
      <li
        v-for="tag in props.tags"
        :key="tag.id"
        class="tag"
        :data-tag-name="tag.name"
      >
        <UiChip>#{{ tag.displayName }}</UiChip>
      </li>
    </ul>
  </article>
</template>

<style scoped>
.timeline-item[data-highlighted] {
  outline: 2px solid Highlight;
}
.text {
  white-space: pre-wrap;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25em;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
