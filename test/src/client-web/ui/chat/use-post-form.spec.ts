import type { TagInput } from '@nomie/client-core/plugin/builtin/tag/name.ts'
import {
  isCommitKey,
  isSendKey,
  usePostForm,
  type FindTag,
} from '@nomie/client-web/src/ui/chat/use-post-form.ts'
import { describe, expect, test, vi } from 'vitest'

const names = (tags: readonly TagInput[]) =>
  tags.map(({ name, displayName }) => `${name}/${displayName}`)

/** 手元にタグが無い */
const noTag: FindTag = () => Promise.resolve(null)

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
    const form = usePostForm(send, noTag, () => [])
    expect(form.canSend.value).toBe(false)
    form.text.value = ' \n\t'
    expect(form.canSend.value).toBe(false)
    await form.submit()
    expect(send).not.toHaveBeenCalled()
  })

  test('送る間は重ねて送らず、送れたら本文を空にする', async () => {
    const pending = deferred()
    const send = vi.fn(() => pending.promise)
    const form = usePostForm(send, noTag, () => [])
    form.text.value = 'hello\nworld'
    expect(form.canSend.value).toBe(true)

    const submitting = form.submit()
    expect(form.sending.value).toBe(true)
    expect(form.canSend.value).toBe(false)
    await form.submit()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('hello\nworld', [])

    pending.resolve()
    await submitting
    expect(form.sending.value).toBe(false)
    expect(form.text.value).toBe('')
    expect(form.error.value).toBeNull()
  })

  test('失敗したら理由を出して本文を残し、次に送るときに理由を消す', async () => {
    const pending = deferred()
    const send = vi
      .fn<(text: string, tags: TagInput[]) => Promise<void>>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce()
    const form = usePostForm(send, noTag, () => [])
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

describe('投稿欄のタグ (usePostForm)', () => {
  test('確定すると、# を除いて名前と表示名に変えて並べ、入力欄を空にする。同じ名前と空になるものは足さない', async () => {
    const form = usePostForm(
      () => Promise.resolve(),
      noTag,
      () => []
    )

    for (const input of ['#ToDo', '買い物　リスト', 'todo', '#\u200b', ' ']) {
      form.tagList.draft.value = input
      await form.tagList.commit()
      expect(form.tagList.draft.value).toBe('')
    }

    expect(names(form.tagList.tags.value)).toEqual([
      'todo/ToDo',
      '買い物-リスト/買い物 リスト',
    ])
  })

  test('手元に同じ名前のタグがあれば、その表示名で並べる', async () => {
    const findTag = vi.fn<FindTag>((name) =>
      Promise.resolve(name === 'todo' ? { displayName: 'Todo' } : null)
    )
    const form = usePostForm(
      () => Promise.resolve(),
      findTag,
      () => []
    )

    form.tagList.draft.value = 'ToDo'
    await form.tagList.commit()
    form.tagList.draft.value = 'Work'
    await form.tagList.commit()

    expect(findTag).toHaveBeenCalledWith('todo')
    expect(names(form.tagList.tags.value)).toEqual(['todo/Todo', 'work/Work'])
  })

  test('続けて確定しても、打った順に並び、同じ名前は 1 つだけ', async () => {
    const lookups = [deferred(), deferred()]
    let call = 0
    const form = usePostForm(
      () => Promise.resolve(),
      () => (lookups[call++]?.promise ?? Promise.resolve()).then(() => null),
      () => []
    )

    form.tagList.draft.value = 'a'
    const first = form.tagList.commit()
    form.tagList.draft.value = 'b'
    const second = form.tagList.commit()
    form.tagList.draft.value = 'A'
    const third = form.tagList.commit()
    lookups[1]!.resolve()
    lookups[0]!.resolve()
    await Promise.all([first, second, third])

    expect(names(form.tagList.tags.value)).toEqual(['a/a', 'b/b'])
  })

  test('外すと並びから除く', async () => {
    const form = usePostForm(
      () => Promise.resolve(),
      noTag,
      () => []
    )
    form.tagList.draft.value = 'a'
    await form.tagList.commit()
    form.tagList.draft.value = 'b'
    await form.tagList.commit()

    form.tagList.remove('a')

    expect(names(form.tagList.tags.value)).toEqual(['b/b'])
  })

  test('送るときは打ちかけのタグを確定してから送り、送れたら本文・タグ・入力欄を空にする', async () => {
    const send = vi.fn(() => Promise.resolve())
    const form = usePostForm(send, noTag, () => [])
    form.text.value = 'hello'
    form.tagList.draft.value = 'ToDo'
    await form.tagList.commit()
    form.tagList.draft.value = '仕事'

    await form.submit()

    expect(send).toHaveBeenCalledWith('hello', [
      { name: 'todo', displayName: 'ToDo' },
      { name: '仕事', displayName: '仕事' },
    ])
    expect(form.text.value).toBe('')
    expect(form.tagList.tags.value).toEqual([])
    expect(form.tagList.draft.value).toBe('')
  })

  test('失敗したら、本文とタグの並びを残す', async () => {
    const send = vi
      .fn<(text: string, tags: TagInput[]) => Promise<void>>()
      .mockRejectedValueOnce(new TypeError('boom'))
    const form = usePostForm(send, noTag, () => [])
    form.text.value = 'hello'
    form.tagList.draft.value = 'todo'

    await form.submit()

    expect(form.error.value).toBe('TypeError: boom')
    expect(form.text.value).toBe('hello')
    expect(names(form.tagList.tags.value)).toEqual(['todo/todo'])
  })
})

describe('投稿欄のタグの初期値 (usePostForm)', () => {
  test('並びは初期値 (名前の重なりは前のもの。手元のタグがあればその表示名) から始まり、送れた後は初期値に戻る。初期値は送った後に読み直す', async () => {
    const findTag: FindTag = (name) =>
      Promise.resolve(name === 'a' ? { displayName: 'Local A' } : null)
    let initial: TagInput[] = [
      { name: 'a', displayName: 'A' },
      { name: 'b', displayName: 'B' },
      { name: 'a', displayName: 'AA' },
    ]
    const send = vi.fn(() => Promise.resolve())
    const form = usePostForm(send, findTag, () => initial)
    await vi.waitFor(() =>
      expect(names(form.tagList.tags.value)).toEqual(['a/Local A', 'b/B'])
    )

    form.tagList.remove('a')
    form.tagList.draft.value = 'c'
    form.text.value = 'hello'
    initial = [{ name: 'd', displayName: 'D' }]
    await form.submit()

    expect(send).toHaveBeenCalledWith('hello', [
      { name: 'b', displayName: 'B' },
      { name: 'c', displayName: 'c' },
    ])
    expect(names(form.tagList.tags.value)).toEqual(['d/D'])
    expect(form.tagList.touched.value).toBe(false)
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

describe('タグを確定する鍵 (isCommitKey)', () => {
  function key(init: Partial<Parameters<typeof isCommitKey>[0]>) {
    return {
      key: 'Enter',
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      keyCode: 13,
      ...init,
    }
  }

  test('Enter だけで確定し、Ctrl か Cmd との組み合わせ (送る) と変換中は確定しない', () => {
    expect(isCommitKey(key({}))).toBe(true)
    expect(isCommitKey(key({ ctrlKey: true }))).toBe(false)
    expect(isCommitKey(key({ metaKey: true }))).toBe(false)
    expect(isCommitKey(key({ key: 'a' }))).toBe(false)
    expect(isCommitKey(key({ isComposing: true }))).toBe(false)
    expect(isCommitKey(key({ keyCode: 229 }))).toBe(false)
  })
})
