<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { errorLabel } from '../../shell/labels.ts'
import PostForm from './PostForm.vue'
import TimelineItem from './TimelineItem.vue'
import { messageUi } from './ui.ts'
import { newCountCap, useTimeline } from './use-timeline.ts'
import { useTimelineScroll } from './use-timeline-scroll.ts'

/*
 * timeline の一覧と投稿欄の見た目。振る舞いは useTimeline・useTimelineScroll・usePostForm に置き、ここは描いて操作を呼ぶだけにする。
 *
 * 配置の前提 (useTimelineScroll が頼る。見た目を作り直すときも守る):
 * - スクロールするのは `.timeline-list` の 1 つの要素
 * - 件はその中で上から古い順の通常の並び (`flex-direction: column-reverse` にしない)。各件は `data-message-id` を持つ
 * - その要素は `overflow-anchor: none`
 */

const timeline = useTimeline()
const list = useTemplateRef<HTMLElement>('list')
const { onScroll } = useTimelineScroll(list, timeline)
const plugins = messageUi.usePlugins()
const user = messageUi.useCurrentUser()

const latest = computed(() => timeline.latest.value)
const newLabel = computed(() => {
  const count = latest.value?.newCount ?? 0
  return newCountCap <= count
    ? `新着 ${newCountCap} 件以上`
    : `新着 ${count} 件`
})

async function send(text: string) {
  await plugins.value.message.operator.post(text, [])
  timeline.showLatest()
}
</script>

<template>
  <section class="timeline">
    <p v-if="timeline.page.value.status === 'error'" class="timeline-error">
      {{ errorLabel(timeline.page.value.error) }}
    </p>
    <p v-else-if="!latest" class="timeline-loading">読み込んでいます</p>
    <div ref="list" class="timeline-list" @scroll="onScroll">
      <p v-if="timeline.loadingOlder.value" class="loading-older">
        古い件を読んでいます
      </p>
      <TimelineItem
        v-for="message in latest?.items ?? []"
        :key="message.id"
        :message="message"
      />
    </div>
    <button
      v-if="!timeline.following.value && (latest?.newCount ?? 0) > 0"
      type="button"
      class="new-messages"
      @click="timeline.showLatest"
    >
      {{ newLabel }}
    </button>
    <PostForm v-if="user" :send="send" />
    <p v-else class="login-to-post">ログインして投稿</p>
  </section>
</template>

<style scoped>
.timeline-list {
  height: 60vh;
  overflow-y: auto;
  overflow-anchor: none;
}
</style>
