<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { isValidHandle } from '@nomie/client-core/handle.ts'
import type { WorkspaceHandle } from '@nomie/client-core/terminal-channel/connect.ts'
import { reactive, shallowRef } from 'vue'
import { errorLabel } from './labels.ts'

/* ログインのダイアログ。handle が規則に合わなければ送らずに規則を出す。ログインは route にしない (URL を変えない) */

const props = defineProps<{ handle: WorkspaceHandle }>()
const emit = defineEmits<{ close: [] }>()

const values = reactive({ userHandle: '', displayName: '' })
const busy = shallowRef(false)
const message = shallowRef<string | null>(null)

async function submit() {
  if (!isValidHandle(values.userHandle)) {
    message.value =
      'handle は英小文字か数字で始め、英小文字・数字・_・- を続けた 32 文字までにしてください'
    return
  }
  busy.value = true
  message.value = null
  try {
    await props.handle.login(values.userHandle, values.displayName)
    emit('close')
  } catch (e) {
    message.value = errorLabel(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog class="login-dialog" open>
    <form @submit.prevent="submit">
      <UiTextField
        v-model="values.userHandle"
        label="handle"
        name="userHandle"
      />
      <UiTextField
        v-model="values.displayName"
        label="表示名"
        name="displayName"
      />
      <UiButton type="submit" :disabled="busy">ログイン</UiButton>
      <UiButton variant="secondary" class="cancel" @click="emit('close')">
        やめる
      </UiButton>
      <p v-if="message" class="dialog-message">{{ message }}</p>
    </form>
  </dialog>
</template>

<style scoped>
/* open 属性で開く (モーダルにしない) ダイアログは、後に並ぶ位置指定のある要素 (画面の中身) の下に隠れるので、手前に出す */
.login-dialog {
  z-index: 1;
}
</style>
