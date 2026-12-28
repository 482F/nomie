<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { AlreadyOpenError } from '@nomie/client-core/errors.ts'
import type { WorkspaceEntry } from '@nomie/client-core/terminal-channel/connect.ts'
import { computed, reactive, shallowRef } from 'vue'
import { useHandleStatus, useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { serverUrlProblem } from './url.ts'

/*
 * 開いた項目の、保存した接続の設定を変えるフォーム。保存したパスワードは画面に来ないので出さず、空の欄は「変えない」(null) として送る。
 * 保存したパスワードを読めない項目 (接続の状態が段階 `password` の失敗) では、2 つのパスワードを必須にする。
 * パスワードの保管庫を読めない端末では、保存せずにこの起動の間だけつなぐ。つながるかは確かめない (結果は項目の接続の状態に出る)
 */

const props = defineProps<{
  entry: Extract<WorkspaceEntry, { status: 'opened' }>
  /** 項目の今のサーバの URL (つながない項目には、このフォームを出さない) */
  serverUrl: string
}>()
const emit = defineEmits<{ close: [] }>()

const terminal = useTerminal()
/** 保管庫を読めない端末か (用意の後は変わらない) */
const unsaved = terminal.secretStore().status === 'unavailable'
/** 項目の接続の状態 (保存したパスワードを読めないかを見る) */
const status = useHandleStatus(() => props.entry.handle)
/** 保存したパスワードを読めない項目か */
const passwordsRequired = computed(() => {
  const { connection } = status.value
  return connection?.status === 'failed' && connection.stage === 'password'
})
const values = reactive({
  serverUrl: props.serverUrl,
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
  if (
    passwordsRequired.value &&
    (values.serverPass === '' || values.workspacePass === '')
  ) {
    message.value =
      '保存したパスワードを読めないので、サーバとワークスペースの両方のパスワードを入れてください'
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
    <p v-if="unsaved">
      パスワードの保管庫を読めないので、保存せずに、アプリを閉じるまでの間だけこの設定でつなぎます。サーバのパスワードやデータは変わりません
    </p>
    <p v-else>
      この端末に保存した設定だけを変えます。サーバのパスワードやデータは変わりません。前に保存したパスワードは残りません
    </p>
    <p v-if="passwordsRequired" class="passwords-required">
      保存したパスワードを読めないので、2 つのパスワードを両方入れてください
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
