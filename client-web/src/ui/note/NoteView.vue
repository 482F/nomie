<script setup lang="ts">
import UiButton from '@my/vue/components/button/UiButton.vue'
import UiTextArea from '@my/vue/components/text-area/UiTextArea.vue'
import UiTextField from '@my/vue/components/text-field/UiTextField.vue'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, RouterLink } from 'vue-router'
import { errorLabel } from '../../shell/labels.ts'
import { askConfirm } from '../../shell/confirm.ts'
import { useUnsavedChanges } from '../../shell/unsaved.ts'
import { formatAnchor } from '../chat/anchor.ts'
import { isCommitKey } from '../chat/use-post-form.ts'
import MessageBody from '../chat/MessageBody.vue'
import TagChip from '../chat/TagChip.vue'
import { chatUi, messagesQuery } from '../chat/ui.ts'
import { noteUi } from './ui.ts'
import { useNote, versionLabel } from './use-note.ts'
import { useNoteTags } from './use-note-tags.ts'

/*
 * 1 件の画面の見た目。振る舞いは useNote に置き、ここは描いて操作を呼び、確かめのダイアログを出すだけにする。
 * 閲覧の本文は Markdown として描く。編集の欄と、競合をまとめるときに横に出す本文は、文字のまま出す (印や書き方の記号をそのまま見せるため)。
 * 確かめ: 削除は画面の中に出し、未保存の変更を捨てる確かめ (やめる・離れる) は window.confirm (`askConfirm` で答えを待つ)、ページを閉じるときは beforeunload
 */

const props = defineProps<{ id: string }>()
const note = useNote(props.id)
const link = noteUi.useLink()

const view = computed(() => note.view.value)
const tags = computed(() =>
  note.latest.value?.found ? note.latest.value.tags : []
)
const tagging = useNoteTags(
  computed(() =>
    view.value
      ? { id: view.value.id, deleted: view.value.deleted, tags: tags.value }
      : null
  )
)
const { tagDraft } = tagging

/** タグの入力欄の、変換中でない Enter でタグを付ける (form は無いが、既定の動きは止める) */
function onTagKeydown(event: KeyboardEvent) {
  if (isCommitKey(event)) {
    event.preventDefault()
    void tagging.add()
  }
}
const createdAt = computed(() =>
  view.value ? new Date(view.value.createdAt).toLocaleString() : ''
)
const inConversation = computed(() =>
  link.screen(
    chatUi.target('timeline', {
      q: messagesQuery,
      at: formatAnchor(messages.name, props.id),
    })
  )
)

const discardQuestion = '保存していない変更があります。捨てますか'

async function cancel() {
  if (!note.dirty.value || (await askConfirm(discardQuestion))) {
    note.cancel()
  }
}

/** 未保存の変更があれば、離れてよいか確かめる (やめれば移らない) */
async function confirmLeave() {
  return !note.dirty.value || (await askConfirm(discardQuestion))
}
// 外枠の画面はどれも同じ route の記録なので、別の画面への移動も id の替わる移動も update の guard に来る
onBeforeRouteUpdate(confirmLeave)
// アプリを終える前の確かめ (Tauri 版のタブの外枠が聞く)
useUnsavedChanges(() => note.dirty.value, discardQuestion)
onBeforeRouteLeave(confirmLeave)

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (note.dirty.value) {
    event.preventDefault()
  }
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onBeforeUnmount(() =>
  window.removeEventListener('beforeunload', onBeforeUnload)
)
</script>

<template>
  <section class="note">
    <p v-if="note.page.value.status === 'error'" class="note-error">
      {{ errorLabel(note.page.value.error) }}
    </p>
    <p v-else-if="!note.latest.value" class="note-loading">読み込んでいます</p>
    <p v-else-if="!view" class="note-missing">
      この件はまだ届いていないか、ありません
    </p>
    <article v-if="view" class="note-message" :data-message-id="view.id">
      <header>
        <span class="author">{{ view.author ?? '名前なし' }}</span>
        <time :datetime="new Date(view.createdAt).toISOString()">
          {{ createdAt }}
        </time>
        <span v-if="view.edited" class="edited">編集済み</span>
        <span v-if="view.conflicted" class="conflicted">競合</span>
        <span v-if="view.deleted" class="deleted">削除済み</span>
      </header>
      <ul v-if="tags.length > 0" class="tags">
        <li
          v-for="tag in tags"
          :key="tag.id"
          class="tag"
          :data-tag-name="tag.name"
        >
          <TagChip
            :tag="tag"
            :removable="tagging.canTag.value"
            :disabled="tagging.busy.value"
            @remove="tagging.remove(tag.id)"
          />
        </li>
      </ul>
      <div v-if="tagging.canTag.value" class="tag-adder">
        <UiTextField
          v-model="tagDraft"
          name="tag"
          placeholder="タグを付ける"
          autocomplete="off"
          :readonly="tagging.busy.value"
          @keydown="onTagKeydown"
        />
        <p v-if="tagging.error.value" class="tag-error">
          {{ errorLabel(tagging.error.value) }}
        </p>
      </div>
      <p v-if="note.missingVersions.value" class="missing-versions">
        まだ届いていない版があります。届くと競合が消えることがあります
      </p>

      <template v-if="note.draft.value">
        <p v-if="note.headsChanged.value" class="heads-changed">
          他の端末で編集されました。保存すると競合になります
        </p>
        <p v-if="note.deletedWhileEditing.value" class="deleted-while-editing">
          この件は削除されました。本文は保存できません
        </p>
        <p v-if="note.editForbidden.value" class="edit-forbidden">
          今のユーザはこの件を編集できません
        </p>
        <p v-if="note.markersLeft.value" class="markers-left">
          食い違いの印が残っています
        </p>
        <div class="note-editor">
          <UiTextArea
            v-model="note.text.value"
            name="text"
            label="本文"
            :readonly="note.saving.value"
            rows="12"
          />
          <aside v-if="note.draft.value.merge" class="merge-sources">
            <section
              v-for="head in note.draft.value.merge.heads"
              :key="head.id"
              class="merge-head"
            >
              <h3>{{ versionLabel(head) }}</h3>
              <p class="text">{{ head.text }}</p>
            </section>
            <section
              v-for="(ancestor, index) in note.draft.value.merge.ancestors"
              :key="index"
              class="merge-ancestor"
            >
              <h3>
                共通の祖先{{
                  ancestor ? ` (${versionLabel(ancestor)})` : ' (届いていない)'
                }}
              </h3>
              <p class="text">{{ ancestor?.text ?? '' }}</p>
            </section>
          </aside>
        </div>
        <p v-if="note.error.value" class="note-error">
          {{ errorLabel(note.error.value) }}
        </p>
        <div class="actions">
          <UiButton
            class="save"
            :disabled="!note.canSave.value"
            @click="note.save"
          >
            保存
          </UiButton>
          <UiButton
            variant="secondary"
            class="cancel"
            :disabled="note.saving.value"
            @click="cancel"
          >
            やめる
          </UiButton>
        </div>
      </template>

      <template v-else>
        <MessageBody :text="view.text" />
        <p v-if="note.error.value" class="note-error">
          {{ errorLabel(note.error.value) }}
        </p>
        <div v-if="note.confirmingDelete.value" class="confirm-delete">
          <p>削除しますか。取り消せません</p>
          <UiButton class="delete-confirm" @click="note.confirmDelete">
            削除
          </UiButton>
          <UiButton
            variant="secondary"
            class="delete-cancel"
            @click="note.cancelDelete"
          >
            やめる
          </UiButton>
        </div>
        <div v-else-if="!view.deleted" class="actions">
          <UiButton
            v-if="note.canEdit.value && view.conflicted"
            class="merge"
            @click="note.startMerge"
          >
            競合をまとめる
          </UiButton>
          <UiButton
            v-else-if="note.canEdit.value"
            class="edit"
            @click="note.startEdit"
          >
            編集
          </UiButton>
          <UiButton
            v-if="note.canDelete.value"
            variant="secondary"
            class="delete"
            @click="note.requestDelete"
          >
            削除
          </UiButton>
        </div>
      </template>
    </article>
    <RouterLink class="in-conversation" :to="inConversation">
      会話の中で見る
    </RouterLink>
  </section>
</template>

<style scoped>
.merge-sources .text {
  white-space: pre-wrap;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25em;
  margin: 0;
  padding: 0;
  list-style: none;
}
.note-editor {
  display: flex;
  gap: 1em;
}
.note-editor > :first-child {
  flex: 1;
}
.merge-sources {
  flex: 1;
  max-height: 60vh;
  overflow-y: auto;
}
</style>
