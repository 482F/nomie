import { computed, shallowRef } from 'vue'
import { errorLabel } from '../../shell/labels.ts'

/*
 * 投稿欄の手順 (design の Decision 6)。空白だけの本文は送らず、送る間は重ねて送らない。
 * 送れたら本文を空にし、失敗したら理由を出して本文を残す。送る先 (`send`) は部品が渡す
 */

/** 投稿欄の setup で呼ぶ */
export function usePostForm(send: (text: string) => Promise<void>) {
  const text = shallowRef('')
  const sending = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const canSend = computed(() => !sending.value && text.value.trim() !== '')

  async function submit() {
    if (!canSend.value) {
      return
    }
    sending.value = true
    error.value = null
    try {
      await send(text.value)
      text.value = ''
    } catch (e) {
      error.value = errorLabel(e)
    } finally {
      sending.value = false
    }
  }

  return {
    /** 本文 (送る間は部品が書き換えられないようにする) */
    text,
    sending: computed(() => sending.value),
    error: computed(() => error.value),
    canSend,
    submit,
  }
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
    !event.isComposing &&
    event.keyCode !== 229
  )
}
