<script setup lang="ts">
import { isUsableChannelTag } from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { computed, useTemplateRef } from 'vue'
import { RouterLink } from 'vue-router'
import { errorLabel } from '../../shell/labels.ts'
import PostForm from './PostForm.vue'
import { querySearch } from './query-search.ts'
import SearchedTimeline from './SearchedTimeline.vue'
import { chatUi } from './ui.ts'
import { useChannel } from './use-channel.ts'
import { useChannelPost } from './use-channel-post.ts'

/*
 * 画面 channel: チャンネルの query の一覧と、投稿欄 (change channels の Decision 7・8・9)。
 * 投稿欄は query によらず (読めなくても) 出し (ログインしている間)、一覧の外に置く (設定が変わって一覧を作り直しても、打ちかけの本文を消さない)。
 * タグの並びの初期値はチャンネルのタグ (規則に合うもの)。
 * 投稿した件が一覧に出なければ、投稿欄で知らせる。見えないチャンネル (無い・削除済み・ほかの人のプライベート) は「このチャンネルはありません」
 */

const params = chatUi.useParams('channel')
const link = chatUi.useLink()
const plugins = chatUi.usePlugins()
const user = chatUi.useCurrentUser()
const { state, channel, canEdit } = useChannel(() => params.value.id)
const post = useChannelPost()

function locate(at: string) {
  return chatUi.target('channel', { id: params.value.id, at })
}
const listLocation = computed(() => link.screen(chatUi.target('channels', {})))
const settingsLocation = computed(() =>
  link.screen(chatUi.target('channelSettings', { id: params.value.id, q: '' }))
)
const initialTags = computed((): readonly TagInput[] =>
  (channel.value?.tags ?? []).filter(isUsableChannelTag)
)
const mismatchLocation = computed(() =>
  post.mismatch.value === null
    ? null
    : link.record(messages, post.mismatch.value)
)

/** チャンネルの query を解いたもの (見えるチャンネルがあるときだけ) */
const search = computed(() =>
  channel.value ? querySearch(channel.value.query) : null
)
const timeline =
  useTemplateRef<InstanceType<typeof SearchedTimeline>>('timeline')
async function send(text: string, tags: TagInput[]) {
  const current = search.value
  await post.send(
    text,
    tags,
    current === null || 'error' in current ? null : current.tree
  )
  timeline.value?.showLatest()
}
function findTag(name: string) {
  return plugins.value.tag.core.getTagByName(name)
}
</script>

<template>
  <section class="channel-screen">
    <RouterLink class="to-channels" :to="listLocation"
      >チャンネルの一覧</RouterLink
    >
    <p v-if="state.status === 'error'" class="channel-error">
      {{ errorLabel(state.error) }}
    </p>
    <p v-else-if="channel === undefined" class="channel-loading">
      読み込んでいます
    </p>
    <p v-else-if="channel === null" class="no-channel">
      このチャンネルはありません
    </p>
    <template v-else-if="search">
      <header class="channel-header">
        <h2 class="channel-name">{{ channel.name }}</h2>
        <span v-if="channel.private" class="channel-private">自分だけ</span>
        <RouterLink
          v-if="canEdit"
          class="to-channel-settings"
          :to="settingsLocation"
        >
          設定
        </RouterLink>
      </header>
      <SearchedTimeline
        ref="timeline"
        :query="channel.query"
        :search="search"
        :at="params.value.at"
        :locate="locate"
      />
      <PostForm
        v-if="user"
        :key="channel.id"
        :send="send"
        :find-tag="findTag"
        :initial-tags="initialTags"
      >
        <p v-if="mismatchLocation" class="post-mismatch">
          投稿した件はこのチャンネルの検索に一致しないので、ここには出ません
          (<RouterLink :to="mismatchLocation">投稿した件を開く</RouterLink>)
        </p>
      </PostForm>
      <p v-else class="login-to-post">ログインして投稿</p>
    </template>
  </section>
</template>
