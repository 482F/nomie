<script setup lang="ts">
import { computed } from 'vue'
import { errorLabel } from '../../shell/labels.ts'
import ChannelForm from './ChannelForm.vue'
import { chatUi } from './ui.ts'
import { useChannel } from './use-channel.ts'

/*
 * 画面 channelSettings: `id` が空ならチャンネルを作るフォーム、あれば変えるフォーム (change channels の Decision 8)。
 * 作る・変えるはログインしている間だけ。変えるのは見えるチャンネルの作った人だけ (`can.delete` で読む)
 */

const params = chatUi.useParams('channelSettings')
const user = chatUi.useCurrentUser()
const { state, channel, canEdit } = useChannel(() => params.value.id)
const creating = computed(() => params.value.id === '')
</script>

<template>
  <section class="channel-settings-screen">
    <p v-if="!user" class="login-to-edit">
      ログインしてチャンネルを作る・変える
    </p>
    <ChannelForm
      v-else-if="creating"
      :key="`create:${params.value.q}`"
      :init="{ mode: 'create', query: params.value.q }"
    />
    <p v-else-if="state.status === 'error'" class="channel-error">
      {{ errorLabel(state.error) }}
    </p>
    <p
      v-else-if="channel === undefined || canEdit === undefined"
      class="channel-loading"
    >
      読み込んでいます
    </p>
    <p v-else-if="channel === null" class="no-channel">
      このチャンネルはありません
    </p>
    <p v-else-if="canEdit === false" class="cannot-edit">
      このチャンネルは、作った人だけが変えられます
    </p>
    <ChannelForm
      v-else
      :key="`edit:${channel.id}`"
      :init="{ mode: 'edit', channel }"
    />
  </section>
</template>
