<script setup lang="ts">
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed } from 'vue'

/*
 * timeline の 1 件の見た目。投稿者 (無ければ「名前なし」)・作成時刻・本文 (改行を保つ)・編集済みと競合の印と、
 * 付いているタグ (`#表示名`。表示名に空白が入りうるので、タグごとに要素を分けて細い枠で区切る。色は使わない仮の見た目)
 */

const props = defineProps<{ message: MessageView; tags: readonly Tag[] }>()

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
    <ul v-if="props.tags.length > 0" class="tags">
      <li
        v-for="tag in props.tags"
        :key="tag.id"
        class="tag"
        :data-tag-name="tag.name"
      >
        #{{ tag.displayName }}
      </li>
    </ul>
  </article>
</template>

<style scoped>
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
.tag {
  border: 1px solid currentColor;
  border-radius: 0.25em;
  padding: 0 0.25em;
  overflow-wrap: anywhere;
}
</style>
