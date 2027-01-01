<script setup lang="ts">
import { useTemplateRef } from 'vue'
import type { ScreenTarget } from '../../shell/url.ts'
import { slowQueryLabel, unusableLabel } from './query-label.ts'
import type { QuerySearch } from './query-search.ts'
import TimelineView from './TimelineView.vue'

/*
 * 検索の文字列の一覧 (timeline の画面とチャンネルの画面が使う)。文字列は画面が `querySearch` で解いて渡す。
 * 文字列が読めなければ理由を出して一覧を描かず、まだ使えない条件と、短い語が多くて時間がかかりうることは、知らせた上で描く。
 * 一覧は文字列ごとに作り直す (前の検索の範囲と位置を持ち越さない)。`showLatest` (expose) は一覧を下端に移して追従させる
 */

const props = defineProps<{
  /** 検索の文字列 (一覧を作り直す鍵) */
  query: string
  search: QuerySearch
  at: string
  /** 読んでいる位置 `at` を持つ、今の画面の行き先 */
  locate: (at: string) => ScreenTarget
}>()
const view = useTemplateRef<InstanceType<typeof TimelineView>>('view')
defineExpose({ showLatest: () => view.value?.showLatest() })
</script>

<template>
  <p v-if="'error' in props.search" class="query-error">
    {{ props.search.error }}
  </p>
  <template v-else>
    <p v-if="props.search.unusable.length > 0" class="query-unusable">
      {{ unusableLabel(props.search.unusable) }}
    </p>
    <p v-if="props.search.slow" class="query-slow">{{ slowQueryLabel }}</p>
    <TimelineView
      ref="view"
      :key="props.query"
      :tree="props.search.tree"
      :is-message-list="props.search.isMessageList"
      :has-unusable="props.search.unusable.length > 0"
      :at="props.at"
      :locate="props.locate"
    />
  </template>
</template>
