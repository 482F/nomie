<script setup lang="ts">
import UiChip from '@my/vue/components/chip/UiChip.vue'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { chatUi, tagQuery } from './ui.ts'

/*
 * 件に付いたタグ 1 つ (`#表示名`)。押すと、そのタグだけの検索を開く。文字列で指せない名前のタグはリンクにしない。
 * removable なら外すボタン (×) を添え、押すと remove を出す
 */

const props = withDefaults(
  defineProps<{ tag: Tag; removable?: boolean; disabled?: boolean }>(),
  { removable: false, disabled: false }
)
const emit = defineEmits<{ remove: [] }>()
const label = computed(() => `#${props.tag.displayName}`)
const removeLabel = computed(() =>
  props.removable ? `#${props.tag.displayName} を外す` : undefined
)
const link = chatUi.useLink()
const to = computed(() => {
  const q = tagQuery(props.tag.name)
  return q === null
    ? null
    : link.screen(chatUi.target('timeline', { q, at: '' }))
})
</script>

<template>
  <UiChip
    :remove-label="removeLabel"
    :disabled="props.disabled"
    @remove="emit('remove')"
  >
    <RouterLink v-if="to" class="tag-link" :to="to">{{ label }}</RouterLink>
    <template v-else>{{ label }}</template>
  </UiChip>
</template>
