import {
  toTagInput,
  type TagInput,
} from '@nomie/client-core/plugin/builtin/tag/name.ts'
import { computed, shallowRef } from 'vue'
import { errorLabel } from '../../shell/labels.ts'

/*
 * 投稿欄の手順 (message-timeline の Decision 6、message-tags の Decision 5)。空白だけの本文は送らず、送る間は重ねて送らない。
 * タグは 1 つずつ確定して並べる (空白は区切りにしない)。確定は入力を名前と表示名に変え、名前が空か、同じ名前が並んでいれば足さない。
 * 並んだタグは、手元に同じ名前のタグがあればその表示名で出す (投稿した後に timeline に出る表示名と揃える)。
 * 送るときは打ちかけのタグを先に確定する。送れたら本文とタグを空にし、失敗したら理由を出して残す。送る先 (`send`) は部品が渡す
 */

/** 手元にある同じ名前のタグを引く関数 (無ければ null) */
export type FindTag = (name: string) => Promise<{ displayName: string } | null>

/** 投稿欄の setup で呼ぶ */
export function usePostForm(
  send: (text: string, tags: TagInput[]) => Promise<void>,
  findTag: FindTag
) {
  const text = shallowRef('')
  const tags = shallowRef<readonly TagInput[]>([])
  const tagDraft = shallowRef('')
  const sending = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const canSend = computed(() => !sending.value && text.value.trim() !== '')
  /** 確定の途中のもの (送るときに待つ) */
  let pending: Promise<void> = Promise.resolve()

  const hasTag = (name: string) => tags.value.some((tag) => tag.name === name)

  /** 入力中のタグを確定する。入力欄はすぐに空にし、手元のタグの表示名を引いてから並びに足す */
  function commitTag(): Promise<void> {
    const input = toTagInput(tagDraft.value)
    tagDraft.value = ''
    if (!input || hasTag(input.name)) {
      return pending
    }
    const committed = pending.then(async () => {
      const local = await findTag(input.name).catch(() => null)
      if (hasTag(input.name)) {
        return
      }
      tags.value = [
        ...tags.value,
        local ? { ...input, displayName: local.displayName } : input,
      ]
    })
    pending = committed
    return committed
  }

  /** 並んだタグを外す */
  function removeTag(name: string) {
    tags.value = tags.value.filter((tag) => tag.name !== name)
  }

  async function submit() {
    if (!canSend.value) {
      return
    }
    sending.value = true
    error.value = null
    try {
      await commitTag()
      await send(text.value, [...tags.value])
      text.value = ''
      tags.value = []
      tagDraft.value = ''
    } catch (e) {
      error.value = errorLabel(e)
    } finally {
      sending.value = false
    }
  }

  return {
    /** 本文 (送る間は部品が書き換えられないようにする) */
    text,
    /** 確定したタグの並び */
    tags: computed(() => tags.value),
    /** タグの入力欄の文字列 */
    tagDraft,
    sending: computed(() => sending.value),
    error: computed(() => error.value),
    canSend,
    commitTag,
    removeTag,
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
export function isCommitTagKey(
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
