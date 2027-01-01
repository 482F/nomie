<script setup lang="ts">
import {
  countShortQueryWords,
  isSameQuery,
  parseQuery,
  shortQueryWordWarningThreshold,
  toSearchTree,
} from '@nomie/client-core/query-language.ts'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  queryErrorLabel,
  slowQueryLabel,
  unusableLabel,
} from './query-label.ts'
import SearchBox from './SearchBox.vue'
import TimelineView from './TimelineView.vue'
import { chatUi, messagesQuery } from './ui.ts'

/*
 * 画面 timeline。検索欄と、`q` の検索の結果の一覧。`at` はその件の位置で開く。
 * `q` が読めなければ理由を出して一覧を描かず、まだ使えない条件と、短い語が多くて時間がかかりうることは、知らせた上で描く。
 * 一覧は `q` ごとに作り直す (前の検索の範囲と位置を持ち越さない)
 */

const params = chatUi.useParams('timeline')
const router = useRouter()
const link = chatUi.useLink()
const plugins = chatUi.usePlugins()

const messageList = parseQuery(messagesQuery)

const search = computed(() => {
  const text = params.value.q
  const parsed = parseQuery(text)
  return parsed.succeeded
    ? {
        ...toSearchTree(parsed.query),
        slow:
          shortQueryWordWarningThreshold <= countShortQueryWords(parsed.query),
        isMessageList:
          messageList.succeeded && isSameQuery(parsed.query, messageList.query),
      }
    : { error: queryErrorLabel(text, parsed.error) }
})

/** 検索欄の `#` の語の候補 */
function suggestTags(input: string, excluded: string[], limit: number) {
  return plugins.value.tag.core.suggestTags(input, excluded, limit)
}

function run(q: string) {
  void router.push(link.screen(chatUi.target('timeline', { q, at: '' })))
}
</script>

<template>
  <section class="timeline-screen">
    <SearchBox
      :query="params.value.q"
      :suggest-tags="suggestTags"
      @search="run"
    />
    <p v-if="'error' in search" class="query-error">{{ search.error }}</p>
    <template v-else>
      <p v-if="search.unusable.length > 0" class="query-unusable">
        {{ unusableLabel(search.unusable) }}
      </p>
      <p v-if="search.slow" class="query-slow">{{ slowQueryLabel }}</p>
      <TimelineView
        :key="params.value.q"
        :query="params.value.q"
        :tree="search.tree"
        :is-message-list="search.isMessageList"
        :has-unusable="search.unusable.length > 0"
        :at="params.value.at"
      />
    </template>
  </section>
</template>
