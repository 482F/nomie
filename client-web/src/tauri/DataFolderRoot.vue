<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { onMounted, onScopeDispose, provide, shallowRef } from 'vue'
import ShellRoot from '../shell/ShellRoot.vue'
import type { SecretReset } from '../shell/secret-store.ts'
import {
  connectRelayTerminal,
  folderCommands,
  isFolderError,
} from './ui-terminal.ts'
import { minPassphraseLength, randomPassphrase } from './passphrase.ts'
import { setTauriSafeMode } from '../user-plugins/enabled.ts'
import { loadPageUserPluginsOnce } from '../user-plugins/page-boot.ts'
import { createBackKeyHost } from './back-button.ts'
import { createTabSessionStore } from './tab-session.ts'
import { createQuitHost } from './quit.ts'
import { quitHostKey } from '../shell/tabs/quit.ts'
import { backKeyHostKey } from '../shell/tabs/back-key.ts'
import { tabSessionStoreKey } from '../shell/tabs/session.ts'

/*
 * Tauri 版の画面のウィンドウの根 (change tauri-data-folder の tasks 3.1)。
 * データのフォルダを開くまでは、選ぶ・作る・合言葉を入れる画面を出し、開いたら外枠 (ShellRoot) を端末の層で描く。
 * データのフォルダの場所は Rust だけが持ち、ここには表示の名前だけが来る。
 * PC 版は見えない本体のウィンドウに中継でつなぐ。Android 版は 1 つのウィンドウが本体を兼ね (design の Decision 8)、
 * 場所はアプリの中のフォルダを Rust が選んである (無ければ作る画面を出す)。新しいウィンドウ・ダイアログ・既定にするは無い
 */

defineProps<{ resetSecret: SecretReset | null }>()

const android = /Android/.test(navigator.userAgent)
// 画面の中のタブ (change tab-shell): タブを残す口と、Android の戻るキーを外枠に渡す
provide(tabSessionStoreKey, createTabSessionStore())
if (android) {
  provide(backKeyHostKey, createBackKeyHost())
} else {
  // PC: トレイの「終了」の前に、保存していない編集を確かめる
  provide(quitHostKey, createQuitHost())
}
/** 文言の「この PC」 */
const thisDevice = android ? 'この端末' : 'この PC'

type Screen =
  | { kind: 'loading' }
  | { kind: 'choose'; message: string | null }
  /** 前に開いていた同じフォルダが、閉じ終わるのを待っている */
  | { kind: 'closing' }
  | { kind: 'passphrase'; name: string | null; message: string | null }
  | { kind: 'create'; message: string | null }
  | { kind: 'opened'; name: string }

const screen = shallowRef<Screen>({ kind: 'loading' })
const busy = shallowRef(false)
const typedPath = shallowRef('')
const passphrase = shallowRef('')
const passphraseAgain = shallowRef('')
const newName = shallowRef('')
const terminal = shallowRef<ReturnType<typeof connectRelayTerminal> | null>(
  null
)

/** 開けなかった理由の文言 */
function failureText(error: unknown): string {
  if (!isFolderError(error)) {
    return `開けませんでした (${String(error)})`
  }
  switch (error.code) {
    case 'no-index':
      return 'データのフォルダではありません (workspaces.nomie がありません)。新しく作るか、別の場所を選んでください'
    case 'not-nomie':
      return 'nomie のデータのフォルダのファイルではありません'
    case 'unknown-version':
      return 'このデータのフォルダは、新しい版の nomie で作られています。nomie を更新してください'
    case 'broken':
      return '鍵のファイル (workspaces.nomie と .nomie-keys) が壊れているか、ありません'
    case 'in-use':
      return 'このデータのフォルダは、ほかで使用中です'
    case 'closing':
      return '前に開いていたこのデータのフォルダが、閉じ終わるのを待っています。少し待ってからもう一度開いてください'
    case 'wrong-passphrase':
      return '合言葉が違います'
    case 'short-passphrase':
      return `合言葉は ${minPassphraseLength} 文字以上にしてください`
    case 'already-data-folder':
      return 'この場所には、もうデータのフォルダがあります。開いてください'
    default:
      return `開けませんでした (${error.message})`
  }
}

async function opened(name: string) {
  passphrase.value = ''
  passphraseAgain.value = ''
  // 外枠を描く前に、データのフォルダの置き場所から写しの ui を読む (change tauri-user-plugins)。
  // 本体が写しを読まずに始めたとき (プラグインの画面の「写しを読まずに開き直す」) は、画面も読まない
  const { safe } = await folderCommands.state()
  setTauriSafeMode(safe)
  if (!safe) {
    await loadPageUserPluginsOnce()
  }
  // Android も PC も、本体 (Android は Rust の中の QuickJS、PC は見えない本体のウィンドウ) に Rust の中継でつなぐ
  terminal.value = connectRelayTerminal()
  screen.value = { kind: 'opened', name }
}

async function run(action: () => Promise<void>) {
  busy.value = true
  try {
    await action()
  } finally {
    busy.value = false
  }
}

/** 選んだ場所を開く。合言葉が要れば合言葉の画面へ */
async function openChosen(withPassphrase: string | null) {
  try {
    await opened(await folderCommands.open(withPassphrase))
  } catch (error) {
    if (isFolderError(error) && error.code === 'need-passphrase') {
      screen.value = { kind: 'passphrase', name: null, message: null }
    } else if (
      android &&
      isFolderError(error) &&
      error.code === 'no-index' &&
      withPassphrase === null
    ) {
      // Android: アプリの中のフォルダがまだ無い
      newName.value = ''
      screen.value = { kind: 'create', message: null }
    } else if (
      isFolderError(error) &&
      error.code === 'wrong-passphrase' &&
      screen.value.kind === 'passphrase'
    ) {
      screen.value = { ...screen.value, message: failureText(error) }
    } else if (isFolderError(error) && error.code === 'closing') {
      screen.value = { kind: 'closing' }
    } else {
      screen.value = { kind: 'choose', message: failureText(error) }
    }
  }
}

function retryOpen() {
  return run(() => openChosen(null))
}

function forceEnd() {
  return run(async () => {
    await folderCommands.forceEnd()
    await openChosen(null)
  })
}

onMounted(() =>
  run(async () => {
    const state = await folderCommands.state()
    hasDefault.value = state.hasDefault
    if (state.name !== null) {
      await opened(state.name)
    } else if (state.chosen) {
      await openChosen(null)
    } else {
      screen.value = { kind: 'choose', message: null }
    }
  })
)

function chooseAndOpen() {
  return run(async () => {
    if (await folderCommands.choose()) {
      await openChosen(null)
    }
  })
}

function chooseForCreate() {
  return run(async () => {
    if (await folderCommands.choose()) {
      newName.value = ''
      screen.value = { kind: 'create', message: null }
    }
  })
}

function openTyped() {
  return run(async () => {
    await folderCommands.choosePath(typedPath.value)
    await openChosen(null)
  })
}

function createTyped() {
  return run(async () => {
    await folderCommands.choosePath(typedPath.value)
    screen.value = { kind: 'create', message: null }
  })
}

function submitPassphrase() {
  return run(() => openChosen(passphrase.value))
}

function suggestPassphrase() {
  passphrase.value = randomPassphrase()
  passphraseAgain.value = passphrase.value
}

function create() {
  return run(async () => {
    if (passphrase.value !== passphraseAgain.value) {
      screen.value = { kind: 'create', message: '2 つの合言葉が違います' }
      return
    }
    try {
      await opened(
        await folderCommands.create(newName.value || 'nomie', passphrase.value)
      )
    } catch (error) {
      screen.value = { kind: 'create', message: failureText(error) }
    }
  })
}

function backToChoose() {
  passphrase.value = ''
  passphraseAgain.value = ''
  screen.value = { kind: 'choose', message: null }
}

/** Ctrl+N (macOS は ⌘N) で、同じデータのフォルダのウィンドウを足す */
function onKey(event: KeyboardEvent) {
  if (
    !android &&
    screen.value.kind === 'opened' &&
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'n'
  ) {
    event.preventDefault()
    void folderCommands.openWindow()
  }
}
window.addEventListener('keydown', onKey)
onScopeDispose(() => window.removeEventListener('keydown', onKey))

/** 開いたフォルダの合言葉を変える欄 (外枠を描いたまま出す) */
const changing = shallowRef(false)
const changeMessage = shallowRef<string | null>(null)
function startChange() {
  passphrase.value = ''
  passphraseAgain.value = ''
  changeMessage.value = null
  changing.value = true
}
function changePassphrase() {
  return run(async () => {
    if (passphrase.value !== passphraseAgain.value) {
      changeMessage.value = '2 つの合言葉が違います'
      return
    }
    try {
      await folderCommands.changePassphrase(passphrase.value)
      changing.value = false
      passphrase.value = ''
      passphraseAgain.value = ''
      defaultMessage.value = '合言葉を変えました'
    } catch (error) {
      changeMessage.value = failureText(error)
    }
  })
}

const defaultMessage = shallowRef<string | null>(null)
/** 既定のデータのフォルダを決めてある (PC 版。選ぶ画面と開いた画面で「既定を外す」を出す) */
const hasDefault = shallowRef(false)
function makeDefault() {
  return run(async () => {
    await folderCommands.setDefault(true)
    hasDefault.value = true
    defaultMessage.value = `${thisDevice} の既定のデータのフォルダにしました`
  })
}
function clearDefault() {
  return run(async () => {
    await folderCommands.setDefault(false)
    hasDefault.value = false
    defaultMessage.value = '既定のデータのフォルダを外しました'
  })
}
</script>

<template>
  <div class="data-folder-root" :data-screen="screen.kind">
    <p v-if="screen.kind === 'loading'">データのフォルダを確かめています</p>

    <section v-else-if="screen.kind === 'choose'" class="data-folder-form">
      <h1>データのフォルダ</h1>
      <p>
        ワークスペースは、データのフォルダに暗号化して置きます。開くフォルダか、新しく作る場所を選んでください。
      </p>
      <p v-if="screen.message" class="data-folder-message" role="alert">
        {{ screen.message }}
      </p>
      <p v-if="!android && hasDefault">
        起動したときに開く既定のデータのフォルダが決めてあります。
        <UiButton variant="secondary" :disabled="busy" @click="clearDefault">
          既定を外す
        </UiButton>
        <span v-if="defaultMessage">{{ defaultMessage }}</span>
      </p>
      <div v-if="!android" class="data-folder-actions">
        <UiButton :disabled="busy" @click="chooseAndOpen">
          データのフォルダを開く
        </UiButton>
        <UiButton variant="secondary" :disabled="busy" @click="chooseForCreate">
          新しく作る
        </UiButton>
      </div>
      <UiTextField
        v-model="typedPath"
        label="場所を打ち込む"
        name="data-folder-path"
        :disabled="busy"
      />
      <div class="data-folder-actions">
        <UiButton
          variant="secondary"
          :disabled="busy || typedPath.trim() === ''"
          @click="openTyped"
        >
          打ち込んだ場所を開く
        </UiButton>
        <UiButton
          variant="secondary"
          :disabled="busy || typedPath.trim() === ''"
          @click="createTyped"
        >
          打ち込んだ場所に作る
        </UiButton>
      </div>
    </section>

    <section v-else-if="screen.kind === 'closing'" class="data-folder-form">
      <h1>前の終了を待っています</h1>
      <p>
        このデータのフォルダを前に開いていたウィンドウが、閉じ終わっていません。少し待ってからもう一度開くか、前の本体を終えてから開いてください
        (終えると、そのとき書きかけだった変更は失われることがあります)。
      </p>
      <div class="data-folder-actions">
        <UiButton :disabled="busy" @click="retryOpen">もう一度開く</UiButton>
        <UiButton variant="secondary" :disabled="busy" @click="forceEnd">
          前の本体を終えて開く
        </UiButton>
        <UiButton variant="secondary" :disabled="busy" @click="backToChoose">
          戻る
        </UiButton>
      </div>
    </section>

    <form
      v-else-if="screen.kind === 'passphrase'"
      class="data-folder-form"
      @submit.prevent="submitPassphrase"
    >
      <h1>合言葉を入れてください</h1>
      <p>
        {{ thisDevice }}
        で初めて開くデータのフォルダです。作ったときに決めた合言葉で開きます。次からは聞きません。
      </p>
      <p v-if="screen.message" class="data-folder-message" role="alert">
        {{ screen.message }}
      </p>
      <UiTextField
        v-model="passphrase"
        type="password"
        label="合言葉"
        name="passphrase"
        autocomplete="current-password"
        :disabled="busy"
      />
      <div class="data-folder-actions">
        <UiButton type="submit" :disabled="busy || passphrase === ''"
          >開く</UiButton
        >
        <UiButton variant="secondary" :disabled="busy" @click="backToChoose">
          戻る
        </UiButton>
      </div>
    </form>

    <form
      v-else-if="screen.kind === 'create'"
      class="data-folder-form"
      @submit.prevent="create"
    >
      <h1>新しいデータのフォルダ</h1>
      <p>
        合言葉は、別の端末で開くときと、{{ thisDevice }}
        の鍵を失ったときに要ります。忘れると、データを開けなくなります。
        {{ minPassphraseLength }} 文字以上にしてください。
      </p>
      <p v-if="screen.message" class="data-folder-message" role="alert">
        {{ screen.message }}
      </p>
      <UiTextField
        v-model="newName"
        label="表示の名前"
        name="name"
        :disabled="busy"
      />
      <UiTextField
        v-model="passphrase"
        type="password"
        label="合言葉"
        name="new-passphrase"
        autocomplete="new-password"
        :disabled="busy"
      />
      <UiTextField
        v-model="passphraseAgain"
        type="password"
        label="合言葉 (もう一度)"
        name="new-passphrase-again"
        autocomplete="new-password"
        :disabled="busy"
      />
      <p
        v-if="
          passphrase !== '' &&
          passphrase === passphraseAgain &&
          passphrase.includes('-')
        "
        class="data-folder-suggested"
      >
        作った合言葉: <code>{{ passphrase }}</code> (控えておいてください)
      </p>
      <div class="data-folder-actions">
        <UiButton
          type="submit"
          :disabled="busy || passphrase.length < minPassphraseLength"
        >
          作る
        </UiButton>
        <UiButton
          variant="secondary"
          :disabled="busy"
          @click="suggestPassphrase"
        >
          合言葉を作る
        </UiButton>
        <UiButton variant="secondary" :disabled="busy" @click="backToChoose">
          戻る
        </UiButton>
      </div>
    </form>

    <template v-else-if="screen.kind === 'opened' && terminal">
      <div class="data-folder-bar">
        <span class="data-folder-name">{{ screen.name }}</span>
        <template v-if="!android">
          <UiButton variant="secondary" @click="folderCommands.openWindow()">
            新しいウィンドウ
          </UiButton>
          <UiButton
            v-if="!hasDefault"
            variant="secondary"
            :disabled="busy"
            @click="makeDefault"
          >
            この PC の既定にする
          </UiButton>
          <UiButton
            v-else
            variant="secondary"
            :disabled="busy"
            @click="clearDefault"
          >
            既定を外す
          </UiButton>
        </template>
        <UiButton variant="secondary" :disabled="busy" @click="startChange">
          合言葉を変える
        </UiButton>
        <span v-if="defaultMessage" class="data-folder-default">{{
          defaultMessage
        }}</span>
      </div>
      <form
        v-if="changing"
        class="data-folder-form data-folder-change"
        data-form="change-passphrase"
        @submit.prevent="changePassphrase"
      >
        <p>
          新しい合言葉は、別の端末で開くときと、{{ thisDevice }}
          の鍵を失ったときに要ります。前の合言葉は使えなくなります。
          {{ minPassphraseLength }} 文字以上にしてください。
        </p>
        <p v-if="changeMessage" class="data-folder-message" role="alert">
          {{ changeMessage }}
        </p>
        <UiTextField
          v-model="passphrase"
          type="password"
          label="新しい合言葉"
          name="changed-passphrase"
          autocomplete="new-password"
          :disabled="busy"
        />
        <UiTextField
          v-model="passphraseAgain"
          type="password"
          label="新しい合言葉 (もう一度)"
          name="changed-passphrase-again"
          autocomplete="new-password"
          :disabled="busy"
        />
        <p
          v-if="
            passphrase !== '' &&
            passphrase === passphraseAgain &&
            passphrase.includes('-')
          "
          class="data-folder-suggested"
        >
          作った合言葉: <code>{{ passphrase }}</code> (控えておいてください)
        </p>
        <div class="data-folder-actions">
          <UiButton
            type="submit"
            :disabled="busy || passphrase.length < minPassphraseLength"
          >
            変える
          </UiButton>
          <UiButton
            variant="secondary"
            :disabled="busy"
            @click="suggestPassphrase"
          >
            合言葉を作る
          </UiButton>
          <UiButton
            variant="secondary"
            :disabled="busy"
            @click="changing = false"
          >
            やめる
          </UiButton>
        </div>
      </form>
      <ShellRoot :terminal="terminal" :reset-secret="resetSecret" tabbed />
    </template>
  </div>
</template>

<style scoped>
.data-folder-form {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  max-width: 36rem;
  margin: 2rem auto;
}
.data-folder-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.data-folder-message {
  color: var(--color-danger, #b00020);
}
.data-folder-bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0.5rem;
  border-bottom: 1px solid var(--color-border, #ddd);
}
.data-folder-name {
  font-weight: bold;
  margin-right: auto;
}
</style>
