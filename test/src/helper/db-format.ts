import { uuidv7 } from '@my/util/id/uuidv7.ts'
import {
  raw,
  sqlTableName,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import type {
  FormatOwner,
  RecordedFormat,
} from '@nomie/client-core/db-format.ts'
import {
  operationsTableName,
  tableFormatsTableDef,
} from '@nomie/client-core/internal-tables.ts'

/*
 * DB を直接読み書きして、形式の記録の照合を試す口 (記録の読み書きと消去、ログへの行の書き足し、表と索引の名前)。
 * 渡す store は、照合を通らずに DB を開いたもの (ファイルの保存先の `openDbFile` など)
 */

/** DB の表と索引の名前 (SQLite が自分で作る `sqlite_` で始まるものを除く)。名前の順 */
export async function fetchSchemaNames(store: SqlStore): Promise<string[]> {
  const rows = await store.sql`
    SELECT name FROM sqlite_schema
    WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
    ORDER BY name
  `.fetch<{ name: string }>()
  return rows.map(({ name }) => name)
}

/** 形式の記録の持ち主 (種類と名前の順)。記録の表が無ければ例外を投げる */
export async function fetchRecordedOwners(
  store: SqlStore
): Promise<FormatOwner[]> {
  const records = await store.table(tableFormatsTableDef)
    .select`ORDER BY kind, name`
  return records.map(({ kind, name }) => ({ kind, name }))
}

/** 持ち主の形式の記録。無ければ undefined */
export async function fetchFormatRecord(
  store: SqlStore,
  { kind, name }: FormatOwner
): Promise<RecordedFormat | undefined> {
  const [record] = await store.table(tableFormatsTableDef)
    .select`WHERE kind = ${kind} AND name = ${name}`
  return record?.format
}

/** 持ち主の形式の記録を書き換える。記録が無ければ例外を投げる */
export async function rewriteFormatRecord(
  store: SqlStore,
  owner: FormatOwner,
  rewrite: (format: RecordedFormat) => RecordedFormat
): Promise<void> {
  const format = await fetchFormatRecord(store, owner)
  if (format === undefined) {
    throw new Error(`no format record of ${owner.kind} '${owner.name}'`)
  }
  await store
    .table(tableFormatsTableDef)
    .saveAll([{ ...owner, format: rewrite(format) }])
}

/** 持ち主の形式の記録を消す。記録が無ければ例外を投げる */
export async function deleteFormatRecord(
  store: SqlStore,
  owner: FormatOwner
): Promise<void> {
  if ((await fetchFormatRecord(store, owner)) === undefined) {
    throw new Error(`no format record of ${owner.kind} '${owner.name}'`)
  }
  await store.sql`
    DELETE FROM ${raw(sqlTableName(tableFormatsTableDef))}
    WHERE kind = ${owner.kind} AND name = ${owner.name}
  `.execute()
}

/** 表を消す */
export async function dropTable(store: SqlStore, name: string): Promise<void> {
  await store.sql`DROP TABLE ${raw(name)}`.execute()
}

/**
 * ワークスペース DB のログに、プラグインの operation の行を 1 つ書き足す (actor はランダム、seq と lamport は 1。
 * 版の既定は 1、状態の既定は適用済み)。ログの列の知識はここに閉じる
 */
export async function appendLogRow(
  store: SqlStore,
  {
    plugin,
    type,
    version = 1,
    status = 'applied',
  }: {
    plugin: string
    type: string
    version?: number
    status?: 'applied' | 'ignored' | 'waiting' | 'broken'
  }
): Promise<void> {
  await store.sql`
    INSERT INTO ${raw(operationsTableName)}
      (id, plugin, actor, seq, lamport, type, version, user, body, status)
    VALUES
      (${uuidv7()}, ${plugin}, ${crypto.randomUUID()}, 1, 1, ${type}, ${version}, NULL, '{}', ${status})
  `.execute()
}

/** ワークスペース DB のログの、プラグインの operation の type と状態 (ログの順) */
export async function fetchLogStatuses(
  store: SqlStore,
  plugin: string
): Promise<{ type: string; status: string }[]> {
  return await store.sql`
    SELECT type, status FROM ${raw(operationsTableName)}
    WHERE plugin = ${plugin} ORDER BY lamport, id
  `.fetch<{ type: string; status: string }>()
}
