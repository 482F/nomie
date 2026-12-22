import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { compareOperations } from '@nomie/client-core/operation-order.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  checkConvergence,
  checkSnapshotPlugins,
  convergenceSnapshotFile,
  describeViolation,
  type ConvergenceSnapshot,
  type Fixture,
} from '../../../helper/convergence.ts'
import { builtinPluginDir } from '../../../helper/format-lock.ts'
import { builtinFixtures } from './fixture/index.ts'

// 収束のテスト。通常の実行は収束の固定ファイルを読んで比べるだけで、
// `UPDATE_FORMAT=1` のときだけ、古い固定ファイルと無い固定ファイルを書く (形式の固定と同じ更新用の実行)
const update = process.env['UPDATE_FORMAT'] === '1'

const fixtures: { [name in string]?: Fixture<any> } = builtinFixtures

describe('ビルトインのプラグインの収束のテスト', () => {
  test.each(Object.keys(builtinPluginDefs))('%s', async (name) => {
    const fixture = fixtures[name]
    expect(
      fixture,
      `${name} の fixture が無い (test/src/client-core/plugin/builtin/fixture/)`
    ).toBeDefined()

    const violations = await checkConvergence(name, fixture!, {
      snapshot: { dir: builtinPluginDir, update },
    })

    expect(violations.map(describeViolation)).toEqual([])
  })

  test('fixture の一覧は、ビルトインのプラグインの一覧と同じ名前を持つ', () => {
    expect(Object.keys(builtinFixtures).sort()).toEqual(
      Object.keys(builtinPluginDefs).sort()
    )
  })

  test('収束の固定ファイルのあるプラグインは、ビルトインのプラグインの一覧にある', async () => {
    expect(
      (
        await checkSnapshotPlugins(
          Object.keys(builtinPluginDefs),
          builtinPluginDir
        )
      ).map(describeViolation)
    ).toEqual([])
  })

  test('tag の固定ファイルは、tag の 5 つの type の operation と、tags・tag_records・元が tag の searchable_records の行を持つ', async () => {
    const snapshot = JSON.parse(
      await readFile(
        join(builtinPluginDir, 'tag', convergenceSnapshotFile),
        'utf8'
      )
    ) as ConvergenceSnapshot

    expect(new Set(snapshot.operations.map(({ type }) => type))).toEqual(
      new Set(['saveTag', 'attach', 'detach', 'initDisplayName', 'rename'])
    )
    // 偽造した (ID と名前の合わない) saveTag と (規則に合わない表示名の) rename だけが ignored で、残りは applied
    type TagBody = { tagId: string; name: string; color: string }
    type DisplayNameBody = { tagId: string; displayName: string }
    const isForged = ({ type, body }: { type: string; body: unknown }) =>
      (type === 'saveTag' &&
        (body as TagBody).tagId !== `tag:${(body as TagBody).name}`) ||
      (type === 'rename' &&
        (body as DisplayNameBody).displayName.startsWith('#'))
    for (const operation of snapshot.operations) {
      expect({ plugin: operation.plugin, status: operation.status }).toEqual({
        plugin: 'tag',
        status: isForged(operation) ? 'ignored' : 'applied',
      })
    }
    expect(
      snapshot.operations.filter(({ status }) => status === 'ignored')
    ).toHaveLength(2)
    const applied = snapshot.operations.filter(
      ({ status }) => status === 'applied'
    )
    expect(Object.keys(snapshot.rows).sort()).toEqual([
      'searchable_records',
      'tag_aliases',
      'tag_records',
      'tag_relations',
      'tags',
    ])
    // 同じタグ ID の saveTag が重なっても、タグは (lamport, id) が前の saveTag のとおり
    const saves = applied
      .filter(({ type }) => type === 'saveTag')
      .toSorted(compareOperations)
    const firstSaves = new Map<string, (typeof saves)[number]>()
    for (const save of saves) {
      const { tagId } = save.body as TagBody
      if (!firstSaves.has(tagId)) firstSaves.set(tagId, save)
    }
    expect(saves.length).toBeGreaterThan(firstSaves.size)
    expect(snapshot.rows['tags']).toEqual(
      expect.arrayContaining(
        [...firstSaves.values()].map((save) => {
          const { tagId, name, color } = save.body as TagBody
          return expect.objectContaining({
            id: tagId,
            name,
            color,
            operationId: save.id,
            lamport: save.lamport,
          })
        })
      )
    )
    expect(snapshot.rows['tags']).toHaveLength(2)
    expect(snapshot.rows['searchable_records']).toEqual([
      expect.objectContaining({ source: 'tag', type: 'tags' }),
      expect.objectContaining({ source: 'tag', type: 'tags' }),
    ])
    // 表示名: 変更 (rename) は (lamport, id) が最も後のもの、最初の表示名 (initDisplayName) は最も前のもの
    const displayNameOf = (
      type: string,
      tagId: string,
      pick: 'first' | 'last'
    ) =>
      applied
        .filter(
          (operation) =>
            operation.type === type &&
            (operation.body as DisplayNameBody).tagId === tagId
        )
        .toSorted(compareOperations)
        .at(pick === 'first' ? 0 : -1)
    for (const row of snapshot.rows['tags']! as {
      id: string
      initialDisplayName: string | null
      renamedName: string | null
    }[]) {
      const init = displayNameOf('initDisplayName', row.id, 'first')
      const rename = displayNameOf('rename', row.id, 'last')
      expect({
        initialDisplayName: row.initialDisplayName,
        renamedName: row.renamedName,
      }).toEqual({
        initialDisplayName:
          (init?.body as DisplayNameBody | undefined)?.displayName ?? null,
        renamedName:
          (rename?.body as DisplayNameBody | undefined)?.displayName ?? null,
      })
    }
    // todo は 2 つの端末の最初の表示名と、2 つの変更と、それより後の最初の表示名を持つ
    expect(
      applied.filter(
        ({ type, body }) =>
          type !== 'saveTag' &&
          (body as { tagId: string }).tagId === 'tag:todo' &&
          (type === 'rename' || type === 'initDisplayName')
      )
    ).toHaveLength(5)

    // (タグ, record) の組ごとに、(lamport, id) が最も後の operation の付け外しになっている
    type Body = { tagId: string; recordId: string }
    const toggles = snapshot.operations.filter(
      ({ type }) => type === 'attach' || type === 'detach'
    )
    const pairs = new Map<string, typeof toggles>()
    for (const toggle of toggles) {
      const { tagId, recordId } = toggle.body as Body
      const key = `${recordId} ${tagId}`
      pairs.set(key, [...(pairs.get(key) ?? []), toggle])
    }
    expect(snapshot.rows['tag_records']).toHaveLength(pairs.size)
    for (const row of snapshot.rows['tag_records']!) {
      const { tagId, recordId, attached, operationId } = row as Body & {
        attached: boolean
        operationId: string
      }
      const last = pairs
        .get(`${recordId} ${tagId}`)!
        .toSorted(compareOperations)
        .at(-1)!
      expect({ attached, operationId }).toEqual({
        attached: last.type === 'attach',
        operationId: last.id,
      })
    }
  })

  test('message の固定ファイルは、message の 3 つの type の operation と、messages・message_versions・message_version_bases・元が message の searchable_records と text_records の行を持つ', async () => {
    const snapshot = JSON.parse(
      await readFile(
        join(builtinPluginDir, 'message', convergenceSnapshotFile),
        'utf8'
      )
    ) as ConvergenceSnapshot

    expect(new Set(snapshot.operations.map(({ type }) => type))).toEqual(
      new Set(['post', 'edit', 'delete'])
    )
    // 投稿者でないユーザが作ったことにした edit と delete (forge) だけが ignored で、残りは applied。
    // 既にある ID での mallory の post は、前の post が残るので applied でも何も変えない
    for (const { plugin, type, status, user } of snapshot.operations) {
      expect({ plugin, status }).toEqual({
        plugin: 'message',
        status: user === 'mallory' && type !== 'post' ? 'ignored' : 'applied',
      })
    }
    const forgedPosts = snapshot.operations.filter(
      ({ type, user }) => type === 'post' && user === 'mallory'
    )
    expect(forgedPosts).toHaveLength(1)
    const ignored = snapshot.operations.filter(
      ({ status }) => status === 'ignored'
    )
    expect(new Set(ignored.map(({ type }) => type))).toEqual(
      new Set(['edit', 'delete'])
    )
    expect(Object.keys(snapshot.rows).sort()).toEqual([
      'message_version_bases',
      'message_versions',
      'messages',
      'searchable_records',
      'text_records',
    ])
    // 版は applied の post と edit の operation ごとに 1 つ (ignored の edit と、偽造した post は版を作らない)
    expect(snapshot.rows['message_versions']).toHaveLength(
      snapshot.operations.filter(
        ({ type, status }) => type !== 'delete' && status === 'applied'
      ).length - forgedPosts.length
    )
    // 偽造した post の message は、前の post (bob の post) のとおり bob が投稿者のまま
    const messageIdOf = ({ body }: { body: unknown }) =>
      (body as { messageId: string }).messageId
    const forgedId = messageIdOf(forgedPosts[0]!)
    const original = snapshot.operations.find(
      (operation) =>
        operation.type === 'post' &&
        operation.user === 'bob' &&
        messageIdOf(operation) === forgedId
    )!
    expect(snapshot.rows['messages']).toContainEqual(
      expect.objectContaining({
        id: forgedId,
        author: 'bob',
        postId: original.id,
        postLamport: original.lamport,
      })
    )
    // 削除した message は検索対象から外れ、残りの message だけが元が message の行として残る (ignored の delete は削除しない)
    const messages = snapshot.rows['messages'] as {
      id: string
      deleted: boolean
    }[]
    expect(messages.filter(({ deleted }) => deleted)).toHaveLength(1)
    expect(snapshot.rows['searchable_records']).toEqual(
      messages
        .filter(({ deleted }) => !deleted)
        .map(({ id }) =>
          expect.objectContaining({ id, source: 'message', type: 'messages' })
        )
    )
    // 本文の索引は、削除していない message (bob の message) だけが持ち、本文は表示する版 (bob の edit。mallory の edit は ignored) の本文
    expect(snapshot.rows['text_records']).toEqual([
      expect.objectContaining({
        id: forgedId,
        source: 'message',
        text: 'edited by bob',
      }),
    ])
  })

  test('user の固定ファイルは、user の 2 つの type の operation と users の行を持ち、alice の表示名は後の方の rename の表示名', async () => {
    const snapshot = JSON.parse(
      await readFile(
        join(builtinPluginDir, 'user', convergenceSnapshotFile),
        'utf8'
      )
    ) as ConvergenceSnapshot

    expect(new Set(snapshot.operations.map(({ type }) => type))).toEqual(
      new Set(['register', 'rename'])
    )
    // 本人でないユーザが作ったことにした operation (forge) だけが ignored で、残りは applied
    const forgedUsers = new Set<string | null>(['mallory', 'Mallory'])
    for (const { plugin, status, user } of snapshot.operations) {
      expect({ plugin, status }).toEqual({
        plugin: 'user',
        status: forgedUsers.has(user) ? 'ignored' : 'applied',
      })
    }
    expect(
      snapshot.operations.filter(({ status }) => status === 'ignored')
    ).toHaveLength(3)
    expect(Object.keys(snapshot.rows)).toEqual(['users'])
    // ignored の register は行を作らない
    expect(
      (snapshot.rows['users'] as { handle: string }[])
        .map(({ handle }) => handle)
        .sort()
    ).toEqual(['alice', 'bob'])

    // 登録は handle ごとに (lamport, id) が最も先の register、変更は最も後の rename
    type Body = { handle: string; displayName: string }
    const ofAlice = (type: string) =>
      snapshot.operations
        .filter(
          (o) =>
            o.type === type &&
            o.status === 'applied' &&
            (o.body as Body).handle === 'alice'
        )
        .toSorted(compareOperations)
    const registers = ofAlice('register')
    const renames = ofAlice('rename')
    expect(registers.length).toBeGreaterThan(1)
    expect(renames.length).toBeGreaterThan(1)
    const alice = (
      snapshot.rows['users'] as {
        handle: string
        registerOperationId: string
        renamedName: string | null
        renameOperationId: string | null
      }[]
    ).find(({ handle }) => handle === 'alice')
    expect(alice).toMatchObject({
      registerOperationId: registers[0]!.id,
      renamedName: (renames.at(-1)!.body as Body).displayName,
      renameOperationId: renames.at(-1)!.id,
    })
  })
})
