<script setup lang="ts">
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { computed, useTemplateRef } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import PostForm from './PostForm.vue'
import { querySearch } from './query-search.ts'
import SearchBox from './SearchBox.vue'
import SearchedTimeline from './SearchedTimeline.vue'
import { chatUi, messagesQuery } from './ui.ts'

/*
 * 画面 timeline。検索欄と、`q` の検索の結果の一覧。`at` はその件の位置で開く。
 * 投稿欄は message の一覧でだけ出す (絞り込んでいる間に投稿すると、付けたタグしだいで一覧に出ず、消えたように見える。
 * 一致を確かめて知らせるのはチャンネルの画面)。ログインしている間は、今の `q` でチャンネルを作る画面へのリンクを出す
 */

const params = chatUi.useParams('timeline')
const router = useRouter()
const link = chatUi.useLink()
const plugins = chatUi.usePlugins()
const user = chatUi.useCurrentUser()

function run(q: string) {
  void router.push(link.screen(chatUi.target('timeline', { q, at: '' })))
}
function locate(at: string) {
  return chatUi.target('timeline', { q: params.value.q, at })
}
const messageListLocation = computed(() =>
  link.screen(chatUi.target('timeline', { q: messagesQuery, at: '' }))
)
const newChannelLocation = computed(() =>
  link.screen(chatUi.target('channelSettings', { id: '', q: params.value.q }))
)
const noTags: readonly TagInput[] = []
const search = computed(() => querySearch(params.value.q))
const timeline =
  useTemplateRef<InstanceType<typeof SearchedTimeline>>('timeline')

async function send(text: string, tags: TagInput[]) {
  await plugins.value.message.operator.post(text, tags, null)
  timeline.value?.showLatest()
}

/** 手元にある同じ名前のタグ (投稿欄のチップを、投稿した後に timeline に出る表示名で出すため) */
function findTag(name: string) {
  return plugins.value.tag.core.getTagByName(name)
}
</script>

<template>
  <section class="timeline-screen">
    <SearchBox :query="params.value.q" @search="run" />
    <RouterLink v-if="user" class="to-new-channel" :to="newChannelLocation">
      この検索でチャンネルを作る
    </RouterLink>
    <SearchedTimeline
      ref="timeline"
      :query="params.value.q"
      :search="search"
      :at="params.value.at"
      :locate="locate"
    />
    <template v-if="!('error' in search)">
      <RouterLink
        v-if="!search.isMessageList"
        class="to-message-list"
        :to="messageListLocation"
      >
        message の一覧で投稿する
      </RouterLink>
      <PostForm
        v-else-if="user"
        :send="send"
        :find-tag="findTag"
        :initial-tags="noTags"
      />
      <p v-else class="login-to-post">ログインして投稿</p>
    </template>
  </section>
</template>
