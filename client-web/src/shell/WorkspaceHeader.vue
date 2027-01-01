<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import { computed, shallowRef } from 'vue'
import { RouterLink } from 'vue-router'
import {
  useEntries,
  useHandleStatus,
  useWorkspace,
} from '../workspace/use-workspace.ts'
import { connectionLabel, errorLabel, openFailureLabel } from './labels.ts'
import DeviceLocalPanel from './DeviceLocalPanel.vue'
import LoginDialog from './LoginDialog.vue'
import { channelsScreen, defaultScreen, uiPlugins } from './ui-plugins.ts'
import { canLink, workspaceLocation } from './url.ts'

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
/**
 * 画面への link: 既定の画面・チャンネルの一覧と、このワークスペースが使う写しの UI プラグイン (名前が `<作者>.<名前>`) の画面。
 * Tauri 版には URL の欄が無いので、写しの画面にはここから移る (change tauri-user-plugins)
 */
const screens = computed(() => {
  const entry = entries.value.find((entry) => entry.id === handle.value?.id)
  const current = handle.value
  if (!entry || !current || !canLink(entry)) {
    return []
  }
  const used = new Set(current.getPluginNames())
  const copyScreens = [...uiPlugins.values()]
    .filter(
      (ui) =>
        ui.name.includes('.') &&
        Object.values(ui.plugins).every((def) => used.has(def.name))
    )
    .flatMap((ui) =>
      Object.keys(ui.components).map((screen) => ({
        label: `${ui.name} の ${screen}`,
        to: workspaceLocation(entry, { ui: ui.name, screen }),
      }))
    )
  return [
    { label: 'タイムライン', to: workspaceLocation(entry, defaultScreen) },
    { label: 'チャンネル', to: workspaceLocation(entry, channelsScreen) },
    ...copyScreens,
  ]
})
const dialogOpen = shallowRef(false)
/** 「この端末だけの設定」を出しているか */
const deviceLocalOpen = shallowRef(false)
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
      <nav v-if="screens.length > 1" class="workspace-screens">
        <RouterLink
          v-for="screen in screens"
          :key="screen.label"
          :to="screen.to"
          class="workspace-screen"
        >
          {{ screen.label }}
        </RouterLink>
      </nav>
      <p v-if="error" class="header-error">{{ error }}</p>
      <DeviceLocalPanel
        v-if="deviceLocalOpen"
        :handle="handle"
        @close="deviceLocalOpen = false"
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

<style scoped>
.workspace-screens {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25em 1em;
}
</style>
