<script setup lang="ts">
import { computed } from 'vue'
import TimelineView from './TimelineView.vue'
import { chatUi, messagesQuery } from './ui.ts'

/* 画面 timeline。q が message の一覧 (`@type:messages`) なら timeline を描き、それ以外の検索はまだ使えない。`at` はその件の位置で開く */

const params = chatUi.useParams('timeline')
const isTimeline = computed(() => params.value.q.trim() === messagesQuery)
</script>

<template>
  <TimelineView v-if="isTimeline" :at="params.value.at" />
  <section v-else class="unsupported-query">
    <p>この検索はまだ使えません</p>
    <p class="query">{{ params.value.q }}</p>
  </section>
</template>
