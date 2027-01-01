import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { coreFormatVersion } from '@nomie/client-core/core-format.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import type {
  ConnectedTerminal,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { useNote, type Note } from '@nomie/client-web/src/ui/note/use-note.ts'
import { provideWorkspaceId } from '@nomie/client-web/src/workspace/use-workspace.ts'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { defineComponent, h } from 'vue'
import {
  createWorkspace,
  startRelayServer,
  type RelayServer,
} from '../../../helper/c2c.ts'
import { setupTerminal, unreachableSettings } from '../../../helper/terminal.ts'
import { mountComponent } from '../../../helper/vue.ts'

let disposes: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

let server: RelayServer
beforeAll(async () => {
  server = await startRelayServer(48716)
})
afterAll(() => server.close())

async function setup() {
  const setupped = await setupTerminal()
  disposes.push(setupped.dispose)
  return setupped
}

/** 端末の層の項目を開き、その識別子を provide した部品の子で `useNote(messageId)` を呼ぶ */
function mountNote(terminal: ConnectedTerminal, id: string, messageId: string) {
  let note: Note | undefined
  const Child = defineComponent({
    setup() {
      note = useNote(messageId)
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideWorkspaceId(id)
      return () => h(Child)
    },
  })
  const mounted = mountComponent(Parent, { terminal })
  disposes.push(mounted.unmount)
  expect(mounted.errors).toEqual([])
  return note!
}

function messageOf(handle: WorkspaceHandle) {
  const selected = handle.select(builtinPluginDefs)
  if (!selected) {
    throw new Error('the builtin plugins are not loaded')
  }
  return selected.plugins.message
}

async function waitFor(condition: () => boolean, what = 'condition') {
  await vi.waitFor(
    () => {
      if (!condition()) {
        throw new Error(`not yet: ${what}`)
      }
    },
    { timeout: 10000, interval: 10 }
  )
}

async function openLocal() {
  const { terminal } = await setup()
  const { handle } = await terminal.open(
    unreachableSettings(),
    builtinPluginDefs
  )
  return { terminal, handle, message: messageOf(handle) }
}

/** 投稿して、その件を返す */
async function post(handle: WorkspaceHandle, text: string) {
  const message = messageOf(handle)
  await message.operator.post(text, [], null)
  const [view] = await message.core.getTimeline({ limit: 1 })
  return view!
}

describe('1 件の画面の振る舞い (useNote)', () => {
  test('無い ID と空の ID は「無い」。ある件は表示する版とタグを読み、変化で読み直す', async () => {
    const { terminal, handle, message } = await openLocal()
    const missing = mountNote(terminal, handle.id, uuidv7())
    const empty = mountNote(terminal, handle.id, '')
    await waitFor(() => missing.latest.value !== null)
    await waitFor(() => empty.latest.value !== null)
    expect(missing.latest.value).toEqual({ found: false })
    expect(missing.view.value).toBeNull()
    expect(empty.latest.value).toEqual({ found: false })

    await message.operator.post(
      'hello',
      [
        { name: 'b-tag', displayName: 'B' },
        { name: 'a-tag', displayName: 'A' },
      ],
      null
    )
    const [posted] = await message.core.getTimeline({ limit: 1 })
    const note = mountNote(terminal, handle.id, posted!.id)
    await waitFor(() => note.view.value?.text === 'hello')
    const page = note.latest.value
    expect(page?.found && page.tags.map((tag) => tag.name)).toEqual([
      'a-tag',
      'b-tag',
    ])
    expect(page?.found && page.versions).toBeNull()

    await message.operator.edit(posted!.id, posted!.heads, 'edited')
    await waitFor(() => note.view.value?.text === 'edited')
    expect(note.view.value?.edited).toBe(true)
  })

  test('編集・削除は投稿者にだけ許し、ログインしたユーザが替われば求め直す', async () => {
    const { terminal, handle } = await openLocal()
    await handle.login('alice', 'Alice')
    const view = await post(handle, 'by alice')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value && note.canDelete.value, 'alice')

    await handle.login('bob', 'Bob')
    await waitFor(() => !note.canEdit.value && !note.canDelete.value, 'bob')
    note.startEdit()
    expect(note.draft.value).toBeNull()

    await handle.login('alice', 'Alice')
    await waitFor(() => note.canEdit.value, 'alice again')
  })

  test('編集は表示する版を入れて heads を bases に覚え、変えたときだけ保存できる。保存すると版が 1 つ増えて閲覧に戻る', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)

    note.startEdit()
    expect(note.draft.value).toMatchObject({
      kind: 'edit',
      bases: view.heads,
      initial: 'one',
    })
    expect(note.text.value).toBe('one')
    expect(note.canSave.value).toBe(false)
    expect(note.dirty.value).toBe(false)
    // 始めた時点の heads と同じなので知らせない
    expect(note.headsChanged.value).toBe(false)
    // 変えていない本文は保存しない (版は増えない)
    await note.save()
    expect(note.draft.value?.kind).toBe('edit')
    expect(await message.core.getVersions(view.id)).toHaveLength(1)
    // 競合していない件はまとめられない
    note.cancel()
    note.startMerge()
    expect(note.draft.value).toBeNull()
    note.startEdit()

    note.text.value = 'two'
    expect(note.dirty.value).toBe(true)
    expect(note.canSave.value).toBe(true)
    await note.save()
    expect(note.draft.value).toBeNull()
    await waitFor(() => note.view.value?.text === 'two')
    const versions = await message.core.getVersions(view.id)
    expect(versions.map((version) => version.bases)).toEqual([[], view.heads])
  })

  test('保存の間に始め直した編集は、保存が終わっても残す', async () => {
    const { terminal, handle } = await openLocal()
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)
    note.startEdit()
    note.text.value = 'two'
    const saved = note.save()
    note.cancel()
    note.startEdit()
    note.text.value = 'three'
    await saved
    expect(note.draft.value?.kind).toBe('edit')
    expect(note.text.value).toBe('three')
  })

  test('保存が失敗したら理由を出し、編集欄を残す', async () => {
    const { terminal, handle } = await openLocal()
    await handle.login('alice', 'Alice')
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)
    note.startEdit()
    note.text.value = 'two'
    // 出し分けを求め直す前に保存させ、本体の許可の判定で失敗させる
    await handle.login('bob', 'Bob')
    expect(note.canSave.value).toBe(true)
    await note.save()
    expect(note.error.value).toBeInstanceOf(Error)
    expect(note.draft.value?.kind).toBe('edit')
    expect(note.text.value).toBe('two')
    expect(note.saving.value).toBe(false)
    await waitFor(() => note.editForbidden.value)
  })

  test('編集中に他の端末の edit が届いたら、編集欄を書き換えずに知らせ、保存すると競合になる', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)
    note.startEdit()
    note.text.value = 'mine'

    // 他の端末の edit の代わりに、同じ bases の edit を出す
    await message.operator.edit(view.id, view.heads, 'theirs')
    await waitFor(() => note.headsChanged.value)
    expect(note.text.value).toBe('mine')
    expect(note.canSave.value).toBe(true)

    await note.save()
    await waitFor(() => note.view.value?.conflicted === true)
    expect(note.headsChanged.value).toBe(false)
  })

  test('編集中に削除されたら、編集欄を残して保存させない (未保存の変更は残る)', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)
    note.startEdit()
    note.text.value = 'changed'

    await message.operator.delete(view.id)
    await waitFor(() => note.deletedWhileEditing.value)
    expect(note.text.value).toBe('changed')
    expect(note.dirty.value).toBe(true)
    expect(note.canSave.value).toBe(false)
    expect(note.editForbidden.value).toBe(false)
  })

  test('編集中にユーザが替わって編集が許されなくなったら、編集欄を残して保存させない', async () => {
    const { terminal, handle } = await openLocal()
    await handle.login('alice', 'Alice')
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canEdit.value)
    note.startEdit()
    note.text.value = 'changed'

    await handle.login('bob', 'Bob')
    await waitFor(() => note.editForbidden.value)
    expect(note.text.value).toBe('changed')
    expect(note.canSave.value).toBe(false)
  })

  test('別の行の直しの競合は、案のまま保存でき、すべての heads を bases にした edit で競合が消える', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'a\nb\nc')
    await message.operator.edit(view.id, view.heads, 'A\nb\nc')
    await message.operator.edit(view.id, view.heads, 'a\nb\nC')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.view.value?.conflicted === true)
    await waitFor(() => note.canEdit.value)
    const heads = note.view.value!.heads

    note.startMerge()
    expect(note.draft.value).toMatchObject({ kind: 'merge', bases: heads })
    expect(note.text.value).toBe('A\nb\nC')
    expect(note.draft.value?.merge?.heads.map((v) => v.id)).toEqual(heads)
    expect(note.draft.value?.merge?.ancestors.map((v) => v?.id)).toEqual([
      view.versionId,
    ])
    expect(note.markersLeft.value).toBe(false)
    expect(note.canSave.value).toBe(true)

    await note.save()
    await waitFor(() => note.view.value?.conflicted === false)
    expect(note.view.value?.text).toBe('A\nb\nC')
    const versions = await message.core.getVersions(view.id)
    expect([...versions.at(-1)!.bases].sort()).toEqual([...heads].sort())
  })

  test('同じ行の直しの競合は、印の行が 1 つでも残る間は保存できない', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'a')
    await message.operator.edit(view.id, view.heads, 'b')
    await message.operator.edit(view.id, view.heads, 'c')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.view.value?.conflicted === true)
    await waitFor(() => note.canEdit.value)

    note.startMerge()
    expect(note.text.value.split('\n')).toHaveLength(5)
    expect(note.markersLeft.value).toBe(true)
    expect(note.canSave.value).toBe(false)

    // 始めの印の行だけを消しても保存できない
    note.text.value = note.text.value.split('\n').slice(1).join('\n')
    expect(note.canSave.value).toBe(false)

    note.text.value = 'b'
    expect(note.markersLeft.value).toBe(false)
    expect(note.canSave.value).toBe(true)
    await note.save()
    await waitFor(() => note.view.value?.conflicted === false)
    expect(note.view.value?.text).toBe('b')
  })

  test('削除は確かめてから出し、やめれば何も出さない', async () => {
    const { terminal, handle, message } = await openLocal()
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canDelete.value && note.canEdit.value)

    // 編集の間は削除を確かめない
    note.startEdit()
    note.requestDelete()
    expect(note.confirmingDelete.value).toBe(false)
    note.cancel()

    note.requestDelete()
    expect(note.confirmingDelete.value).toBe(true)
    note.cancelDelete()
    expect(note.confirmingDelete.value).toBe(false)
    await note.confirmDelete()
    expect((await message.core.getMessage(view.id))?.deleted).toBe(false)

    note.requestDelete()
    await note.confirmDelete()
    await waitFor(() => note.view.value?.deleted === true)
    expect(note.canEdit.value).toBe(false)
  })

  test('削除が失敗したら理由を出す', async () => {
    const { terminal, handle } = await openLocal()
    await handle.login('alice', 'Alice')
    const view = await post(handle, 'one')
    const note = mountNote(terminal, handle.id, view.id)
    await waitFor(() => note.canDelete.value)
    note.requestDelete()
    // 出し分けを求め直す前に削除させ、本体の許可の判定で失敗させる
    await handle.login('bob', 'Bob')
    await note.confirmDelete()
    expect(note.error.value).toBeInstanceOf(Error)
    expect(note.view.value?.deleted).toBe(false)
  })

  test('後から届いた件を描く。途中の版が届いていなければ知らせ、届くと競合とともに消える', async () => {
    const workspace = createWorkspace(server)
    const messageId = uuidv7()
    const v1 = uuidv7()
    const v2 = uuidv7()
    const v3 = uuidv7()
    const stamped = (
      id: string,
      type: 'post' | 'edit',
      body: StampedOperation['body'],
      actor: string,
      lamport: number
    ): StampedOperation => ({
      id,
      plugin: 'message',
      type,
      version: 1,
      user: null,
      body,
      actor,
      seq: 1,
      lamport,
    })
    // 端末 A の v1、端末 B が v1 を元に v2、端末 C が v2 を元に v3 (別々の actor にして、seq の抜けにしない)
    const post1 = stamped(v1, 'post', { messageId, text: 'one' }, 'A', 1)
    const edit2 = stamped(
      v2,
      'edit',
      { messageId, bases: [v1], text: 'two' },
      'B',
      2
    )
    const edit3 = stamped(
      v3,
      'edit',
      { messageId, bases: [v2], text: 'three' },
      'C',
      3
    )
    const probe = await workspace.joinProbe({
      getPluginNames: () => ({ version: coreFormatVersion, plugins: [] }),
      getOperationsAfter: () => ({
        version: coreFormatVersion,
        operations: [],
        hasMore: false,
      }),
      operate: () => null,
    })
    const { terminal } = await setup()
    const { handle } = await terminal.open(
      workspace.settings,
      builtinPluginDefs
    )
    await vi.waitFor(() => expect(probe.allyIds.size).toBe(1), {
      timeout: 10000,
    })
    const note = mountNote(terminal, handle.id, messageId)
    // まだ届いていない件は「無い」で、届けば描く
    await waitFor(() => note.latest.value !== null, 'read')
    expect(note.latest.value).toEqual({ found: false })
    await probe.senderToSoleAlly().operate({
      version: coreFormatVersion,
      operations: [post1, edit3],
    })
    await waitFor(() => note.view.value?.conflicted === true, 'conflicted')
    expect(note.missingVersions.value).toBe(true)

    await probe.senderToSoleAlly().operate({
      version: coreFormatVersion,
      operations: [edit2],
    })
    await waitFor(() => note.view.value?.conflicted === false, 'resolved')
    expect(note.missingVersions.value).toBe(false)
    expect(note.view.value?.text).toBe('three')
  })
})
