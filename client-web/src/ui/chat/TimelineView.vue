<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import type { SearchTree } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import type { ScreenTarget } from '../../shell/url.ts'
import { errorLabel } from '../../shell/labels.ts'
import TimelineItem from './TimelineItem.vue'
import { chatUi } from './ui.ts'
import { newCountCap, useTimeline } from './use-timeline.ts'
import { useTimelineScroll } from './use-timeline-scroll.ts'

/*
 * 検索の結果の一覧の見た目。振る舞いは useTimeline・useTimelineScroll に置き、ここは描いて操作を呼ぶだけにする。
 * 読んでいる位置を書く先 (`locate`) は画面が渡す。投稿欄は画面が一覧の外に置き、送った後に `showLatest` (expose) を呼ぶ
 * (投稿欄を一覧の中に置くと、一覧を作り直すたびに打ちかけの本文が消える。change channels の Decision 8)。
 *
 * 配置の前提 (useTimelineScroll が頼る。見た目を作り直すときも守る):
 * - スクロールするのは `.timeline-list` の 1 つの要素
 * - 件はその中で上から古い順の通常の並び (`flex-direction: column-reverse` にしない)。各件は `data-record-key` を持つ
 * - その要素は `overflow-anchor: none`
 * - その要素の中には件だけを置く。読み足し中の表示のような、出たり消えたりするものを中に置くと、その高さの分だけ件が飛ぶ
 *   (読み足し中の表示は、一覧の外に重ねて出す)
 */

const props = defineProps<{
  /** 一覧の検索の木 */
  tree: SearchTree
  /** message の一覧か (結果が無くても「一致するものはありません」と言わない) */
  isMessageList: boolean
  /** まだ使えない条件があるか (あれば、結果が無くても「一致するものはありません」とは言えない) */
  hasUnusable: boolean
  at: string
  /** 読んでいる位置 `at` を持つ、今の画面の行き先 */
  locate: (at: string) => ScreenTarget
}>()
const router = useRouter()
const link = chatUi.useLink()
/** 読んでいる位置を URL の `at` に書く (履歴を増やさない) */
function writeAt(at: string) {
  void router.replace(link.screen(props.locate(at)))
}
const timeline = useTimeline(props.tree, () => props.at, writeAt)
const list = useTemplateRef<HTMLElement>('list')
const { onScroll } = useTimelineScroll(list, timeline)
defineExpose({ showLatest: () => timeline.showLatest() })

const latest = computed(() => timeline.latest.value)
/** 解決できなかった条件 (読み込んでいないプラグインの条件など) の名前 */
const unresolved = computed(() => [
  ...new Set(latest.value?.unresolved.map((leaf) => leaf.name)),
])
/** 何にも一致しなかった */
const isEmpty = computed(
  () =>
    !props.isMessageList &&
    !props.hasUnusable &&
    latest.value?.unresolved.length === 0 &&
    latest.value.items.length === 0 &&
    !latest.value.hasOlder &&
    latest.value.newCount === 0
)
const newLabel = computed(() => {
  const count = latest.value?.newCount ?? 0
  return newCountCap <= count
    ? `新着 ${newCountCap} 件以上`
    : `新着 ${count} 件`
})
</script>

<template>
  <section class="timeline">
    <p v-if="timeline.page.value.status === 'error'" class="timeline-error">
      {{ errorLabel(timeline.page.value.error) }}
    </p>
    <p v-else-if="!latest" class="timeline-loading">読み込んでいます</p>
    <p v-if="timeline.missing.value" class="anchor-missing">
      この件は timeline にありません
    </p>
    <p v-if="unresolved.length > 0" class="query-unresolved">
      読み込んでいないプラグインの条件があります ({{ unresolved.join('、') }})
    </p>
    <p v-if="isEmpty" class="no-results">一致するものはありません</p>
    <div class="timeline-body">
      <div ref="list" class="timeline-list" @scroll="onScroll">
        <TimelineItem
          v-for="entry in latest?.items ?? []"
          :key="entry.key"
          :entry="entry"
          :tags="latest?.tags[entry.record.id] ?? []"
          :highlighted="entry.key === timeline.highlighted.value"
        />
      </div>
      <p v-if="timeline.loadingOlder.value" class="loading-older">
        古い件を読んでいます
      </p>
      <p v-if="timeline.loadingNewer.value" class="loading-newer">
        新しい件を読んでいます
      </p>
    </div>
    <UiButton
      v-if="!timeline.following.value && (latest?.newCount ?? 0) > 0"
      variant="secondary"
      class="new-messages"
      @click="timeline.showLatest"
    >
      {{ newLabel }}
    </UiButton>
  </section>
</template>

<style scoped>
.timeline-body {
  position: relative;
}
.loading-older,
.loading-newer {
  position: absolute;
  left: 0;
  margin: 0;
  background: Canvas;
}
.loading-older {
  top: 0;
}
.loading-newer {
  bottom: 0;
}
.timeline-list {
  height: 60vh;
  overflow-y: auto;
  overflow-anchor: none;
}
</style>
