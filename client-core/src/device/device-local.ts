import type { Json } from '@my/util/json/index.ts'
import {
  findMismatch,
  formatSchemaPath,
  type SchemaNode,
} from '@my/util/json/schema.ts'
import {
  raw,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import {
  deviceSettingsTableDef,
  deviceValuesTableDef,
} from '../internal-tables.ts'
import type { LocalDb } from '../local-db.ts'
import { isSameJson } from '../plugin-format.ts'
import type { DeviceLocalDecls } from '../plugin/type.ts'

/*
 * プラグインの端末固有の設定 (`.deviceLocal` で宣言した鍵の値)。端末固有の DB の `device_settings` に置く。
 * 読み書きできるのは宣言した鍵だけで、値は宣言のスキーマに合う JSON の値 (null を除く)
 */

/** 「この端末だけの設定」の画面に出す 1 つの鍵。`bytes` は今の値の大きさ (JSON の文字列の UTF-8 のバイト数)。値が無ければ null */
export type DeviceLocalEntry = {
  plugin: string
  key: string
  reason: string
  bytes: number | null
}

const settingsTable = raw(sqlTableName(deviceSettingsTableDef))
const valuesTable = raw(sqlTableName(deviceValuesTableDef))

type Row = { plugin: string; key: string; value: Json }

/** 値が宣言のスキーマに合うか */
function fits(schema: SchemaNode, value: unknown): boolean {
  return value !== null && findMismatch(schema, value) === undefined
}

/** 値の大きさ (JSON の文字列の UTF-8 のバイト数) */
function sizeOf(value: Json): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

function isThenable(value: unknown): boolean {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

async function readRow(
  store: Pick<SqlStore, 'table'>,
  plugin: string,
  key: string
): Promise<Json | undefined> {
  const [row] = await store.table(deviceSettingsTableDef)
    .select`WHERE plugin = ${plugin} AND key = ${key}`
  return row?.value as Json | undefined
}

async function writeRow(
  store: Pick<SqlStore, 'table' | 'sql'>,
  plugin: string,
  key: string,
  value: Json | undefined
): Promise<void> {
  if (value === undefined) {
    await store.sql`
      DELETE FROM ${settingsTable} WHERE plugin = ${plugin} AND key = ${key}
    `.execute()
  } else {
    await store
      .table(deviceSettingsTableDef)
      .saveAll([{ plugin, key, value: value as NonNullable<Json> }])
  }
}

export type DeviceLocalStore = ReturnType<typeof createDeviceLocalStore>

/**
 * 読み込んだプラグインの端末固有の設定の口を作る。値が変わったら `onChanged` を呼ぶ (値の変わらない書き込みでは呼ばない)
 *
 * @param decls 読み込んだプラグインの宣言 (プラグインの名前 → 宣言)
 */
export function createDeviceLocalStore({
  db,
  decls,
  onChanged,
}: {
  db: LocalDb
  decls: ReadonlyMap<string, DeviceLocalDecls>
  onChanged: (plugin: string) => void
}) {
  function declOf(plugin: string, key: string) {
    const declared = decls.get(plugin)
    if (declared === undefined || !Object.hasOwn(declared, key)) {
      throw new Error(
        `${plugin} plugin does not declare the device-local key '${key}'`
      )
    }
    return declared[key]!
  }

  function assertFits(plugin: string, key: string, value: unknown) {
    if (value === undefined) {
      return
    }
    if (value === null) {
      throw new Error(
        `the device-local value ${plugin}.${key} cannot be null (write undefined to remove it)`
      )
    }
    const mismatch = findMismatch(declOf(plugin, key).schema, value)
    if (mismatch) {
      throw new Error(
        `the device-local value ${plugin}.${key} does not match the schema (at ${formatSchemaPath(mismatch.path)})`
      )
    }
  }

  async function get(plugin: string, key: string): Promise<Json | undefined> {
    const { schema } = declOf(plugin, key)
    const value = await db.run((store) => readRow(store, plugin, key))
    // 宣言を変えて合わなくなった値は、無いものとして扱う (開くときに消す)
    return value !== undefined && fits(schema, value) ? value : undefined
  }

  /** 読んで `fn` で次の値を決め、変わっていれば書く。1 つのトランザクションで行う */
  async function update(
    plugin: string,
    key: string,
    fn: (value: Json | undefined) => unknown
  ): Promise<void> {
    const { schema } = declOf(plugin, key)
    const changed = await db.run((store) =>
      store.transaction(async (tx) => {
        const stored = await readRow(tx, plugin, key)
        const before =
          stored !== undefined && fits(schema, stored) ? stored : undefined
        const after = fn(before)
        if (isThenable(after)) {
          throw new Error(
            `the function given to update of ${plugin}.${key} must be synchronous`
          )
        }
        assertFits(plugin, key, after)
        if (
          stored === undefined
            ? after === undefined
            : after !== undefined && isSameJson(stored, after as Json)
        ) {
          return false
        }
        await writeRow(tx, plugin, key, after as Json | undefined)
        return true
      })
    )
    if (changed) {
      onChanged(plugin)
    }
  }

  return {
    get,
    update,
    set: (plugin: string, key: string, value: unknown) => {
      assertFits(plugin, key, value)
      return update(plugin, key, () => value)
    },
    /** 読み込んだプラグインの宣言の鍵ごとの、理由と今の値の大きさ */
    async describe(): Promise<DeviceLocalEntry[]> {
      const rows = (await db.run(
        (store) => store.table(deviceSettingsTableDef).select``
      )) as Row[]
      const sizes = new Map(
        rows.map(({ plugin, key, value }) => [
          JSON.stringify([plugin, key]),
          sizeOf(value),
        ])
      )
      return [...decls].flatMap(([plugin, declared]) =>
        Object.entries(declared).map(([key, { reason }]) => ({
          plugin,
          key,
          reason,
          bytes: sizes.get(JSON.stringify([plugin, key])) ?? null,
        }))
      )
    },
    /** 鍵の値を消す (「この端末だけの設定」の画面の「消す」) */
    clear: (plugin: string, key: string) =>
      update(plugin, key, () => undefined),
  }
}

/**
 * 開くとき (端末の部分を作る前) に、1 つのトランザクションで、使われない端末固有の設定を消す:
 * 読み込んだプラグインに無いプラグインの行、宣言に無い鍵の行、宣言のスキーマに合わない行、前の版の端末固有の値 (`device_values`) のすべての行。
 * 消した行のある、読み込んだプラグインの名前を返す
 */
export async function pruneDeviceLocal(
  db: LocalDb,
  decls: ReadonlyMap<string, DeviceLocalDecls>
): Promise<string[]> {
  return await db.run((store) =>
    store.transaction(async (tx) => {
      const rows = (await tx.table(deviceSettingsTableDef).select``) as Row[]
      const removed = rows.filter(({ plugin, key, value }) => {
        const declared = decls.get(plugin)
        const decl =
          declared && Object.hasOwn(declared, key) ? declared[key] : undefined
        return decl === undefined || !fits(decl.schema, value)
      })
      for (const { plugin, key } of removed) {
        await writeRow(tx, plugin, key, undefined)
      }
      await tx.sql`DELETE FROM ${valuesTable}`.execute()
      return [
        ...new Set(
          removed
            .map(({ plugin }) => plugin)
            .filter((plugin) => decls.has(plugin))
        ),
      ]
    })
  )
}
