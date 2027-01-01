<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { errorLabel } from '../../shell/labels.ts'
import { chatUi } from './ui.ts'

/*
 * 画面 channels: ログイン中のユーザに見えるチャンネルの一覧 (名前の順。見える規則は channel の core) と、作る画面へのリンク (change channels の Decision 8)
 */

const user = chatUi.useCurrentUser()
const link = chatUi.useLink()
const state = chatUi.useWatch(
  () => user.value,
  ({ channel }, viewer) => channel.core.getChannels(viewer)
)
const newLocation = computed(() =>
  link.screen(chatUi.target('channelSettings', { id: '', q: '' }))
)
function channelLocation(id: string) {
  return link.screen(chatUi.target('channel', { id, at: '' }))
}
</script>

<template>
  <section class="channels-screen">
    <h2>チャンネル</h2>
    <RouterLink v-if="user" class="new-channel" :to="newLocation">
      新しいチャンネル
    </RouterLink>
    <p v-if="state.status === 'loading'" class="channels-loading">
      読み込んでいます
    </p>
    <p v-else-if="state.status === 'error'" class="channels-error">
      {{ errorLabel(state.error) }}
    </p>
    <template v-else>
      <p v-if="state.value.length === 0" class="no-channels">
        チャンネルはまだありません
      </p>
      <ul v-else class="channel-list">
        <li
          v-for="channel in state.value"
          :key="channel.id"
          class="channel-item"
          :data-channel-id="channel.id"
        >
          <RouterLink :to="channelLocation(channel.id)">{{
            channel.name
          }}</RouterLink>
          <span v-if="channel.private" class="channel-private">自分だけ</span>
        </li>
      </ul>
    </template>
  </section>
</template>
