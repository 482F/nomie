<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { appPluginDefs } from './plugins.ts'
import { defaultScreen } from './ui-plugins.ts'
import { canLink, workspaceLocation } from './url.ts'

/*
 * サーバにつながないワークスペース (change user-plugins の spec の ui-shell の「つながないワークスペースを作るフォーム」。後からつなげる: change connect-local-workspace)。
 * 名前だけで作って開き、その項目の既定の画面に移る。同じ名前を何度でも作れる (フォルダの ID で区別する)
 */

const terminal = useTerminal()
const router = useRouter()

const name = shallowRef('')
const busy = shallowRef(false)
const message = shallowRef<string | null>(null)

async function submit() {
  if (name.value === '') {
    message.value = 'ワークスペースの名前を入れてください'
    return
  }
  busy.value = true
  message.value = null
  try {
    const { handle } = await terminal.openLocal(name.value, appPluginDefs)
    name.value = ''
    const opened = terminal.list().find((entry) => entry.id === handle.id)
    if (opened !== undefined && canLink(opened)) {
      await router.push(workspaceLocation(opened, defaultScreen))
    }
  } catch (error) {
    message.value = errorLabel(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="workspace-form" data-form="local" @submit.prevent="submit">
    <UiTextField v-model="name" label="ワークスペースの名前" name="name" />
    <UiButton type="submit" :disabled="busy">作って開く</UiButton>
    <p v-if="message" class="form-message">{{ message }}</p>
  </form>
</template>
