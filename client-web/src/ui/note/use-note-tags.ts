import { addTagByName } from '@nomie/client-core/plugin/builtin/tag/attach-by-name.ts'
import { toTagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { computed, shallowRef, type Ref } from 'vue'
import { noteUi } from './ui.ts'

/*
 * 1 件の画面のタグの付け外し (change note-tags の Decision 2)。付け外しはその場で operator を呼び、本文の保存を待たない。
 * ログインしていない間と、削除済みの message では操作できない。呼んでいる間は重ねて呼ばず、失敗したら理由を残す。
 * 付けたタグは画面で先に足さず、watch の読み直しで並ぶ
 */

/** 付け外しの対象 (今描いている message の ID・削除済みか・付いているタグ)。message が無ければ null */
export type NoteTagTarget = {
  id: string
  deleted: boolean
  tags: readonly Pick<Tag, 'id' | 'name'>[]
}

/** 1 件の画面の setup で呼ぶ */
export function useNoteTags(target: Ref<NoteTagTarget | null>) {
  const plugins = noteUi.usePlugins()
  const user = noteUi.useCurrentUser()
  /** タグの入力欄の文字列 */
  const tagDraft = shallowRef('')
  const busy = shallowRef(false)
  const error = shallowRef<unknown>(null)

  const canTag = computed(
    () => user.value !== null && target.value !== null && !target.value.deleted
  )

  async function run(action: () => Promise<void>) {
    if (busy.value || !canTag.value) {
      return
    }
    busy.value = true
    error.value = null
    try {
      await action()
    } catch (e) {
      error.value = e
    } finally {
      busy.value = false
    }
  }

  /** 入力欄のタグを付ける。名前が空か既に付いていれば、欄を空にするだけ */
  function add(): Promise<void> {
    const current = target.value
    const input = toTagInput(tagDraft.value)
    if (!current || !input) {
      tagDraft.value = ''
      return Promise.resolve()
    }
    if (current.tags.some(({ name }) => name === input.name)) {
      tagDraft.value = ''
      return Promise.resolve()
    }
    return run(async () => {
      await addTagByName(plugins.value.tag, input, current.id)
      tagDraft.value = ''
    })
  }

  /** 付いているタグを外す */
  function remove(tagId: Tag['id']): Promise<void> {
    const current = target.value
    if (!current) {
      return Promise.resolve()
    }
    return run(async () => {
      await plugins.value.tag.operator.detach(tagId, current.id)
    })
  }

  return {
    canTag,
    tagDraft,
    busy: computed(() => busy.value),
    error: computed(() => error.value),
    add,
    remove,
  }
}
