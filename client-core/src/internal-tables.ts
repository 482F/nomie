import {
  createTableDef,
  normalizeSqlText,
  serializeTableDef,
  sqlTableName,
  type SqlStore,
  type TableDef,
} from '@my/util/sql-store/interface.ts'
import { coreFormatVersion } from './core-format.ts'
import type {
  FormatOwnerKind,
  InternalOwnerKind,
  OwnerFormat,
  RecordedFormat,
} from './db-format.ts'

/*
 * 内部の表 (プラグインと索引の提供者のものでない表) の定義と、DB の種類ごとの内部の持ち主の一覧。ここにだけ置く。
 * 表と索引は、ここにある定義から、形式の照合 (`db-format.ts`) の中でだけ作る (照合の外で作らない)。
 * 照合・plugin-manager の持ち主の表・内部の表の形式の固定は、この一覧から導く
 */

/** 内部の持ち主。持ち主・今の形式 (作る表と索引の名前を含む)・作り方と、作る表と索引の名前 */
export type InternalOwner = OwnerFormat<InternalOwnerKind> & {
  /** 作る表と索引の名前 */
  names: readonly string[]
}

/** 形式の記録の表。持ち主 (種類と名前) ごとに 1 行で、今の形式を JSON の値で持つ */
export const tableFormatsTableDef = createTableDef(
  'tableFormats',
  ({ string, json }) => ({
    kind: { type: string<FormatOwnerKind>(), notNull: true },
    name: { type: string(), notNull: true },
    format: { type: json<RecordedFormat>(), notNull: true },
  }),
  { primaryKey: ['kind', 'name'] }
)

/** tsutil の表の定義 1 つだけを持つ内部の持ち主。形式は、表の名前と `serializeTableDef` */
function tableOwner(
  kind: InternalOwnerKind,
  tableDef: TableDef<string, any>
): InternalOwner {
  const name = sqlTableName(tableDef)
  return {
    owner: { kind, name },
    names: [name],
    format: { names: [name], table: serializeTableDef(tableDef) },
    async create(store: SqlStore) {
      await store.table(tableDef).init()
    },
  }
}

/** 形式の記録の表自身 (どの DB にもある) */
export const formatsOwner = tableOwner('formats', tableFormatsTableDef)

/** ワークスペース DB の、ログの表の名前 */
export const operationsTableName = 'operations'

/** ワークスペース DB の、未適用の operation を引くログの索引の名前 */
export const operationsUnappliedIndexName = 'operations_unapplied'

/*
 * ログの表と索引の DDL は手で書くので、tsutil が `createTableDef` の表に作る DDL と同じ正規の形にそろえる
 * (列は名前の順 (UTF-16 の符号単位の順)、表と列の名前は引用符で囲む、一意の組の中は指定の順、STRICT)。
 * 正規の形かは、テスト (`db-format.spec.ts` の「DB の表は正規の形」) が tsutil の `findNonCanonicalTables` で確かめる。
 * 文の列を並べ替えるとログの形式が変わる (形式は文そのもの)
 */

/** ログの `operations` の表の DDL */
export const operationsTableDdl = `
CREATE TABLE IF NOT EXISTS "${operationsTableName}" (
  "actor" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "id" TEXT PRIMARY KEY NOT NULL,
  "lamport" INTEGER NOT NULL,
  "plugin" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "status" TEXT NOT NULL
    CHECK ("status" IN ('applied', 'ignored', 'waiting', 'broken')),
  "type" TEXT NOT NULL,
  "user" TEXT,
  "version" INTEGER NOT NULL,
  UNIQUE ("plugin", "actor", "seq")
) STRICT`

/** ログの索引 `operations_unapplied` の DDL */
export const operationsUnappliedIndexDdl = `
CREATE INDEX IF NOT EXISTS "${operationsUnappliedIndexName}"
ON "${operationsTableName}" ("lamport", "id") WHERE "status" IN ('waiting', 'broken')`

/**
 * 端末 DB の、登録したワークスペースの表 (登録ごとに 1 行)。
 * 識別子は登録のときに作り、ハンドルの識別子と同じ。`position` は登録した順の整数。
 * 接続の設定のパスワードは平文で持つ (起動時に自動で接続するため)
 */
export const registrationsTableDef = createTableDef(
  'registrations',
  ({ string, integer, json }) => ({
    id: { type: string(), notNull: true },
    position: { type: integer(), notNull: true },
    serverUrl: { type: string(), notNull: true },
    serverPass: { type: string(), notNull: true },
    workspaceName: { type: string(), notNull: true },
    workspacePass: { type: string(), notNull: true },
    /** 開くプラグインの名前の一覧 */
    plugins: { type: json<string[]>(), notNull: true },
    actorId: { type: string(), notNull: true },
    /** ログイン中のユーザ */
    user: { type: string() },
  })
)
registrationsTableDef.setUniques(registrationsTableDef.columns.actorId)

/**
 * ログ (`operations` の表と索引)。形式は、表と索引の名前と DDL の組と、コアの形式の版 (ログの行の外枠はコアの形式の版が決める)。
 * 形式の DDL は、実行する文を `normalizeSqlText` で整えたもの (改行・空白・大文字小文字だけの違いを、形式の違いにしない)
 */
const logOwner: InternalOwner = {
  owner: { kind: 'log', name: operationsTableName },
  names: [operationsTableName, operationsUnappliedIndexName],
  format: {
    names: [operationsTableName, operationsUnappliedIndexName],
    ddl: [operationsTableDdl, operationsUnappliedIndexDdl].map(
      normalizeSqlText
    ),
    coreFormatVersion,
  },
  async create(store: SqlStore) {
    await store.sql([operationsTableDdl]).execute()
    await store.sql([operationsUnappliedIndexDdl]).execute()
  },
}

/**
 * ワークスペース DB の、サーバのワークスペースの識別子の表。最初のワークスペースのログインの成功で受け取った識別子を 1 行だけ持つ
 * (DB を作るときは行が無い)。1 行であることは、書く口を `saveWorkspaceId` の 1 つにして守る
 * (tsutil の `createTableDef` は、表に 1 行を強いる制約を書けない)。主キーは識別子の列 (既定の `id` の列を足さない)
 */
export const workspaceIdentityTableDef = createTableDef(
  'workspaceIdentity',
  ({ string }) => ({
    workspaceId: { type: string(), notNull: true },
  }),
  { primaryKey: ['workspaceId'] }
)

/** 保存したサーバのワークスペースの識別子。無ければ null */
export async function readWorkspaceId(store: SqlStore): Promise<string | null> {
  const rows = await store.table(workspaceIdentityTableDef).select``
  const [row, ...rest] = rows
  if (0 < rest.length) {
    throw new Error(
      `${sqlTableName(workspaceIdentityTableDef)} has ${rows.length} rows`
    )
  }
  return row?.workspaceId ?? null
}

/**
 * サーバのワークスペースの識別子を保存する。既に保存していれば例外を投げる (書き換えない)。
 * 読んでから書くまでに、ほかの書き込みが挟まらない所 (ログの `exclusive` の中) で呼ぶ
 */
export async function saveWorkspaceId(
  store: SqlStore,
  workspaceId: string
): Promise<void> {
  if ((await readWorkspaceId(store)) !== null) {
    throw new Error('the workspace ID has already been saved')
  }
  await store.table(workspaceIdentityTableDef).saveAll([{ workspaceId }])
}

/** DB の種類 */
export type DbKind = 'workspace' | 'terminal'

/**
 * DB の種類ごとの内部の持ち主の一覧。どれも先頭は記録の表自身。
 * 一覧に足した持ち主は、その DB の照合で照合して作られ、持ち主の表と内部の表の形式の固定にも載る
 */
export const internalOwners: {
  readonly [db in DbKind]: readonly InternalOwner[]
} = {
  workspace: [
    formatsOwner,
    logOwner,
    tableOwner('identity', workspaceIdentityTableDef),
  ],
  terminal: [formatsOwner, tableOwner('terminal', registrationsTableDef)],
}
