<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { AlreadyOpenError } from '@nomie/client-core/errors.ts'
import type { WorkspaceEntry } from '@nomie/client-core/terminal-channel/connect.ts'
import { reactive, shallowRef } from 'vue'
import { useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { serverUrlProblem } from './url.ts'

/*
 * 開いた項目の、保存した接続の設定を変えるフォーム。保存したパスワードは画面に来ないので出さず、空の欄は「変えない」(null) として送る。
 * つながるかは確かめない (結果は項目の接続の状態に出る)
 */

const props = defineProps<{
  entry: Extract<WorkspaceEntry, { status: 'opened' }>
}>()
const emit = defineEmits<{ close: [] }>()

const terminal = useTerminal()
const values = reactive({
  serverUrl: props.entry.serverUrl,
  serverPass: '',
  workspacePass: '',
})
const busy = shallowRef(false)
const message = shallowRef<string | null>(null)

async function submit() {
  message.value = serverUrlProblem(values.serverUrl)
  if (message.value !== null) {
    return
  }
  busy.value = true
  try {
    await terminal.changeConnection(props.entry.id, {
      serverUrl: values.serverUrl,
      serverPass: values.serverPass === '' ? null : values.serverPass,
      workspacePass: values.workspacePass === '' ? null : values.workspacePass,
    })
    emit('close')
  } catch (error) {
    message.value =
      error instanceof AlreadyOpenError
        ? 'このサーバの同じ名前のワークスペースは、一覧に既にあります'
        : errorLabel(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="connection-form" @submit.prevent="submit">
    <p>
      この端末に保存した設定だけを変えます。サーバのパスワードやデータは変わりません。前に保存したパスワードは残りません
    </p>
    <UiTextField
      v-model="values.serverUrl"
      label="サーバの URL"
      name="serverUrl"
    />
    <!-- new-password: ブラウザが覚えたパスワードで埋めて、変えるつもりの無い値を上書きすることを防ぐ -->
    <UiTextField
      v-model="values.serverPass"
      label="サーバのパスワード (空なら、今のパスワードを上の URL のサーバにも使う)"
      name="serverPass"
      type="password"
      autocomplete="new-password"
    />
    <UiTextField
      v-model="values.workspacePass"
      label="ワークスペースのパスワード (空なら今のまま)"
      name="workspacePass"
      type="password"
      autocomplete="new-password"
    />
    <UiButton type="submit" :disabled="busy">保存してつなぎ直す</UiButton>
    <UiButton variant="secondary" class="cancel" @click="emit('close')">
      やめる
    </UiButton>
    <p v-if="message" class="form-message">{{ message }}</p>
  </form>
</template>
