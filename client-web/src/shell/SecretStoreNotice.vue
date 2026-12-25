<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiConfirmDialog from '@my/vue/components/confirm-dialog/UiConfirmDialog.vue'
import { shallowRef } from 'vue'
import { useTerminal } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'
import { useSecretReset } from './secret-store.ts'

/*
 * パスワードの保管庫を読めないときの知らせ (spec の ui-shell の「保管庫を使えないときの表示」)。
 * 理由と、新しい登録と接続の設定の保存ができないことと、「保管庫の鍵を作り直す」ボタン (確かめてから作り直す) を出す
 */

const terminal = useTerminal()
const reset = useSecretReset()
const state = terminal.secretStore()
const confirming = shallowRef(false)
const busy = shallowRef(false)
const message = shallowRef<string | null>(null)

async function confirmReset() {
  if (!reset) {
    return
  }
  busy.value = true
  message.value = null
  try {
    // 成功したらページを読み込み直す
    await reset()
  } catch (error) {
    message.value = `作り直せませんでした (${errorLabel(error)})。アプリを起動し直すと、もう一度作り直せます`
    confirming.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section
    v-if="state.status === 'unavailable'"
    class="secret-store-notice"
    role="alert"
  >
    <p>
      パスワードの保管庫を読めません ({{ errorLabel(state.error) }})。
      保存したパスワードを読めないワークスペースにはつながらず、新しいワークスペースの登録と接続の設定の保存はできません。
    </p>
    <UiButton
      v-if="reset && !confirming"
      variant="secondary"
      class="reset-secret"
      @click="confirming = true"
    >
      保管庫の鍵を作り直す
    </UiButton>
    <UiConfirmDialog
      v-if="confirming"
      aria-label="保管庫の鍵を作り直す"
      confirm-label="作り直す"
      :busy="busy"
      @confirm="confirmReset"
      @cancel="confirming = false"
    >
      保管庫の鍵を作り直すと、この端末に保存したすべてのワークスペースのパスワードを入れ直すことになります
      (データは消えません)。
      保管庫のロックの解除を断ったときなど、アプリを起動し直すだけで直ることもあります。
    </UiConfirmDialog>
    <p v-if="message" class="notice-message">{{ message }}</p>
  </section>
</template>

<style scoped>
.secret-store-notice {
  border: 1px solid #d9a441;
  border-radius: 6px;
  padding: 0.5em 1em;
  margin-bottom: 1em;
}
</style>
