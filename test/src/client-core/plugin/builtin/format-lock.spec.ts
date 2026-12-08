import { isDeepStrictEqual } from 'node:util'
import { describe, expect, test } from 'vitest'
import {
  builtinIndexDefs,
  builtinPluginDefs,
} from '@nomie/client-core/plugin/builtin/index.ts'
import { describePluginFormat } from '@nomie/client-core/plugin-format.ts'
import {
  builtinPluginDir,
  checkLockedPlugins,
  checkPluginFormat,
  describeViolation,
  readPluginFormatLocks,
  updatePluginLock,
  writePluginFormatLock,
} from '../../../helper/format-lock.ts'

// 形式の固定 (m2)。通常の実行は固定ファイルを読んで比べるだけで、
// `UPDATE_FORMAT=1` のときだけ、固定されていない (type, 版) の追加・固定ファイルの作成・テーブル定義の上書きを書く
const update = process.env['UPDATE_FORMAT'] === '1'

const locks = await readPluginFormatLocks(builtinPluginDir)

// プラグインと索引の提供者の定義 (名前 -> 定義)。どちらも固定ファイルを持つ
const builtinDefs: {
  [name in string]: Parameters<typeof describePluginFormat>[0]
} = { ...builtinPluginDefs, ...builtinIndexDefs }

describe('ビルトインのプラグインの形式の固定', () => {
  test.each(Object.keys(builtinDefs))('%s', async (name) => {
    // 定義のデータ (schema と table) から直接読むので、読み込まない
    const current = describePluginFormat(builtinDefs[name]!)
    let lock = locks.get(name)
    if (update) {
      const updated = updatePluginLock(current, lock)
      if (!isDeepStrictEqual(updated, lock)) {
        await writePluginFormatLock(builtinPluginDir, name, updated)
        lock = updated
      }
    }

    expect(
      checkPluginFormat(name, current, lock).map(describeViolation)
    ).toEqual([])
  })

  test('tag の固定ファイルは attach / detach / saveTag の版 1 と 4 つのテーブルを持つ', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    expect(Object.keys(tag?.bodies ?? {}).sort()).toEqual([
      'attach',
      'detach',
      'saveTag',
    ])
    for (const type of ['attach', 'detach', 'saveTag']) {
      expect(Object.keys(tag?.bodies[type] ?? {})).toEqual(['1'])
    }
    expect(Object.keys(tag?.tables ?? {}).sort()).toEqual([
      'tag_aliases',
      'tag_records',
      'tag_relations',
      'tags',
    ])
  })

  test('tag の固定ファイルの tag_records は id 列を持たず、record_id と tag_id を主キーの列にする', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    const columns = (
      tag?.tables['tag_records'] as {
        columns: { [name in string]: { primary: boolean; notNull: boolean } }
      }
    ).columns
    expect(Object.keys(columns).sort()).toEqual([
      'attached',
      'lamport',
      'operation_id',
      'record_id',
      'tag_id',
    ])
    expect(
      Object.entries(columns)
        .filter(([, { primary }]) => primary)
        .map(([name]) => name)
        .sort()
    ).toEqual(['record_id', 'tag_id'])
  })

  test('searchable の固定ファイルは body を持たず、source と id を主キーの列にした searchable_records を持つ', async () => {
    const searchable = (await readPluginFormatLocks(builtinPluginDir)).get(
      'searchable'
    )
    expect(searchable?.bodies).toStrictEqual({})
    expect(Object.keys(searchable?.tables ?? {})).toEqual([
      'searchable_records',
    ])
    const columns = (
      searchable?.tables['searchable_records'] as {
        columns: { [name in string]: { primary: boolean; notNull: boolean } }
      }
    ).columns
    expect(columns['source']).toMatchObject({ primary: true, notNull: true })
    expect(
      Object.entries(columns)
        .filter(([, { primary }]) => primary)
        .map(([name]) => name)
        .sort()
    ).toEqual(['id', 'source'])
  })

  test('tag の固定ファイルの tag_records は、record_id を外部キーにしない', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    const columns = (
      tag?.tables['tag_records'] as {
        columns: { [name in string]: { references: string | null } }
      }
    ).columns
    expect(columns['record_id']?.references).toBeNull()
    expect(columns['tag_id']?.references).toBe('tags.id')
  })

  test('message の固定ファイルは post / edit / delete の版 1 と 3 つのテーブルを持ち、message_version_bases.base_id を外部キーにしない', async () => {
    const message = (await readPluginFormatLocks(builtinPluginDir)).get(
      'message'
    )
    expect(Object.keys(message?.bodies ?? {}).sort()).toEqual([
      'delete',
      'edit',
      'post',
    ])
    for (const type of ['delete', 'edit', 'post']) {
      expect(Object.keys(message?.bodies[type] ?? {})).toEqual(['1'])
    }
    expect(Object.keys(message?.tables ?? {}).sort()).toEqual([
      'message_version_bases',
      'message_versions',
      'messages',
    ])
    const columns = (
      message?.tables['message_version_bases'] as {
        columns: {
          [name in string]: { primary: boolean; references: string | null }
        }
      }
    ).columns
    expect(columns['base_id']?.references).toBeNull()
    expect(columns['message_id']?.references).toBe('messages.id')
    expect(columns['version_id']?.references).toBe('message_versions.id')
    expect(
      Object.entries(columns)
        .filter(([, { primary }]) => primary)
        .map(([name]) => name)
        .sort()
    ).toEqual(['base_id', 'message_id', 'version_id'])
  })

  test('user の固定ファイルは register / rename の版 1 と users を持ち、handle を主キーにして、変更の 3 列を nullable にする', async () => {
    const user = (await readPluginFormatLocks(builtinPluginDir)).get('user')
    expect(Object.keys(user?.bodies ?? {}).sort()).toEqual([
      'register',
      'rename',
    ])
    for (const type of ['register', 'rename']) {
      expect(Object.keys(user?.bodies[type] ?? {})).toEqual(['1'])
    }
    expect(Object.keys(user?.tables ?? {})).toEqual(['users'])
    const columns = (
      user?.tables['users'] as {
        columns: { [name in string]: { primary: boolean; notNull: boolean } }
      }
    ).columns
    expect(Object.keys(columns).sort()).toEqual([
      'handle',
      'register_lamport',
      'register_operation_id',
      'registered_name',
      'rename_lamport',
      'rename_operation_id',
      'renamed_name',
    ])
    expect(
      Object.entries(columns)
        .filter(([, { primary }]) => primary)
        .map(([name]) => name)
    ).toEqual(['handle'])
    expect(
      Object.entries(columns)
        .filter(([, { notNull }]) => !notNull)
        .map(([name]) => name)
        .sort()
    ).toEqual(['rename_lamport', 'rename_operation_id', 'renamed_name'])
  })

  test('固定ファイルのあるプラグインと索引の提供者は、ビルトインの一覧にある', () => {
    expect(
      checkLockedPlugins(Object.keys(builtinDefs), [...locks.keys()]).map(
        describeViolation
      )
    ).toEqual([])
  })
})
