import { useAsyncComputed } from '@my/vue/composables/async-computed/use-async-computed.ts'
import type { MessageView } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed, shallowRef } from 'vue'
import {
  hasConflictMarkers,
  hasMissingBases,
  proposeMerge,
  type MergeVersion,
} from './merge.ts'
import { noteUi } from './ui.ts'

/*
 * 1 件の画面の振る舞い (change note-screen の Decision 6・7)。読む件・操作の出し分け・編集とまとめの状態・削除の確かめを持ち、DOM を知らない。
 * 確かめのダイアログ (やめる・離れる) は部品が出す (ここは「変えたか」を返すだけ)
 */

/** 読んだ結果 */
export type NotePage =
  | { found: false }
  | {
      found: true
      view: MessageView
      /** 付いているタグ (名前の順) */
      tags: Tag[]
      /** すべての版 (競合しているときだけ読む。まとめの案と、届いていない版の知らせに使う) */
      versions: MergeVersion[] | null
    }

/** 編集かまとめの途中の状態 */
export type NoteDraft = {
  kind: 'edit' | 'merge'
  /** 保存する edit の bases (始めたときの heads) */
  bases: MessageView['heads']
  /** 始めたときの本文 (編集なら表示する版、まとめなら案) */
  initial: string
  /** まとめの間に横に出す、heads の版と各段で使った共通の祖先 (無ければ null) */
  merge?: { heads: MergeVersion[]; ancestors: (MergeVersion | null)[] }
}

/** 版の説明 (印の行のラベルと、まとめの横の見出し) */
export function versionLabel(version: MergeVersion): string {
  return `${version.user ?? '名前なし'} ${new Date(version.time).toLocaleString()}`
}

/** 2 段目以降の印の行で、それまでに合わせた本文に添えるラベル */
export const mergedLabel = 'まとめた本文'

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id))
}

/** 1 件の画面の setup で呼ぶ。`id` は message の ID (画面の引数。部品は id ごとに作り直す) */
export function useNote(id: string) {
  const plugins = noteUi.usePlugins()
  const user = noteUi.useCurrentUser()

  const page = noteUi.useWatch(async ({ message, tag }): Promise<NotePage> => {
    const view =
      id === ''
        ? null
        : await message.core.getMessage(messages.columns.id.as(id))
    if (!view) {
      return { found: false }
    }
    const [tags, versions] = await Promise.all([
      tag.core.getTagsByRecordIds([view.id]),
      view.conflicted ? message.core.getVersions(view.id) : null,
    ])
    return {
      found: true,
      view,
      tags: tags.map(({ recordId: _recordId, ...rest }) => rest),
      versions,
    }
  })

  /** 最後に読めた結果 (読み直しの間も前の結果を残す) */
  const latest = computed<NotePage | null>(() =>
    page.value.status === 'ready' ? page.value.value : null
  )
  const view = computed(() => (latest.value?.found ? latest.value.view : null))

  // 操作の出し分け (公開面の can。ログイン中のユーザが替われば求め直す)
  const allowed = useAsyncComputed(async () => {
    const current = view.value
    // ユーザを依存にする (await より前に読む)
    void user.value
    if (!current || current.deleted) {
      return { edit: false, delete: false }
    }
    const { message } = plugins.value
    const [edit, remove] = await Promise.all([
      message.can.edit(current.id, current.heads, current.text),
      message.can.delete(current.id),
    ])
    return { edit, delete: remove }
  })
  const canEdit = computed(() => allowed.value.value?.edit ?? false)
  const canDelete = computed(() => allowed.value.value?.delete ?? false)

  const draft = shallowRef<NoteDraft | null>(null)
  /** 編集欄の本文 */
  const text = shallowRef('')
  const saving = shallowRef(false)
  /** 保存か削除が失敗した理由 */
  const error = shallowRef<unknown>(null)
  /** 削除の確かめを出しているか */
  const confirmingDelete = shallowRef(false)

  /** 本文を始めたときから変えたか (離れるときの確かめに使う) */
  const dirty = computed(
    () => draft.value !== null && text.value !== draft.value.initial
  )
  /** 編集中に他の端末で heads が変わった (自分の保存の間は出さない) */
  const headsChanged = computed(() => {
    const current = view.value
    return (
      draft.value !== null &&
      !saving.value &&
      current !== null &&
      !sameSet(current.heads, draft.value.bases)
    )
  })
  /** 編集中に削除された */
  const deletedWhileEditing = computed(
    () => draft.value !== null && (view.value?.deleted ?? false)
  )
  /** 編集中に、今のユーザに編集が許されなくなった (求め直している間は、前の結果で判断する) */
  const editForbidden = computed(
    () =>
      draft.value !== null &&
      allowed.value.value !== undefined &&
      !canEdit.value &&
      !deletedWhileEditing.value
  )
  /** 編集欄に食い違いの印が残っている */
  const markersLeft = computed(
    () => draft.value !== null && hasConflictMarkers(text.value)
  )
  /** heads の祖先に、まだ届いていない版がある */
  const missingVersions = computed(() => {
    const current = latest.value
    return (
      current?.found === true &&
      current.versions !== null &&
      hasMissingBases(current.versions, current.view.heads)
    )
  })
  const canSave = computed(() => {
    const current = draft.value
    return (
      current !== null &&
      !saving.value &&
      !deletedWhileEditing.value &&
      !editForbidden.value &&
      !markersLeft.value &&
      // まとめは案のまま保存してよい (案そのものが合わせた本文)
      (current.kind === 'merge' || dirty.value)
    )
  })

  function startEdit() {
    const current = view.value
    if (!current || current.deleted || !canEdit.value) {
      return
    }
    error.value = null
    draft.value = {
      kind: 'edit',
      bases: [...current.heads],
      initial: current.text,
    }
    text.value = current.text
  }

  function startMerge() {
    const current = latest.value
    if (
      current?.found !== true ||
      current.view.deleted ||
      !current.view.conflicted ||
      !current.versions ||
      !canEdit.value
    ) {
      return
    }
    const { view: shown, versions } = current
    const proposal = proposeMerge(
      versions,
      shown.heads,
      versionLabel,
      mergedLabel
    )
    const byId = new Map(versions.map((version) => [version.id, version]))
    error.value = null
    draft.value = {
      kind: 'merge',
      bases: [...shown.heads],
      initial: proposal.text,
      merge: {
        heads: shown.heads.flatMap((head) => byId.get(head) ?? []),
        ancestors: proposal.bases,
      },
    }
    text.value = proposal.text
  }

  /** 編集かまとめをやめる (未保存の本文は捨てる。確かめは部品が先に出す) */
  function cancel() {
    draft.value = null
    text.value = ''
    error.value = null
  }

  /** 覚えた bases で edit を 1 回出し、閲覧に戻る。失敗したら理由を出し、編集欄を残す */
  async function save() {
    const current = view.value
    const editing = draft.value
    if (!canSave.value || !current || !editing) {
      return
    }
    saving.value = true
    error.value = null
    try {
      await plugins.value.message.operator.edit(
        current.id,
        editing.bases,
        text.value
      )
      if (draft.value === editing) {
        cancel()
      }
    } catch (reason) {
      error.value = reason
    } finally {
      saving.value = false
    }
  }

  function requestDelete() {
    if (canDelete.value && draft.value === null) {
      error.value = null
      confirmingDelete.value = true
    }
  }

  function cancelDelete() {
    confirmingDelete.value = false
  }

  async function confirmDelete() {
    const current = view.value
    if (!current || !confirmingDelete.value) {
      return
    }
    confirmingDelete.value = false
    try {
      await plugins.value.message.operator.delete(current.id)
    } catch (reason) {
      error.value = reason
    }
  }

  return {
    page,
    latest,
    view,
    canEdit,
    canDelete,
    draft: computed(() => draft.value),
    text,
    saving: computed(() => saving.value),
    error: computed(() => error.value),
    confirmingDelete: computed(() => confirmingDelete.value),
    dirty,
    headsChanged,
    deletedWhileEditing,
    editForbidden,
    markersLeft,
    missingVersions,
    canSave,
    startEdit,
    startMerge,
    cancel,
    save,
    requestDelete,
    cancelDelete,
    confirmDelete,
  }
}

export type Note = ReturnType<typeof useNote>
