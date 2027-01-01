<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import { computed, shallowRef } from 'vue'
import {
  useEntries,
  useHandleStatus,
  useWorkspace,
} from '../workspace/use-workspace.ts'
import { connectionLabel, errorLabel, openFailureLabel } from './labels.ts'
import DeviceLocalPanel from './DeviceLocalPanel.vue'
import LoginDialog from './LoginDialog.vue'
import SendersPanel from './SendersPanel.vue'

/*
 * ワークスペースの外枠: 名前・サーバの URL・接続の状態・ログイン中のユーザと、ログイン・ログアウト。
 * 定義の組に依らずハンドルを得るので、空の組で useWorkspace を呼ぶ
 */

const state = useWorkspace({})
const handle = computed(() =>
  state.value.status === 'ready' || state.value.status === 'unavailable'
    ? state.value.handle
    : null
)
const status = useHandleStatus(handle)
const entries = useEntries()
/** 項目のサーバの URL (接続の設定を変えると替わるので、ハンドルでなく一覧から読む) */
const serverUrl = computed(() => {
  const entry = entries.value.find((entry) => entry.id === handle.value?.id)
  return entry?.local ? 'サーバにつながない' : entry?.serverUrl
})
const dialogOpen = shallowRef(false)
/** 「この端末だけの設定」を出しているか */
const deviceLocalOpen = shallowRef(false)
/** 「送り手」を出しているか (change sender) */
const sendersOpen = shallowRef(false)
/** 送り手のプラグインを読み込んでいるか (読み込んでいなければ「送り手」を出さない) */
const hasSenders = computed(
  () => handle.value?.getPluginNames().includes('sender') ?? false
)
const error = shallowRef<string | null>(null)

async function logout() {
  error.value = null
  try {
    await handle.value?.logout()
  } catch (e) {
    error.value = errorLabel(e)
  }
}
</script>

<template>
  <header class="workspace-header">
    <template v-if="handle">
      <h1 class="workspace-name">{{ handle.workspaceName }}</h1>
      <span class="workspace-server">{{ serverUrl }}</span>
      <span
        v-if="status.connection && status.connection.status !== 'local'"
        class="connection"
        :data-connection="status.connection.status"
      >
        {{ connectionLabel(status.connection) }}
      </span>
      <span v-if="status.user !== null" class="user">{{ status.user }}</span>
      <span v-else class="user">ログインしていません</span>
      <UiButton
        v-if="status.user === null"
        variant="secondary"
        class="login"
        @click="dialogOpen = true"
      >
        ログイン
      </UiButton>
      <UiButton v-else variant="secondary" class="logout" @click="logout">
        ログアウト
      </UiButton>
      <UiButton
        variant="secondary"
        class="open-device-local"
        @click="deviceLocalOpen = !deviceLocalOpen"
      >
        この端末だけの設定
      </UiButton>
      <UiButton
        v-if="hasSenders"
        variant="secondary"
        class="open-senders"
        @click="sendersOpen = !sendersOpen"
      >
        送り手
      </UiButton>
      <p v-if="error" class="header-error">{{ error }}</p>
      <DeviceLocalPanel
        v-if="deviceLocalOpen"
        :handle="handle"
        @close="deviceLocalOpen = false"
      />
      <SendersPanel
        v-if="sendersOpen && hasSenders"
        :handle="handle"
        @close="sendersOpen = false"
      />
      <LoginDialog
        v-if="dialogOpen"
        :handle="handle"
        @close="dialogOpen = false"
      />
    </template>
    <p v-else-if="state.status === 'failed'" class="workspace-failed">
      {{ openFailureLabel(state.reason) }}
    </p>
  </header>
</template>
