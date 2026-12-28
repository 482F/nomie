<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import {
  TerminalClosedError,
  TerminalSetupFailedError,
} from '@nomie/client-core/errors.ts'
import type { ConnectedTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { onScopeDispose, shallowRef } from 'vue'
import ConnectedShell from './ConnectedShell.vue'
import type { SecretReset } from './secret-store.ts'
import { errorLabel } from './labels.ts'
import { reloadPage } from './reload.ts'

/*
 * 外枠の根。端末の層につなぐ処理 (Promise) を受け取り、つなぐ間・つなげなかったとき・閉じたときは全体を差し替え、
 * つないだら ConnectedShell が端末の層を部品の木に渡して route の画面を描く
 */

const props = withDefaults(
  defineProps<{
    terminal: Promise<ConnectedTerminal>
    /** パスワードの保管庫の鍵を作り直す口 (アプリの組み立てが渡す。無ければ作り直すボタンを出さない) */
    resetSecret?: SecretReset | null
    /** 画面の中にタブを持つ (試作 tab-ui) */
    tabbed?: boolean
  }>(),
  { resetSecret: null, tabbed: false }
)

type State =
  | { status: 'connecting' }
  | { status: 'connected'; terminal: ConnectedTerminal }
  | { status: 'setupFailed'; error: TerminalSetupFailedError }
  | { status: 'failed'; error: unknown }
  /** 別のタブが端末の層を使い始めた (つなぐ前か後に閉じた) */
  | { status: 'closed' }

const state = shallowRef<State>({ status: 'connecting' })
let disposed = false
let abortListener: (() => void) | undefined
onScopeDispose(() => {
  disposed = true
  abortListener?.()
})

props.terminal.then(
  (terminal) => {
    if (disposed) {
      return
    }
    if (terminal.isClosed()) {
      state.value = { status: 'closed' }
      return
    }
    abortListener = terminal.addEventListener('closed', () => {
      state.value = { status: 'closed' }
    }).abort
    state.value = { status: 'connected', terminal }
  },
  (error: unknown) => {
    if (disposed) {
      return
    }
    if (error instanceof TerminalClosedError) {
      state.value = { status: 'closed' }
    } else if (error instanceof TerminalSetupFailedError) {
      state.value = { status: 'setupFailed', error }
    } else {
      state.value = { status: 'failed', error }
    }
  }
)

function reload() {
  reloadPage()
}
</script>

<template>
  <div class="shell" :data-shell="state.status">
    <p v-if="state.status === 'connecting'">本体を用意しています</p>
    <ConnectedShell
      v-else-if="state.status === 'connected'"
      :terminal="state.terminal"
      :reset-secret="resetSecret"
      :tabbed="tabbed"
    />
    <section v-else-if="state.status === 'closed'">
      <p>
        別のタブがこの端末を使い始めました。このタブで使うには再読み込みします
      </p>
      <UiButton @click="reload">再読み込み</UiButton>
    </section>
    <section v-else-if="state.status === 'setupFailed'">
      <p>この端末の本体を用意できませんでした</p>
      <p v-if="state.error.reason.kind === 'formatChanged'">
        端末のデータの形式が変わりました ({{ state.error.reason.owner.kind }}
        {{ state.error.reason.owner.name }})
      </p>
      <p v-else-if="state.error.reason.kind === 'error'">
        {{ errorLabel(state.error.reason.error) }}
      </p>
      <p v-else>端末のデータが見つかりません</p>
    </section>
    <section v-else>
      <p>この端末の本体を用意できませんでした</p>
      <p>{{ errorLabel(state.error) }}</p>
    </section>
  </div>
</template>
