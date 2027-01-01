import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { computed, shallowRef } from 'vue'
import { errorLabel } from '../../shell/labels.ts'
import { useTagList, type FindTag } from './use-tag-list.ts'

export type { FindTag } from './use-tag-list.ts'

/*
 * 投稿欄の手順 (message-timeline の Decision 6、message-tags の Decision 5、change channels の Decision 9)。空白だけの本文は送らず、送る間は重ねて送らない。
 * タグの並びの入力は useTagList。並びは初期値 (`initialTags`。チャンネルの画面ではチャンネルのタグ、timeline の画面では空) から始める。
 * 送るときは打ちかけのタグを先に確定する。送れたら本文を空にしてタグの並びを初期値に戻し、失敗したら理由を出して残す。送る先 (`send`) は部品が渡す
 */

/** 投稿欄の setup で呼ぶ。`initialTags` は開いたときと送れた後に読む */
export function usePostForm(
  send: (text: string, tags: TagInput[]) => Promise<void>,
  findTag: FindTag,
  initialTags: () => readonly TagInput[]
) {
  const text = shallowRef('')
  const tagList = useTagList(findTag)
  const sending = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const canSend = computed(() => !sending.value && text.value.trim() !== '')
  void tagList.reset(initialTags())

  async function submit() {
    if (!canSend.value) {
      return
    }
    sending.value = true
    error.value = null
    try {
      await tagList.commit()
      await send(text.value, [...tagList.tags.value])
      text.value = ''
      await tagList.reset(initialTags())
    } catch (e) {
      error.value = errorLabel(e)
    } finally {
      sending.value = false
    }
  }

  return {
    /** 本文 (送る間は部品が書き換えられないようにする) */
    text,
    /** タグの並びの入力 */
    tagList,
    sending: computed(() => sending.value),
    error: computed(() => error.value),
    canSend,
    submit,
  }
}

/** 変換中の鍵か (`isComposing`。Safari は変換の確定の Enter を `isComposing` の偽で送ることがあるので、keyCode 229 も変換中とする) */
function isComposingKey(
  event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>
): boolean {
  return event.isComposing || event.keyCode === 229
}

/** 送る鍵の組み合わせか (Ctrl+Enter か Cmd+Enter。文字の変換中は送らない) */
export function isSendKey(
  event: Pick<
    KeyboardEvent,
    'key' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'keyCode'
  >
): boolean {
  return (
    event.key === 'Enter' &&
    (event.ctrlKey || event.metaKey) &&
    !isComposingKey(event)
  )
}

/** タグを確定する鍵か (Ctrl も Cmd も押さない Enter。文字の変換中は確定しない) */
export function isCommitKey(
  event: Pick<
    KeyboardEvent,
    'key' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'keyCode'
  >
): boolean {
  return (
    event.key === 'Enter' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !isComposingKey(event)
  )
}
