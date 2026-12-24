import {
  raw,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { readFormatRecord } from '../db-format.ts'
import { deviceValuesTableDef, internalOwners } from '../internal-tables.ts'
import { isSameJson } from '../plugin-format.ts'
import type { DeviceValue, DeviceValues } from '../plugin/type.ts'
import type { BlobDb } from './blob-db.ts'

/** 1 つの文で書く行の数。1 つの文の値の数には上限 (32766) があり、消した中身の印は数万行になりうる */
const rowsPerStatement = 5000

async function saveRows(
  store: Pick<SqlStore, 'table'>,
  rows: DeviceValueRows
): Promise<void> {
  for (let i = 0; i < rows.length; i += rowsPerStatement) {
    await store
      .table(deviceValuesTableDef)
      .saveAll(rows.slice(i, i + rowsPerStatement))
  }
}

const table = raw(sqlTableName(deviceValuesTableDef))

/** プラグインの端末固有の値の口を作る。書くたびに `onChanged` を呼ぶ */
export function createDeviceValues(
  db: BlobDb,
  plugin: string,
  onChanged: () => void
): DeviceValues {
  return {
    async get(key) {
      const [row] = await db.run(
        (store) =>
          store.table(deviceValuesTableDef)
            .select`WHERE plugin = ${plugin} AND key = ${key}`
      )
      return row?.value
    },
    async entries(prefix) {
      const rows = await db.run(
        (store) =>
          store.table(deviceValuesTableDef)
            .select`WHERE plugin = ${plugin} AND substr(key, 1, ${[...prefix].length}) = ${prefix}`
      )
      return new Map(rows.map(({ key, value }) => [key, value]))
    },
    async set(values) {
      const saved = [...values].flatMap(([key, value]) =>
        value === undefined ? [] : [{ plugin, key, value }]
      )
      const deleted = [...values].flatMap(([key, value]) =>
        value === undefined ? [key] : []
      )
      await db.run((store) =>
        store.transaction(async (tx) => {
          await saveRows(tx, saved)
          await tx.sql`
            DELETE FROM ${table} WHERE plugin = ${plugin}
              AND key IN (SELECT value FROM json_each(${JSON.stringify(deleted)}))
          `.execute()
        })
      )
      onChanged()
    },
  }
}

/** 端末固有の値のすべて (DB を作り直すときに写す) */
export type DeviceValueRows = {
  plugin: string
  key: string
  value: DeviceValue
}[]

/**
 * 開けなくなった中身の DB から、端末固有の値をすべて読む (捨てて作り直した DB に写すため)。
 * 表の形式の記録が今と同じでなければ読まない。読めなければ undefined
 */
export async function salvageDeviceValues(
  store: SqlStore
): Promise<DeviceValueRows | undefined> {
  try {
    for (const { owner, format } of internalOwners.blob) {
      if (
        owner.kind === 'device' &&
        !isSameJson(await readFormatRecord(store, owner), format)
      ) {
        return undefined
      }
    }
    return await store.table(deviceValuesTableDef).select``
  } catch (error) {
    console.error('failed to read the device values', error)
    return undefined
  }
}

/** 写した端末固有の値を、作り直した DB に書く */
export async function restoreDeviceValues(
  db: BlobDb,
  rows: DeviceValueRows
): Promise<void> {
  await db.run((store) => store.transaction((tx) => saveRows(tx, rows)))
}
