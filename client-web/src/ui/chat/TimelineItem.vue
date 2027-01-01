<script setup lang="ts">
import UiHighlightedText from '@my/vue/components/highlighted-text/UiHighlightedText.vue'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { findHighlightRanges } from '@nomie/client-core/text-highlight.ts'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import TagChip from './TagChip.vue'
import { chatUi } from './ui.ts'
import type { TimelineEntry } from './use-timeline.ts'

/*
 * timeline の 1 件の見た目。message なら投稿者 (無ければ「名前なし」)・作成時刻・本文 (改行を保つ)・編集済みと競合の印と、
 * 付いているタグ (`#表示名`。表示名に空白が入りうるので、タグごとに要素を分けて細い枠で区切る。色は使わない仮の見た目。押すとそのタグの検索を開く)。
 * message 以外の件は、作成時刻と type だけを出す (type ごとの描き方は thumbnail で足す。それまでの仮の見た目)。
 * 本文は、検索の語 (`highlight`) の一致した箇所を強調する。
 * message の作成時刻はその件へのリンク (`r/messages/<id>`。既定の見方の画面で開く)。`highlighted` の件 (`at` で開いた件) には印を付ける
 */

const props = defineProps<{
  entry: TimelineEntry
  tags: readonly Tag[]
  highlighted?: boolean
  /** 本文で強調する語 */
  highlight?: readonly string[]
}>()
const link = chatUi.useLink()

const message = computed(() => props.entry.message)
const ranges = computed(() =>
  message.value
    ? findHighlightRanges(message.value.text, props.highlight ?? [])
    : []
)
const createdAt = computed(() => new Date(props.entry.record.createdAt))
</script>

<template>
  <article
    class="timeline-item"
    :data-record-key="props.entry.key"
    :data-highlighted="props.highlighted ? '' : undefined"
  >
    <template v-if="message">
      <header>
        <span class="author">{{ message.author ?? '名前なし' }}</span>
        <RouterLink class="record-link" :to="link.record(messages, message.id)">
          <time :datetime="createdAt.toISOString()">
            {{ createdAt.toLocaleString() }}
          </time>
        </RouterLink>
        <span v-if="message.edited" class="edited">編集済み</span>
        <span v-if="message.conflicted" class="conflicted">競合</span>
      </header>
      <p class="text">
        <UiHighlightedText :text="message.text" :ranges="ranges" />
      </p>
    </template>
    <template v-else>
      <header>
        <time :datetime="createdAt.toISOString()">
          {{ createdAt.toLocaleString() }}
        </time>
      </header>
      <p class="unknown-record">
        表示できない record ({{ props.entry.record.type }})
      </p>
    </template>
    <ul v-if="props.tags.length > 0" class="tags">
      <li
        v-for="tag in props.tags"
        :key="tag.id"
        class="tag"
        :data-tag-name="tag.name"
      >
        <TagChip :tag="tag" />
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
