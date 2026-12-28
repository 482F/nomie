import { describe, expect, test } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import {
  internalOwners,
  type DbKind,
} from '@nomie/client-core/internal-tables.ts'
import { describeRecordFormat } from '@nomie/client-core/plugin-manager.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
} from '@nomie/client-core/plugin/definer/index.ts'
import {
  checkInternalTablesFormat,
  describeViolation,
  internalTablesLockPath,
  readInternalTablesLock,
  updateInternalTablesLock,
  writeJson,
  type InternalTablesLock,
} from '../helper/format-lock.ts'

// 内部の表の形式の固定 (Decision 14)。通常の実行は固定ファイルを読んで比べるだけで、
// `UPDATE_FORMAT=1` のときだけ、固定ファイルが無ければ今の形式で作る (違いは書き換えない)
const update = process.env['UPDATE_FORMAT'] === '1'

/*
 * 記録の組み立ての見本。ここにだけ置き、ほかのテストと共有しない
 * (見本の定義の変更が、組み立ての変化と混ざらないように)
 */

/** 見本の索引の提供者 */
const sampleIndexDef = defineIndex()
  .name('sampleIndex')
  .table({
    records: createIndexTableDef('sampleIndexRecords', ({ string }) => ({
      id: { type: string(), notNull: true },
      label: { type: string() },
    })),
  })
  .writer(() => ({}))
  .define()

/** 見本のプラグイン (テーブルを 1 つ持ち、見本の索引の提供者を宣言する) */
const samplePluginDef = definePlugin()
  .name('sample')
  .indexes({ sampleIndex: sampleIndexDef })
  .table({
    notes: createTableDef('sampleNotes', ({ string, integer }) => ({
      id: { type: string(), notNull: true },
      count: { type: integer(), notNull: true },
    })),
  })
  .schema(() => ({ a: { version: 1, body: {} } }))
  .consumer(() => ({ async a() {} }))
  .operation(() => ({ a: () => [{}] }))
  .define()

/** 今の内部の持ち主と、見本の記録の形式 */
function describeInternalTables(): InternalTablesLock {
  const dbs = Object.keys(internalOwners) as DbKind[]
  return {
    owners: Object.fromEntries(
      dbs.map((db) => [
        db,
        internalOwners[db].map(({ owner, format, addableOnOpen }) => ({
          kind: owner.kind,
          name: owner.name,
          format,
          ...(addableOnOpen ? { addableOnOpen } : {}),
        })),
      ])
    ),
    samples: {
      plugin: describeRecordFormat({ kind: 'plugin', def: samplePluginDef }),
      index: describeRecordFormat({ kind: 'index', def: sampleIndexDef }),
    },
  }
}

describe('内部の表の形式の固定', () => {
  test('内部の持ち主とその形式、記録の組み立ての見本は、固定ファイルと等しい', async () => {
    const current = describeInternalTables()
    let lock = await readInternalTablesLock(internalTablesLockPath)
    if (update && lock === undefined) {
      lock = updateInternalTablesLock(current, lock)
      await writeJson(internalTablesLockPath, lock)
    }

    expect(
      checkInternalTablesFormat(current, lock).map(describeViolation)
    ).toEqual([])
  })

  test('固定ファイルは、ワークスペース DB・端末固有の DB・中身の DB・送り手の DB の内部の持ち主を一覧の順に持ち、見本のプラグインの記録は宣言した提供者の名前の一覧を持つ', async () => {
    const lock = await readInternalTablesLock(internalTablesLockPath)

    expect(
      Object.fromEntries(
        Object.entries(lock?.owners ?? {}).map(([db, owners]) => [
          db,
          owners.map(({ kind, name }) => `${kind} ${name}`),
        ])
      )
    ).toEqual({
      workspace: [
        'formats table_formats',
        'log operations',
        'identity workspace_identity',
      ],
      local: [
        'formats table_formats',
        'local registration',
        'device device_values',
        'device device_settings',
        'local drop_cursor',
        'local drop_pending',
      ],
      blob: ['formats table_formats', 'blob blob_contents', 'blob blob_chunks'],
      sender: [
        'formats table_formats',
        'sender sender_config',
        'sender sender_seq',
        'sender sender_outbox',
      ],
    })
    expect(lock?.samples['plugin']).toMatchObject({ indexes: ['sampleIndex'] })
  })
})
