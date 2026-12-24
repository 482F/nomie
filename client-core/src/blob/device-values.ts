import {
  raw,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import { deviceValuesTableDef } from '../internal-tables.ts'
import type { DeviceValue, DeviceValues } from '../plugin/type.ts'
import type { LocalDb } from '../local-db.ts'

/** 1 つの文で書く行の数。1 つの文の値の数には上限 (32766) があり、消した中身の印は数万行になりうる */
const rowsPerStatement = 5000

async function saveRows(
  store: Pick<SqlStore, 'table'>,
  rows: { plugin: string; key: string; value: DeviceValue }[]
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
  db: LocalDb,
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
