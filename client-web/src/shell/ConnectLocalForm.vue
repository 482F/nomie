<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import {
  AlreadyOpenError,
  ResultUnknownError,
  SecretStoreUnavailableError,
  WorkspaceExistsError,
} from '@nomie/client-core/errors.ts'
import type { WorkspaceEntry } from '@nomie/client-core/terminal-channel/connect.ts'
import { authorOf } from '@nomie/client-core/user-plugin/manifest.ts'
import { computed, reactive, shallowRef } from 'vue'
import { useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { serverUrlProblem } from './url.ts'

/*
 * つながない開いた項目を、サーバに新しく作ったワークスペースにつなぐフォーム (change connect-local-workspace)。
 * 名前は項目の名前のまま。作れなければ項目はつながないまま残る。送っている間は `busy` を知らせる (一覧の項目が「外す」を押せなくする)
 */

const props = defineProps<{
  entry: Extract<WorkspaceEntry, { status: 'opened' }>
  /** 項目の名前 (サーバに作るワークスペースの名前) */
  name: string
}>()
const emit = defineEmits<{ close: []; busy: [busy: boolean] }>()

const terminal = useTerminal()
/** このワークスペースが使うユーザーのプラグインの名前 (つなぐと、その記録もほかの端末に配られる) */
const userPlugins = computed(() =>
  props.entry.handle.getPluginNames().filter((name) => authorOf(name) !== null)
)
const values = reactive({ serverUrl: '', serverPass: '', workspacePass: '' })
const busy = shallowRef(false)
const message = shallowRef<string | null>(null)

/** 失敗の文言 */
function describe(error: unknown): string {
  if (error instanceof WorkspaceExistsError) {
    return 'サーバに同じ名前のワークスペースがあります。この名前では、このサーバにつなげません'
  }
  if (error instanceof ResultUnknownError) {
    return '作れたかどうか分かりません。もう一度送ると、作れていれば「同じ名前がある」と出て、この名前ではこのサーバにつなげません'
  }
  if (error instanceof AlreadyOpenError) {
    return 'このサーバの同じ名前のワークスペースは、一覧に既にあります'
  }
  return errorLabel(error)
}

async function submit() {
  if (terminal.secretStore().status === 'unavailable') {
    message.value = errorLabel(new SecretStoreUnavailableError())
    return
  }
  message.value = serverUrlProblem(values.serverUrl)
  if (message.value !== null) {
    return
  }
  busy.value = true
  emit('busy', true)
  try {
    await terminal.connectLocal(props.entry.id, {
      serverUrl: values.serverUrl,
      serverPass: values.serverPass,
      workspacePass: values.workspacePass,
    })
    values.serverPass = ''
    values.workspacePass = ''
    emit('close')
  } catch (error) {
    message.value = describe(error)
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <form class="connect-local-form" @submit.prevent="submit">
    <p>
      サーバに「{{
        name
      }}」という名前のワークスペースを新しく作り、この端末のデータを載せてつなぎます。
      サーバに同じ名前があれば、つなぎません。つないだ後は、つながない状態に戻せません
    </p>
    <p v-if="userPlugins.length > 0" class="user-plugins">
      このワークスペースは、ユーザーのプラグイン ({{ userPlugins.join(', ') }})
      を使っています。つなぐと、その記録も、そのプラグインを入れたほかの端末に配られ、取り消せません
    </p>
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
      autocomplete="new-password"
    />
    <UiTextField
      v-model="values.workspacePass"
      label="ワークスペースのパスワード"
      name="workspacePass"
      type="password"
      autocomplete="new-password"
    />
    <UiButton type="submit" :disabled="busy">サーバに作ってつなぐ</UiButton>
    <UiButton
      variant="secondary"
      class="cancel"
      :disabled="busy"
      @click="emit('close')"
    >
      やめる
    </UiButton>
    <p v-if="message" class="form-message">{{ message }}</p>
  </form>
</template>
