<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import {
  AlreadyOpenError,
  ResultUnknownError,
  SecretStoreUnavailableError,
  WorkspaceExistsError,
} from '@nomie/client-core/errors.ts'
import type { ConnectionSettings } from '@nomie/client-core/terminal-channel/type.ts'
import { workspaceKey } from '@nomie/client-core/workspace-key.ts'
import { computed, reactive, shallowRef } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useEntries, useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { appPluginDefs } from './plugins.ts'
import { defaultScreen } from './ui-plugins.ts'
import { canLink, serverUrlProblem, workspaceLocation } from './url.ts'

/*
 * ワークスペースを開くフォームと、サーバに作ってから開くフォーム。
 * `navigate` なら、開けたらその項目の既定の画面に移る (開いていない画面のフォームは移らない)
 */

const props = withDefaults(
  defineProps<{
    mode: 'open' | 'create'
    navigate: boolean
    initialServerUrl?: string
    initialName?: string
  }>(),
  { initialServerUrl: '', initialName: '' }
)

const terminal = useTerminal()
const entries = useEntries()
const router = useRouter()

const values = reactive({
  serverUrl: props.initialServerUrl,
  serverPass: '',
  name: props.initialName,
  workspacePass: '',
})
const busy = shallowRef(false)
/** フォームの下に出す 1 行 (と、AlreadyOpenError のときの既にある項目のキー) */
const message = shallowRef<{ text: string; existingKey?: string } | null>(null)

/** AlreadyOpenError のときの、入れた設定と同じキーの項目 (本体の判定と同じく workspaceKey で比べる) */
const existing = computed(() => {
  const key = message.value?.existingKey
  if (key === undefined) {
    return undefined
  }
  return entries.value
    .filter(canLink)
    .find(
      (entry) =>
        !entry.local &&
        workspaceKey(entry.serverUrl, entry.workspaceName) === key
    )
})

const label = computed(() => (props.mode === 'open' ? '開く' : '作って開く'))

/** 送らずに出す理由。無ければ null */
function invalidReason(): string | null {
  // 保管庫を読めなければ、サーバに作ることも登録もしない (作ってもサーバにだけ残る)
  if (terminal.secretStore().status === 'unavailable') {
    return errorLabel(new SecretStoreUnavailableError())
  }
  if (values.name === '') {
    return 'ワークスペースの名前を入れてください'
  }
  return serverUrlProblem(values.serverUrl)
}

function describe(error: unknown, settings: ConnectionSettings) {
  if (error instanceof AlreadyOpenError) {
    return {
      text: 'このワークスペースは一覧に既にあります',
      existingKey: workspaceKey(settings.server.url, settings.workspace.name),
    }
  }
  if (error instanceof WorkspaceExistsError) {
    return { text: 'サーバに同じ名前のワークスペースがあります' }
  }
  if (error instanceof ResultUnknownError) {
    return {
      text: '作れたかどうか分かりません。もう一度作ると、作れていれば「既にある」と出ます',
    }
  }
  return { text: errorLabel(error) }
}

async function submit() {
  const reason = invalidReason()
  if (reason !== null) {
    message.value = { text: reason }
    return
  }
  const settings: ConnectionSettings = {
    server: { url: values.serverUrl, pass: values.serverPass },
    workspace: { name: values.name, pass: values.workspacePass },
  }
  busy.value = true
  message.value = null
  try {
    if (props.mode === 'create') {
      try {
        await terminal.createWorkspaceOnServer(settings)
      } catch (error) {
        message.value = describe(error, settings)
        return
      }
    }
    let openedId: string
    try {
      openedId = (await terminal.open(settings, appPluginDefs)).handle.id
    } catch (error) {
      const described = describe(error, settings)
      message.value =
        props.mode === 'create'
          ? {
              ...described,
              text: `サーバに作りましたが、開けませんでした: ${described.text}`,
            }
          : described
      return
    }
    // パスワードは開いた後に残さない (保存は本体が端末 DB に持つ)
    values.serverPass = ''
    values.workspacePass = ''
    const opened = terminal.list().find((entry) => entry.id === openedId)
    if (props.navigate && opened !== undefined && canLink(opened)) {
      await router.push(workspaceLocation(opened, defaultScreen))
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="workspace-form" :data-form="mode" @submit.prevent="submit">
    <UiTextField
      v-model="values.serverUrl"
      label="サーバの URL"
      name="serverUrl"
    />
    <UiTextField
      v-model="values.serverPass"
      label="サーバのパスワード"
      name="serverPass"
      type="password"
    />
    <UiTextField
      v-model="values.name"
      label="ワークスペースの名前"
      name="name"
    />
    <UiTextField
      v-model="values.workspacePass"
      label="ワークスペースのパスワード"
      name="workspacePass"
      type="password"
    />
    <UiButton type="submit" :disabled="busy">{{ label }}</UiButton>
    <p v-if="message" class="form-message">
      {{ message.text }}
      <RouterLink
        v-if="existing"
        class="existing-link"
        :to="workspaceLocation(existing, defaultScreen)"
      >
        {{ existing.workspaceName }} を見る
      </RouterLink>
    </p>
  </form>
</template>
