<script setup lang="ts">
import UiChip from '@my/vue/components/chip/UiChip.vue'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { chatUi, tagQuery } from './ui.ts'

/* 件に付いたタグ 1 つ (`#表示名`)。押すと、そのタグだけの検索を開く。文字列で指せない名前のタグはリンクにしない */

const props = defineProps<{ tag: Tag }>()
const link = chatUi.useLink()
const to = computed(() => {
  const q = tagQuery(props.tag.name)
  return q === null
    ? null
    : link.screen(chatUi.target('timeline', { q, at: '' }))
})
</script>

<template>
  <RouterLink v-if="to" class="tag-link" :to="to">
    <UiChip>#{{ props.tag.displayName }}</UiChip>
  </RouterLink>
  <UiChip v-else>#{{ props.tag.displayName }}</UiChip>
</template>
