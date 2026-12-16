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

/**
 * tag の固定ファイルの tag_records (id 列を持たず、主キーは (record_id, tag_id)、外部キーは tag_id だけ)。
 * タグでの検索のため (tag_id, record_id) の索引を持つ
 */
const tagRecordsFormat = {
  types: {
    attached: 'boolean',
    lamport: 'integer',
    operation_id: 'string',
    record_id: 'string',
    tag_id: 'string',
  },
  sql: [
    'CREATE TABLE "t"("attached" INTEGER NOT NULL CHECK("attached" IN(0,1)),"lamport" INTEGER NOT NULL,"operation_id" TEXT NOT NULL,"record_id" TEXT NOT NULL,"tag_id" TEXT NOT NULL,PRIMARY KEY("record_id","tag_id"),FOREIGN KEY("tag_id")REFERENCES "tags"("id"))STRICT',
    'CREATE INDEX "t(tag_id,record_id)" ON "t"("tag_id","record_id")',
  ],
}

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

  test('tag の固定ファイルは attach / detach / initDisplayName / rename / saveTag の版 1 と 4 つのテーブルを持ち、tags は表示名の 6 列を nullable で持つ', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    const types = ['attach', 'detach', 'initDisplayName', 'rename', 'saveTag']
    expect(Object.keys(tag?.bodies ?? {}).sort()).toEqual(types)
    for (const type of types) {
      expect(Object.keys(tag?.bodies[type] ?? {})).toEqual(['1'])
    }
    for (const type of ['initDisplayName', 'rename']) {
      expect(tag?.bodies[type]).toStrictEqual({
        '1': {
          kind: 'object',
          entries: {
            displayName: { kind: 'string' },
            tagId: { kind: 'string' },
          },
        },
      })
    }
    expect(Object.keys(tag?.tables ?? {}).sort()).toEqual([
      'tag_aliases',
      'tag_records',
      'tag_relations',
      'tags',
    ])
    const tagsSql = JSON.stringify(tag?.tables['tags'])
    for (const column of [
      'initial_display_name',
      'initial_lamport',
      'initial_operation_id',
      'renamed_name',
      'rename_lamport',
      'rename_operation_id',
    ]) {
      expect(tagsSql).toMatch(
        new RegExp(`\\\\"${column}\\\\" (TEXT|INTEGER)[,)]`)
      )
    }
    // 名前に一意の制約は置かない (upsert が黙って行を置き換えるので、守りは saveTag の consumer の検査)
    expect(tagsSql).not.toMatch(/UNIQUE/)
  })

  test('tag の固定ファイルの tag_records は id 列を持たず、record_id と tag_id を主キーの列にする', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    expect(tag?.tables['tag_records']).toStrictEqual(tagRecordsFormat)
  })

  test('searchable の固定ファイルは body を持たず、source と id を主キーの列にし、検索の並びの索引を持つ searchable_records を持つ', async () => {
    const searchable = (await readPluginFormatLocks(builtinPluginDir)).get(
      'searchable'
    )
    expect(searchable?.bodies).toStrictEqual({})
    expect(searchable?.tables).toStrictEqual({
      searchable_records: {
        types: {
          created_at: 'integer',
          id: 'string',
          source: 'string',
          type: 'string',
        },
        sql: [
          'CREATE TABLE "t"("created_at" INTEGER NOT NULL,"id" TEXT NOT NULL,"source" TEXT NOT NULL,"type" TEXT NOT NULL,PRIMARY KEY("source","id"))STRICT',
          'CREATE INDEX "t(created_at,id,source)" ON "t"("created_at","id","source")',
          'CREATE INDEX "t(type,created_at,id,source)" ON "t"("type","created_at","id","source")',
        ],
      },
    })
  })

  test('tag の固定ファイルの tag_records は、record_id を外部キーにしない', async () => {
    const tag = (await readPluginFormatLocks(builtinPluginDir)).get('tag')
    // 外部キーは tag_id だけ
    expect(tag?.tables['tag_records']).toStrictEqual(tagRecordsFormat)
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
    // 外部キーは message_id と version_id だけ
    expect(message?.tables['message_version_bases']).toStrictEqual({
      types: {
        base_id: 'string',
        message_id: 'string',
        version_id: 'string',
      },
      sql: [
        'CREATE TABLE "t"("base_id" TEXT NOT NULL,"message_id" TEXT NOT NULL,"version_id" TEXT NOT NULL,PRIMARY KEY("message_id","base_id","version_id"),FOREIGN KEY("message_id")REFERENCES "messages"("id"),FOREIGN KEY("version_id")REFERENCES "message_versions"("id"))STRICT',
      ],
    })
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
    // 変更の 3 列 (rename_lamport・rename_operation_id・renamed_name) だけが NOT NULL でない
    expect(user?.tables).toStrictEqual({
      users: {
        types: {
          handle: 'string',
          register_lamport: 'integer',
          register_operation_id: 'string',
          registered_name: 'string',
          rename_lamport: 'integer',
          rename_operation_id: 'string',
          renamed_name: 'string',
        },
        sql: [
          'CREATE TABLE "t"("handle" TEXT PRIMARY KEY NOT NULL,"register_lamport" INTEGER NOT NULL,"register_operation_id" TEXT NOT NULL,"registered_name" TEXT NOT NULL,"rename_lamport" INTEGER,"rename_operation_id" TEXT,"renamed_name" TEXT)STRICT',
        ],
      },
    })
  })

  test('固定ファイルのあるプラグインと索引の提供者は、ビルトインの一覧にある', () => {
    expect(
      checkLockedPlugins(Object.keys(builtinDefs), [...locks.keys()]).map(
        describeViolation
      )
    ).toEqual([])
  })
})
