import { describe, expect, test } from 'vitest'
import { schemaTypes, type ObjectSchema } from '@my/util/json/schema.ts'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { createIndexTableDef } from '@nomie/client-core/plugin/definer/index.ts'
import {
  describePluginFormat,
  type PluginFormat,
} from '@nomie/client-core/plugin-format.ts'
import {
  checkCoreFormat,
  checkInternalTablesFormat,
  checkLockedPlugins,
  checkPluginFormat,
  describeCoreFormat,
  describeViolation,
  updateCoreFormatLock,
  updateInternalTablesLock,
  updatePluginLock,
  type InternalTablesLock,
} from './format-lock.ts'

const { string, integer, array, object } = schemaTypes

const items = createTableDef('items', ({ string }) => ({
  name: { type: string(), notNull: true },
}))
const itemsWithCount = createTableDef('items', ({ string, integer }) => ({
  name: { type: string(), notNull: true },
  count: { type: integer() },
}))

function format(
  bodies: { [type in string]: { version: number; body: ObjectSchema } },
  table: { [name in string]: typeof items | typeof itemsWithCount } = {
    items,
  }
): PluginFormat {
  return describePluginFormat({ schema: bodies, table })
}

const v1 = format({
  addItem: { version: 1, body: object({ name: string() }) },
})

describe('形式の検査', () => {
  test('固定した直後は違反が無い', () => {
    const lock = updatePluginLock(v1, undefined)
    expect(lock).toStrictEqual({
      bodies: {
        addItem: {
          1: { kind: 'object', entries: { name: { kind: 'string' } } },
        },
      },
      tables: { items: v1.tables['items'] },
    })
    expect(checkPluginFormat('item', v1, lock)).toStrictEqual([])
  })

  test('固定済みの版の変更', () => {
    const lock = updatePluginLock(v1, undefined)
    const changed = format({
      addItem: { version: 1, body: object({ name: string(), n: integer() }) },
    })
    expect(checkPluginFormat('item', changed, lock)).toStrictEqual([
      { kind: 'changedBody', plugin: 'item', type: 'addItem', version: 1 },
    ])
  })

  test('type の消失と改名', () => {
    const lock = updatePluginLock(v1, undefined)
    const renamed = format({
      createItem: { version: 1, body: object({ name: string() }) },
    })
    expect(checkPluginFormat('item', renamed, lock)).toStrictEqual([
      { kind: 'removedType', plugin: 'item', type: 'addItem' },
      { kind: 'unlockedBody', plugin: 'item', type: 'createItem', version: 1 },
    ])
  })

  test('版の低下', () => {
    const v2 = format({
      addItem: { version: 2, body: object({ name: string(), n: integer() }) },
    })
    const lock = updatePluginLock(v2, updatePluginLock(v1, undefined))
    expect(checkPluginFormat('item', v1, lock)).toStrictEqual([
      {
        kind: 'loweredVersion',
        plugin: 'item',
        type: 'addItem',
        version: 1,
        lockedVersion: 2,
      },
    ])
  })

  test('固定されていない (type, 版)', () => {
    const lock = updatePluginLock(v1, undefined)
    const v2 = format({
      addItem: { version: 2, body: object({ name: string(), n: integer() }) },
    })
    expect(checkPluginFormat('item', v2, lock)).toStrictEqual([
      { kind: 'unlockedBody', plugin: 'item', type: 'addItem', version: 2 },
    ])
  })

  test('テーブル定義の違い', () => {
    const lock = updatePluginLock(v1, undefined)
    const withColumn = format(
      { addItem: { version: 1, body: object({ name: string() }) } },
      { items: itemsWithCount }
    )
    expect(checkPluginFormat('item', withColumn, lock)).toStrictEqual([
      { kind: 'changedTables', plugin: 'item' },
    ])
  })

  test('固定ファイルの無いプラグイン', () => {
    expect(checkPluginFormat('item', v1, undefined)).toStrictEqual([
      { kind: 'missingLockFile', plugin: 'item' },
    ])
  })

  test('固定ファイルの無い索引の提供者', () => {
    const records = createIndexTableDef('records', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    // 索引の提供者は schema を持たない
    const current = describePluginFormat({ table: { records } })
    expect(current.bodies).toStrictEqual({})
    expect(checkPluginFormat('idx', current, undefined)).toStrictEqual([
      { kind: 'missingLockFile', plugin: 'idx' },
    ])
  })

  test('索引の提供者のテーブルに列を足す', () => {
    const records = createIndexTableDef('records', ({ string }) => ({
      id: { type: string(), notNull: true },
    }))
    const recordsWithType = createIndexTableDef('records', ({ string }) => ({
      id: { type: string(), notNull: true },
      type: { type: string(), notNull: true },
    }))
    const lock = updatePluginLock(
      describePluginFormat({ table: { records } }),
      undefined
    )
    expect(lock.bodies).toStrictEqual({})
    expect(
      checkPluginFormat(
        'idx',
        describePluginFormat({ table: { records: recordsWithType } }),
        lock
      )
    ).toStrictEqual([{ kind: 'changedTables', plugin: 'idx' }])
  })

  test('一覧に無いプラグイン', () => {
    expect(checkLockedPlugins(['tag'], ['tag', 'item'])).toStrictEqual([
      { kind: 'unknownPlugin', plugin: 'item' },
    ])
    // プラグインと索引の提供者の名前の和で比べる
    expect(
      checkLockedPlugins(['tag', 'searchable'], ['tag', 'searchable'])
    ).toStrictEqual([])
  })

  test('違反のメッセージは、プラグイン・type・版と直し方を含む', () => {
    expect(
      describeViolation({
        kind: 'changedBody',
        plugin: 'item',
        type: 'addItem',
        version: 1,
      })
    ).toBe(
      'item.addItem の版 1 の body のスキーマが固定と違う。版を上げてから、更新用の実行 (`UPDATE_FORMAT=1 pnpm run test`) をする'
    )
  })
})

describe('固定ファイルの更新', () => {
  test('新しい (type, 版) を加え、古い版も残す', () => {
    const lock = updatePluginLock(v1, undefined)
    const v2 = format({
      addItem: { version: 2, body: object({ name: string(), n: integer() }) },
    })
    const updated = updatePluginLock(v2, lock)
    expect(Object.keys(updated.bodies['addItem']!)).toStrictEqual(['1', '2'])
    expect(updated.bodies['addItem']!['1']).toStrictEqual(
      lock.bodies['addItem']!['1']
    )
    expect(checkPluginFormat('item', v2, updated)).toStrictEqual([])
  })

  test('テーブル定義は今の定義で上書きする', () => {
    const lock = updatePluginLock(v1, undefined)
    const withColumn = format(
      { addItem: { version: 1, body: object({ name: string() }) } },
      { items: itemsWithCount }
    )
    const updated = updatePluginLock(withColumn, lock)
    expect(updated.tables).toStrictEqual(withColumn.tables)
    expect(checkPluginFormat('item', withColumn, updated)).toStrictEqual([])
  })

  test('固定済みの版の変更・type の消失・版の低下は書き換えず、失敗のままにする', () => {
    const v2 = format({
      addItem: { version: 2, body: object({ name: string(), n: integer() }) },
    })
    const lock = updatePluginLock(v2, updatePluginLock(v1, undefined))

    // 固定済みの版の変更
    const changed = format({
      addItem: { version: 2, body: object({ name: string() }) },
    })
    expect(updatePluginLock(changed, lock)).toStrictEqual(lock)
    expect(checkPluginFormat('item', changed, lock)).toHaveLength(1)

    // type の消失 (他の type だけを加える)
    const removed = format({
      other: { version: 1, body: object({}) },
    })
    const updated = updatePluginLock(removed, lock)
    expect(updated.bodies['addItem']).toStrictEqual(lock.bodies['addItem'])
    expect(checkPluginFormat('item', removed, updated)).toStrictEqual([
      { kind: 'removedType', plugin: 'item', type: 'addItem' },
    ])

    // 版の低下
    expect(updatePluginLock(v1, lock)).toStrictEqual(lock)
    expect(checkPluginFormat('item', v1, lock)).toHaveLength(1)
  })

  test('更新は渡した固定を変えない', () => {
    const lock = updatePluginLock(v1, undefined)
    const snapshot = structuredClone(lock)
    updatePluginLock(
      format({ addItem: { version: 2, body: object({ name: string() }) } }),
      lock
    )
    expect(lock).toStrictEqual(snapshot)
  })
})

describe('コアの形式の検査', () => {
  const operation = object({ id: string(), seq: integer() })
  const core1 = describeCoreFormat({
    getPluginNames: { response: object({ plugins: array(string()) }) },
    operate: { request: object({ operations: array(operation) }) },
  })
  // 付帯情報に項目を足したもの
  const core2 = describeCoreFormat({
    getPluginNames: { response: object({ plugins: array(string()) }) },
    operate: {
      request: object({
        operations: array(
          object({ id: string(), seq: integer(), user: string() })
        ),
      }),
    },
  })

  test('メッセージのスキーマを、メソッドと要求か応答かごとに直列化する', () => {
    expect(core1).toStrictEqual({
      getPluginNames: {
        response: {
          kind: 'object',
          entries: { plugins: { kind: 'array', of: { kind: 'string' } } },
        },
      },
      operate: {
        request: {
          kind: 'object',
          entries: {
            operations: {
              kind: 'array',
              of: {
                kind: 'object',
                entries: { id: { kind: 'string' }, seq: { kind: 'integer' } },
              },
            },
          },
        },
      },
    })
  })

  test('固定した直後は違反が無い', () => {
    const lock = updateCoreFormatLock(1, core1, undefined)
    expect(lock).toStrictEqual({ 1: core1 })
    expect(checkCoreFormat(1, core1, lock)).toStrictEqual([])
  })

  test('版を上げずにメッセージを変える', () => {
    const lock = updateCoreFormatLock(1, core1, undefined)
    expect(checkCoreFormat(1, core2, lock)).toStrictEqual([
      { kind: 'changedCoreFormat', version: 1 },
    ])
  })

  test('版を上げてメッセージを変え、固定しない', () => {
    const lock = updateCoreFormatLock(1, core1, undefined)
    expect(checkCoreFormat(2, core2, lock)).toStrictEqual([
      { kind: 'unlockedCoreFormat', version: 2 },
    ])
    // 固定ファイルが無い
    expect(checkCoreFormat(1, core1, undefined)).toStrictEqual([
      { kind: 'unlockedCoreFormat', version: 1 },
    ])
  })

  test('版を下げる', () => {
    const lock = updateCoreFormatLock(
      2,
      core2,
      updateCoreFormatLock(1, core1, undefined)
    )
    expect(checkCoreFormat(1, core1, lock)).toStrictEqual([
      { kind: 'loweredCoreFormatVersion', version: 1, lockedVersion: 2 },
    ])
  })

  test('違反のメッセージは、版と直し方を含む', () => {
    expect(
      describeViolation({ kind: 'changedCoreFormat', version: 1 })
    ).toContain('コアの形式の版 1')
    expect(
      describeViolation({ kind: 'unlockedCoreFormat', version: 2 })
    ).toContain('UPDATE_FORMAT=1')
    expect(
      describeViolation({
        kind: 'loweredCoreFormatVersion',
        version: 1,
        lockedVersion: 2,
      })
    ).toContain('固定済みの最大の版 2')
  })
})

describe('コアの形式の固定ファイルの更新', () => {
  const core1 = describeCoreFormat({
    getPluginNames: { response: object({ plugins: array(string()) }) },
  })
  const core2 = describeCoreFormat({
    getPluginNames: {
      response: object({ version: integer(), plugins: array(string()) }),
    },
  })

  test('新しい版を加え、古い版も残す', () => {
    const lock = updateCoreFormatLock(
      2,
      core2,
      updateCoreFormatLock(1, core1, undefined)
    )
    expect(lock).toStrictEqual({ 1: core1, 2: core2 })
    expect(checkCoreFormat(2, core2, lock)).toStrictEqual([])
  })

  test('固定済みの版の変更と版の低下は書き換えず、失敗のままにする', () => {
    const lock = updateCoreFormatLock(1, core1, undefined)

    const changed = updateCoreFormatLock(1, core2, lock)
    expect(changed).toStrictEqual(lock)
    expect(checkCoreFormat(1, core2, changed)).toStrictEqual([
      { kind: 'changedCoreFormat', version: 1 },
    ])

    const both = updateCoreFormatLock(2, core2, lock)
    const lowered = updateCoreFormatLock(1, core1, both)
    expect(lowered).toStrictEqual(both)
    expect(checkCoreFormat(1, core1, lowered)).toStrictEqual([
      { kind: 'loweredCoreFormatVersion', version: 1, lockedVersion: 2 },
    ])
  })

  test('更新は渡した固定を変えない', () => {
    const lock = updateCoreFormatLock(1, core1, undefined)
    const before = structuredClone(lock)
    updateCoreFormatLock(2, core2, lock)
    expect(lock).toStrictEqual(before)
  })
})

describe('内部の表の形式の検査', () => {
  const internal: InternalTablesLock = {
    owners: {
      workspace: [
        { kind: 'formats', name: 'table_formats', format: { names: ['f'] } },
        { kind: 'log', name: 'operations', format: { ddl: ['CREATE a'] } },
      ],
      terminal: [
        { kind: 'formats', name: 'table_formats', format: { names: ['f'] } },
      ],
    },
    samples: { plugin: { indexes: ['i'] }, index: { tables: {} } },
  }

  test('固定した直後は違反が無い', () => {
    const lock = updateInternalTablesLock(internal, undefined)
    expect(lock).toStrictEqual(internal)
    expect(checkInternalTablesFormat(internal, lock)).toStrictEqual([])
  })

  test('固定ファイルが無い', () => {
    expect(checkInternalTablesFormat(internal, undefined)).toStrictEqual([
      { kind: 'missingInternalTablesLock' },
    ])
  })

  test('持ち主の形式の違い・持ち主の追加・DB の種類の追加を、DB の種類ごとに報告する', () => {
    const changed = structuredClone(internal)
    changed.owners['workspace']![1]!.format = { ddl: ['CREATE b'] }
    changed.owners['terminal']!.push({
      kind: 'terminal',
      name: 'registrations',
      format: {},
    })
    changed.owners['other'] = []
    expect(checkInternalTablesFormat(changed, internal)).toStrictEqual([
      { kind: 'changedInternalOwners', db: 'other' },
      { kind: 'changedInternalOwners', db: 'terminal' },
      { kind: 'changedInternalOwners', db: 'workspace' },
    ])
  })

  test('持ち主の順の違い', () => {
    const changed = structuredClone(internal)
    changed.owners['workspace']!.reverse()
    expect(checkInternalTablesFormat(changed, internal)).toStrictEqual([
      { kind: 'changedInternalOwners', db: 'workspace' },
    ])
  })

  test('見本の形式の違いと見本の消失', () => {
    const changed = structuredClone(internal)
    changed.samples['plugin'] = { indexNames: ['i'] }
    delete changed.samples['index']
    expect(checkInternalTablesFormat(changed, internal)).toStrictEqual([
      { kind: 'changedRecordSample', sample: 'index' },
      { kind: 'changedRecordSample', sample: 'plugin' },
    ])
  })

  test('更新は、違いも持ち主の追加も書き換えず、失敗のままにする', () => {
    const changed = structuredClone(internal)
    changed.owners['workspace']!.push({
      kind: 'log',
      name: 'extra',
      format: {},
    })
    changed.samples['plugin'] = { indexNames: ['i'] }

    const updated = updateInternalTablesLock(changed, internal)
    expect(updated).toStrictEqual(internal)
    expect(checkInternalTablesFormat(changed, updated)).toStrictEqual([
      { kind: 'changedInternalOwners', db: 'workspace' },
      { kind: 'changedRecordSample', sample: 'plugin' },
    ])
  })

  test('違反のメッセージは、DB の種類か見本の名前と、手で直すことを含む', () => {
    const owners = describeViolation({
      kind: 'changedInternalOwners',
      db: 'workspace',
    })
    expect(owners).toContain('workspace DB')
    expect(owners).toContain('手で直す')
    expect(owners).not.toContain('UPDATE_FORMAT=1')
    const sample = describeViolation({
      kind: 'changedRecordSample',
      sample: 'plugin',
    })
    expect(sample).toContain('見本 plugin')
    expect(sample).toContain('手で直す')
    expect(describeViolation({ kind: 'missingInternalTablesLock' })).toContain(
      'UPDATE_FORMAT=1'
    )
  })
})
