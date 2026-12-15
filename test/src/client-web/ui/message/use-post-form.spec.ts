import {
  isSendKey,
  usePostForm,
} from '@nomie/client-web/src/ui/message/use-post-form.ts'
import { describe, expect, test, vi } from 'vitest'

function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('投稿欄の手順 (usePostForm)', () => {
  test('空白だけの本文は送らない', async () => {
    const send = vi.fn(() => Promise.resolve())
    const form = usePostForm(send)
    expect(form.canSend.value).toBe(false)
    form.text.value = ' \n\t'
    expect(form.canSend.value).toBe(false)
    await form.submit()
    expect(send).not.toHaveBeenCalled()
  })

  test('送る間は重ねて送らず、送れたら本文を空にする', async () => {
    const pending = deferred()
    const send = vi.fn(() => pending.promise)
    const form = usePostForm(send)
    form.text.value = 'hello\nworld'
    expect(form.canSend.value).toBe(true)

    const submitting = form.submit()
    expect(form.sending.value).toBe(true)
    expect(form.canSend.value).toBe(false)
    await form.submit()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('hello\nworld')

    pending.resolve()
    await submitting
    expect(form.sending.value).toBe(false)
    expect(form.text.value).toBe('')
    expect(form.error.value).toBeNull()
  })

  test('失敗したら理由を出して本文を残し、次に送るときに理由を消す', async () => {
    const pending = deferred()
    const send = vi
      .fn<(text: string) => Promise<void>>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce()
    const form = usePostForm(send)
    form.text.value = 'hello'

    const submitting = form.submit()
    pending.reject(new TypeError('boom'))
    await submitting
    expect(form.error.value).toBe('TypeError: boom')
    expect(form.text.value).toBe('hello')
    expect(form.sending.value).toBe(false)

    await form.submit()
    expect(form.error.value).toBeNull()
    expect(form.text.value).toBe('')
  })
})

describe('送る鍵 (isSendKey)', () => {
  function key(init: Partial<Parameters<typeof isSendKey>[0]>) {
    return {
      key: 'Enter',
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      keyCode: 13,
      ...init,
    }
  }

  test('Ctrl+Enter か Cmd+Enter で送り、Enter だけや変換中は送らない', () => {
    expect(isSendKey(key({ ctrlKey: true }))).toBe(true)
    expect(isSendKey(key({ metaKey: true }))).toBe(true)
    expect(isSendKey(key({}))).toBe(false)
    expect(isSendKey(key({ key: 'a', ctrlKey: true }))).toBe(false)
    expect(isSendKey(key({ ctrlKey: true, isComposing: true }))).toBe(false)
    expect(isSendKey(key({ ctrlKey: true, keyCode: 229 }))).toBe(false)
  })
})
