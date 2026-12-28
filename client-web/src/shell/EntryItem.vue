<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import type { WorkspaceEntry } from '@nomie/client-core/terminal-channel/connect.ts'
import { shallowRef } from 'vue'
import { RouterLink } from 'vue-router'
import ConnectLocalForm from './ConnectLocalForm.vue'
import ConnectionForm from './ConnectionForm.vue'
import { useHandleStatus, useTerminal } from '../workspace/use-workspace.ts'
import { connectionLabel, errorLabel, openFailureLabel } from './labels.ts'
import { defaultScreen } from './ui-plugins.ts'
import { canLink, workspaceLocation } from './url.ts'

/*
 * 一覧の 1 項目: 名前・サーバの URL・状態と、接続の設定を変えるフォーム (つながない項目は、サーバに作ってつなぐフォーム)、
 * 外す操作 (失うものを書いた確認を経る)
 */

const props = defineProps<{ entry: WorkspaceEntry }>()

const terminal = useTerminal()
const status = useHandleStatus(() =>
  props.entry.status === 'opened' ? props.entry.handle : null
)
const editing = shallowRef(false)
/** つながない項目をサーバにつなぐフォームを出しているか */
const connecting = shallowRef(false)
/** つなぐ要求を送っている間か (その間は外せない) */
const connectBusy = shallowRef(false)
const confirming = shallowRef(false)
const removing = shallowRef(false)
const error = shallowRef<string | null>(null)

async function remove() {
  removing.value = true
  error.value = null
  try {
    await terminal.remove(props.entry.id)
  } catch (e) {
    error.value = errorLabel(e)
  } finally {
    removing.value = false
    confirming.value = false
  }
}
</script>

<template>
  <li class="entry" :data-entry="entry.workspaceName ?? entry.id">
    <RouterLink
      v-if="entry.status === 'opened' && canLink(entry)"
      class="entry-name"
      :to="workspaceLocation(entry, defaultScreen)"
    >
      {{ entry.workspaceName }}
    </RouterLink>
    <span v-else-if="entry.workspaceName !== null" class="entry-name">{{
      entry.workspaceName
    }}</span>
    <span v-else class="entry-name" data-unreadable>
      登録を読めないワークスペース
    </span>
    <span v-if="entry.local" class="entry-server" data-local>
      サーバにつながない
    </span>
    <span v-else class="entry-server">{{ entry.serverUrl }}</span>
    <span
      v-if="entry.status === 'failed'"
      class="entry-status"
      data-status="failed"
    >
      {{ openFailureLabel(entry.reason) }}
    </span>
    <span
      v-else-if="status.connection && status.connection.status !== 'local'"
      class="entry-status"
      :data-status="status.connection.status"
    >
      {{ connectionLabel(status.connection) }}
    </span>
    <template v-if="entry.status === 'opened' && entry.serverUrl !== null">
      <UiButton
        v-if="!editing"
        variant="secondary"
        class="edit-connection"
        @click="editing = true"
      >
        接続の設定
      </UiButton>
      <ConnectionForm
        v-else
        :entry="entry"
        :server-url="entry.serverUrl"
        @close="editing = false"
      />
    </template>
    <template
      v-if="
        entry.status === 'opened' && entry.local && entry.workspaceName !== null
      "
    >
      <UiButton
        v-if="!connecting"
        variant="secondary"
        class="connect-local"
        @click="connecting = true"
      >
        サーバに作ってつなぐ
      </UiButton>
      <ConnectLocalForm
        v-else
        :entry="entry"
        :name="entry.workspaceName"
        @busy="connectBusy = $event"
        @close="connecting = false"
      />
    </template>
    <UiButton
      v-if="!confirming"
      variant="secondary"
      class="remove"
      :disabled="connectBusy"
      @click="confirming = true"
    >
      外す
    </UiButton>
    <div v-else class="remove-confirm">
      <p v-if="entry.local">
        この端末から外します。サーバにつながないワークスペースは、この端末にしか無いので、すべて失われます
      </p>
      <p v-else>
        この端末から外します。ほかの端末が受け取っていない変更は失われます
        (中継サーバは変更を保存しません)
      </p>
      <UiButton class="remove-confirmed" :disabled="removing" @click="remove">
        外す
      </UiButton>
      <UiButton
        variant="secondary"
        class="remove-cancel"
        @click="confirming = false"
      >
        やめる
      </UiButton>
    </div>
    <p v-if="error" class="entry-error">{{ error }}</p>
  </li>
</template>
