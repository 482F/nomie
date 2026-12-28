import type { StoredPassword } from './registration-password.ts'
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

/** 登録の行の状態。作りかけ (`creating`)・使える (`ready`)・消しかけ (`removing`) */
export type RegistrationState = 'creating' | 'ready' | 'removing'

/**
 * 端末固有の DB (ワークスペースのフォルダごと) の、登録の表。1 行だけを持つ (書く口を端末の層の 1 か所にして守る。
 * tsutil の `createTableDef` は、表に 1 行を強いる制約を書けない)。
 * 項目の識別子はフォルダの ID で、行には持たない。`position` は登録した順の整数 (端末の中で比べる)。
 * `state` は作りかけと消しかけの印 (用意のときに、行を失ったフォルダと取り違えずに片付けるため)。
 * 接続の設定のパスワードは、鍵があれば暗号文、無ければ平文で持つ (`registration-password.ts`。起動時に自動で接続するため)。主キーは actorId (tsutil が整数の `id` の列を足さないように)
 */
export const registrationTableDef = createTableDef(
  'registration',
  ({ string, integer, json }) => ({
    actorId: { type: string(), notNull: true },
    /** 登録の行を書いたときの端末の印 (違えば用意で actorId を振り直す) */
    deviceMark: { type: string(), notNull: true },
    state: { type: string<RegistrationState>(), notNull: true },
    position: { type: integer(), notNull: true },
    serverUrl: { type: string(), notNull: true },
    serverPass: { type: string<StoredPassword>(), notNull: true },
    workspaceName: { type: string(), notNull: true },
    workspacePass: { type: string<StoredPassword>(), notNull: true },
    /** 開くプラグインの名前の一覧 */
    plugins: { type: json<string[]>(), notNull: true },
    /** ログイン中のユーザ */
    user: { type: string() },
  }),
  { primaryKey: ['actorId'] }
)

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

/*
 * 中身の DB (`blob/`) の表と、端末固有の DB のプラグインの端末固有の値の表。名前は `blob_` か `device_` で始める
 * (内部の表の名前は、どの DB のものも、プラグインの表の名前に使えなくなるため)
 */

/**
 * 中身 (blob)。かたまりは、番号でなく、行を作るたびに新しくする `id` に結び付ける
 * (番号は全部を読むまで決まらない。消した直後に同じ中身を入れても、古いかたまりを消す処理とぶつからない)
 */
export const blobContentsTableDef = createTableDef(
  'blobContents',
  ({ integer, string, blob }) => ({
    id: { type: integer(), notNull: true },
    /** 番号。入れている途中の行は null */
    blob: { type: string() },
    /** 大きさ (バイト)。入れている途中の行は null */
    size: { type: integer() },
    /** 入れている途中の行は null */
    manifest: { type: blob() },
    /** 入れている途中 (開くときに消す)・取っている途中・全部そろった */
    state: {
      type: string<'importing' | 'partial' | 'stored'>(),
      notNull: true,
    },
    /** 使う record が無くなったと分かった時刻 (unix 時刻のミリ秒)。使われていれば null */
    unreferencedSince: { type: integer() },
  })
)
blobContentsTableDef.setUniques(blobContentsTableDef.columns.blob)

/** 中身のかたまり。`contentId` は `blob_contents` の `id` (大きいかたまりを後から消すので、外部キーにしない) */
export const blobChunksTableDef = createTableDef(
  'blobChunks',
  ({ integer, blob }) => ({
    contentId: { type: integer(), notNull: true },
    /** 先頭から何番目か (0 から) */
    chunkIndex: { type: integer(), notNull: true },
    bytes: { type: blob(), notNull: true },
  }),
  { primaryKey: ['contentId', 'chunkIndex'] }
)

/** 前の版のプラグインの端末固有の値 (使わない。開くときに行を消す。表は形式を変えずに残す) */
export const deviceValuesTableDef = createTableDef(
  'deviceValues',
  ({ string, json }) => ({
    plugin: { type: string(), notNull: true },
    key: { type: string(), notNull: true },
    value: { type: json(), notNull: true },
  }),
  { primaryKey: ['plugin', 'key'] }
)

/**
 * プラグインの端末固有の設定 (`.deviceLocal` で宣言した鍵の値)。プラグインの名前と鍵ごとに 1 行。
 * 前の版の端末固有の DB には無いので、開くときに作る (`addableOnOpen`)
 */
export const deviceSettingsTableDef = createTableDef(
  'deviceSettings',
  ({ string, json }) => ({
    plugin: { type: string(), notNull: true },
    key: { type: string(), notNull: true },
    value: { type: json(), notNull: true },
  }),
  { primaryKey: ['plugin', 'key'] }
)

/**
 * 送り手 (`@nomie/sender`) の設定。1 行だけ (`slot` は 1)。資格を取り込んだ値と、中継サーバの URL を持つ
 * (change sender の design の Decision 6)
 */
export const senderConfigTableDef = createTableDef(
  'senderConfig',
  ({ integer, string, json }) => ({
    slot: { type: integer(), notNull: true },
    /** 中継サーバの URL (`setServerUrl` で書き換える) */
    url: { type: string(), notNull: true },
    /** pinipi の投函者の資格 */
    dropper: { type: string(), notNull: true },
    actor: { type: string(), notNull: true },
    handle: { type: string(), notNull: true },
    allowed: {
      type: json<{ plugin: string; type: string }[]>(),
      notNull: true,
    },
  }),
  { primaryKey: ['slot'] }
)

/** 送り手のプラグインごとの次の seq */
export const senderSeqTableDef = createTableDef(
  'senderSeq',
  ({ integer, string }) => ({
    plugin: { type: string(), notNull: true },
    nextSeq: { type: integer(), notNull: true },
  }),
  { primaryKey: ['plugin'] }
)

/** 送り手の未送の投函 (封をしたもの)。古い順 (`id` の順) に送り、`stored`・`duplicate` で消す */
export const senderOutboxTableDef = createTableDef(
  'senderOutbox',
  ({ integer, string, json }) => ({
    id: { type: integer(), notNull: true },
    dropId: { type: string(), notNull: true },
    /** pinipi の `seal` の結果 (JSON の値) */
    sealed: { type: json(), notNull: true },
  })
)
senderOutboxTableDef.setUniques(senderOutboxTableDef.columns.dropId)

/**
 * 投函口から読んだ番号 (change sender の design の Decision 7)。1 行だけ (`slot` は 1)。取り込みを確定してから書く。
 * 前の版の端末固有の DB には無いので、開くときに作る (`addableOnOpen`)
 */
export const dropCursorTableDef = createTableDef(
  'dropCursor',
  ({ integer }) => ({
    slot: { type: integer(), notNull: true },
    seq: { type: integer(), notNull: true },
  }),
  { primaryKey: ['slot'] }
)

/**
 * 保留した投函 (change sender の design の Decision 5)。送り手の登録か、送ってよい type の定義がまだ無いもの。
 * 受けた時刻から 30 日で捨てる。前の版の端末固有の DB には無いので、開くときに作る (`addableOnOpen`)
 */
export const dropPendingTableDef = createTableDef(
  'dropPending',
  ({ integer, string, json }) => ({
    /** 投函口の番号 */
    seq: { type: integer(), notNull: true },
    dropperId: { type: string(), notNull: true },
    dropperPublicKey: { type: string(), notNull: true },
    dropId: { type: string(), notNull: true },
    body: { type: json(), notNull: true },
    /** 受けた時刻 (ミリ秒) */
    receivedAt: { type: integer(), notNull: true },
  }),
  { primaryKey: ['seq'] }
)

/**
 * DB の種類。`local` はワークスペースのフォルダごとの端末固有の DB。
 * `sender` は送り手 (`@nomie/sender`) の DB (ワークスペース DB を持たない)
 */
export type DbKind = 'workspace' | 'local' | 'blob' | 'sender'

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
  local: [
    formatsOwner,
    tableOwner('local', registrationTableDef),
    tableOwner('device', deviceValuesTableDef),
    { ...tableOwner('device', deviceSettingsTableDef), addableOnOpen: true },
    { ...tableOwner('local', dropCursorTableDef), addableOnOpen: true },
    { ...tableOwner('local', dropPendingTableDef), addableOnOpen: true },
  ],
  blob: [
    formatsOwner,
    tableOwner('blob', blobContentsTableDef),
    tableOwner('blob', blobChunksTableDef),
  ],
  sender: [
    formatsOwner,
    tableOwner('sender', senderConfigTableDef),
    tableOwner('sender', senderSeqTableDef),
    tableOwner('sender', senderOutboxTableDef),
  ],
}
