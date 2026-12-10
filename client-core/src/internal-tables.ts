import { createTableDef } from '@my/util/sql-store/interface.ts'

/*
 * 内部の表 (プラグインと索引の提供者のものでない表) の定義。DB の種類ごとに、ここにだけ置く。
 * 表と索引は、ここにある定義からだけ作る (照合の外で作らない)
 */

/** ワークスペース DB の、ログの表の名前 */
export const operationsTableName = 'operations'

/** ワークスペース DB の、未適用の operation を引くログの索引の名前 */
export const operationsUnappliedIndexName = 'operations_unapplied'

/** ログの `operations` の表の DDL */
export const operationsTableDdl = `
CREATE TABLE IF NOT EXISTS ${operationsTableName} (
  id TEXT PRIMARY KEY NOT NULL,
  plugin TEXT NOT NULL,
  actor TEXT NOT NULL,
  seq INTEGER NOT NULL,
  lamport INTEGER NOT NULL,
  type TEXT NOT NULL,
  version INTEGER NOT NULL,
  user TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('applied', 'ignored', 'waiting', 'broken')),
  UNIQUE (plugin, actor, seq)
)`

/** ログの索引 `operations_unapplied` の DDL */
export const operationsUnappliedIndexDdl = `
CREATE INDEX IF NOT EXISTS ${operationsUnappliedIndexName}
ON ${operationsTableName} (lamport, id) WHERE status IN ('waiting', 'broken')`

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
