<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiConfirmDialog from '@my/vue/components/confirm-dialog/UiConfirmDialog.vue'
import UiFolderPicker from '@my/vue/components/folder-picker/UiFolderPicker.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import type { CopyResult } from '@nomie/client-core/user-plugin/admit.ts'
import type { ImportModule } from '@nomie/client-core/user-plugin/load.ts'
import type {
  CopySource,
  PluginShelf,
  ShelfEntry,
} from '@nomie/client-core/user-plugin/shelf.ts'
import { computed, shallowRef } from 'vue'
import {
  fetchCopyFiles,
  importCopy,
  readFolderFiles,
} from '../user-plugins/import.ts'
import { useEntries } from '../workspace/use-workspace.ts'
import { errorLabel } from './labels.ts'

/*
 * 端末のユーザーのプラグインの写しの一覧と操作 (change user-plugins の spec の ui-shell の「プラグインの画面」)。
 * 置き場所と評価の口を受け取る (アプリは OPFS と blob:、テストはメモリと data:)。
 * 本体は用意のときにだけ写しを読むので、写しを変えたら再読み込みのボタンを出す
 */

const props = defineProps<{
  shelf: PluginShelf
  importModule: ImportModule
  /** この起動で写しを読んだか (URL の safe で開いたら false) */
  loaded: boolean
  /** ページが mount の前に読んだ、写しの ui の結果 (読まなかった起動では null) */
  pageResults: ReadonlyMap<string, CopyResult> | null
  /** 再読み込み (テストでは差し替える) */
  reload: () => void
}>()

const workspaces = useEntries()
const copies = shallowRef<ShelfEntry[] | null>(null)
const listError = shallowRef<string | null>(null)
const message = shallowRef<string | null>(null)
const busy = shallowRef(false)
const changed = shallowRef(false)
const manifestUrl = shallowRef('')
/** 確かめのダイアログを出している操作 */
const confirming = shallowRef<{
  kind: 'rollback' | 'remove'
  copy: ShelfEntry
} | null>(null)

async function refresh() {
  try {
    copies.value = await props.shelf.list()
    listError.value = null
  } catch (error) {
    listError.value = errorLabel(error)
  }
}
void refresh()

/** 置き場所を変える操作を 1 つずつ行い、終わったら一覧を読み直す */
async function act(run: () => Promise<string | null>) {
  busy.value = true
  message.value = null
  try {
    message.value = await run()
    changed.value = true
  } catch (error) {
    message.value = errorLabel(error)
  } finally {
    busy.value = false
    await refresh()
  }
}

async function install(
  files: ReadonlyMap<string, Uint8Array>,
  source: CopySource
) {
  const result = await importCopy({
    shelf: props.shelf,
    files,
    source,
    importModule: props.importModule,
  })
  return result.changed.length === 0
    ? `${result.name} は変わっていません`
    : `${result.name} を取り込みました (変わったファイル: ${result.changed.join(', ')})`
}

function importFolder(files: File[]) {
  void act(async () => {
    const folder = await readFolderFiles(files)
    return await install(folder.files, { kind: 'folder', label: folder.label })
  })
}

function importUrl() {
  const url = manifestUrl.value
  void act(async () => {
    const text = await install(await fetchCopyFiles(url), {
      kind: 'https',
      url,
    })
    manifestUrl.value = ''
    return text
  })
}

function reimportUrl(url: string) {
  void act(async () =>
    install(await fetchCopyFiles(url), { kind: 'https', url })
  )
}

function confirmed() {
  const target = confirming.value
  confirming.value = null
  if (target === null) {
    return
  }
  const { name } = target.copy
  void act(async () => {
    if (target.kind === 'rollback') {
      await props.shelf.rollback(name)
      return `${name} を前の版に戻しました`
    }
    await props.shelf.remove(name)
    return `${name} をこの端末から消しました`
  })
}

/** ワークスペースの項目の表示の名前 */
function labelOf(entry: (typeof workspaces.value)[number]) {
  return `${entry.workspaceName ?? entry.id}${entry.local ? ' (つながない)' : ''}`
}

/** 写しを使うワークスペース (読み込み済みの登録が、その名前を持つ) の表示の名前 */
function usersOf(copy: ShelfEntry): string[] {
  return workspaces.value
    .filter(
      (entry) =>
        entry.status === 'opened' &&
        entry.handle.getPluginNames().includes(copy.name)
    )
    .map(labelOf)
}

/** 写しとワークスペースの組の状態 */
function stateOf(copy: ShelfEntry, entry: (typeof workspaces.value)[number]) {
  if (
    entry.status === 'opened' &&
    entry.handle.getPluginNames().includes(copy.name)
  ) {
    return 'used'
  }
  return copy.record.workspaces.includes(entry.id) ? 'pending' : 'none'
}

function setWorkspace(copy: ShelfEntry, id: string, use: boolean) {
  const folders = use
    ? [...copy.record.workspaces, id]
    : copy.record.workspaces.filter((folder) => folder !== id)
  void act(async () => {
    await props.shelf.setWorkspaces(copy.name, folders)
    return null
  })
}

function sourceLabel(source: CopySource) {
  return source.kind === 'folder' ? `フォルダ ${source.label}` : source.url
}

function resultLabel(result: CopyResult | null | undefined) {
  if (result === null || result === undefined) {
    return null
  }
  return result.status === 'admitted'
    ? null
    : `${result.error.name}: ${result.error.message}`
}

const removeUsers = computed(() =>
  confirming.value?.kind === 'remove' ? usersOf(confirming.value.copy) : []
)
</script>

<template>
  <section class="plugins-panel">
    <p v-if="!loaded" class="safe-mode">
      この起動では写しを読んでいません (URL に safe を付けて開きました)
    </p>
    <section>
      <h2>取り込む</h2>
      <p>
        ビルドしたフォルダ (nomie-plugin.json のあるフォルダ) か、https の
        nomie-plugin.json の URL から取り込みます。プラグインはこの端末で、nomie
        と同じ力で動きます
      </p>
      <UiFolderPicker :disabled="busy" @pick="importFolder">
        フォルダから取り込む
      </UiFolderPicker>
      <form class="url-form" @submit.prevent="importUrl">
        <UiTextField
          v-model="manifestUrl"
          label="nomie-plugin.json の URL"
          name="manifestUrl"
          type="url"
        />
        <UiButton type="submit" :disabled="busy || manifestUrl === ''">
          URL から取り込む
        </UiButton>
      </form>
    </section>
    <p v-if="message" class="plugins-message">{{ message }}</p>
    <p v-if="changed" class="reload-notice">
      写しを変えました。再読み込みで反映します
      <UiButton @click="reload">再読み込み</UiButton>
    </p>
    <UiConfirmDialog
      v-if="confirming?.kind === 'rollback'"
      confirm-label="前の版に戻す"
      @confirm="confirmed"
      @cancel="confirming = null"
    >
      {{
        confirming.copy.name
      }}
      を前の版に戻します。戻るのはコードだけで、書いた operation は残ります
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="confirming?.kind === 'remove'"
      confirm-label="消す"
      @confirm="confirmed"
      @cancel="confirming = null"
    >
      {{ confirming.copy.name }} をこの端末から消します。
      <template v-if="removeUsers.length > 0">
        これを使うワークスペース ({{ removeUsers.join('、') }})
        は、この端末で開けなくなります
      </template>
    </UiConfirmDialog>
    <section>
      <h2>写し</h2>
      <p v-if="listError">{{ listError }}</p>
      <p v-else-if="copies === null">読んでいます</p>
      <p v-else-if="copies.length === 0">写しはまだありません</p>
      <ul v-else class="copies">
        <li v-for="copy in copies" :key="copy.name" :data-copy="copy.name">
          <h3>{{ copy.name }} {{ copy.manifest.version }}</h3>
          <p>
            {{ sourceLabel(copy.record.source) }} から
            {{ copy.record.installedAt }} に取り込み
          </p>
          <p v-if="resultLabel(copy.status)" class="copy-failed">
            本体で読めませんでした: {{ resultLabel(copy.status) }}
          </p>
          <p
            v-if="resultLabel(pageResults?.get(copy.name))"
            class="copy-failed"
          >
            画面で読めませんでした:
            {{ resultLabel(pageResults?.get(copy.name)) }}
          </p>
          <div class="copy-actions">
            <UiButton
              v-if="copy.record.source.kind === 'https'"
              variant="secondary"
              :disabled="busy"
              @click="reimportUrl(copy.record.source.url)"
            >
              取り込み直す
            </UiButton>
            <UiFolderPicker
              v-else
              variant="secondary"
              :disabled="busy"
              @pick="importFolder"
            >
              フォルダを選んで取り込み直す
            </UiFolderPicker>
            <UiButton
              v-if="copy.record.previous.length > 0"
              variant="secondary"
              :disabled="busy"
              @click="confirming = { kind: 'rollback', copy }"
            >
              前の版に戻す
            </UiButton>
            <UiButton
              variant="secondary"
              :disabled="busy"
              @click="confirming = { kind: 'remove', copy }"
            >
              消す
            </UiButton>
          </div>
          <ul v-if="copy.manifest.core !== null" class="copy-workspaces">
            <li
              v-for="entry in workspaces"
              :key="entry.id"
              :data-state="stateOf(copy, entry)"
            >
              {{ labelOf(entry) }}
              <span v-if="stateOf(copy, entry) === 'used'">使用中</span>
              <template v-else-if="stateOf(copy, entry) === 'pending'">
                <span>次の起動で足す</span>
                <UiButton
                  variant="secondary"
                  :disabled="busy"
                  @click="setWorkspace(copy, entry.id, false)"
                >
                  外す
                </UiButton>
              </template>
              <UiButton
                v-else
                variant="secondary"
                :disabled="busy"
                @click="setWorkspace(copy, entry.id, true)"
              >
                使う
              </UiButton>
            </li>
          </ul>
        </li>
      </ul>
    </section>
  </section>
</template>
