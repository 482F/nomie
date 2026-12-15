<script setup lang="ts">
import { computed } from 'vue'
import TimelineView from './TimelineView.vue'
import { messageUi } from './ui.ts'

/* 画面 timeline。q が `@type:messages` なら timeline を描き、それ以外の検索はまだ使えない */

const params = messageUi.useParams('timeline')
const isTimeline = computed(() => params.value.q.trim() === '@type:messages')
</script>

<template>
  <TimelineView v-if="isTimeline" />
  <section v-else class="unsupported-query">
    <p>この検索はまだ使えません</p>
    <p class="query">{{ params.value.q }}</p>
  </section>
</template>
