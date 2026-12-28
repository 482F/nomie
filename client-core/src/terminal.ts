import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import {
  raw,
  sqlTableName,
  type ExtractRecordType,
  type SqlConnection,
  type TableDef,
} from '@my/util/sql-store/interface.ts'
import {
  AlreadyConnectedError,
  AlreadyOpenError,
  LocalWorkspaceError,
  PasswordRequiredError,
  SecretStoreUnavailableError,
  TerminalClosedError,
  WorkspaceClosedError,
} from './errors.ts'
import {
  isLocalConnection,
  isLocalServerUrl,
  localServerUrlOf,
  type LocalConnectInput,
  type LocalConnection,
} from './local-workspace.ts'
import {
  noPasswordColumns,
  openPassword,
  passwordColumns,
  writePasswords,
  type RegistrationPasswords,
} from './registration-password.ts'
import { DbMissingError } from './db-format.ts'
import {
  createBlobDevice,
  type BlobSpace,
  type Metering,
} from './blob/blob-device.ts'
import { defaultBlobOptions, type BlobOptions } from './blob/blob-options.ts'
import {
  registrationTableDef,
  type RegistrationState,
} from './internal-tables.ts'
import { prepareLocalDb, type LocalDb } from './local-db.ts'
import { failureOf, toErrorSummary } from './open-failure.ts'
import type { OpenFailure, SecretStoreState } from './terminal-channel/type.ts'
import { describePluginFormat, type PluginFormat } from './plugin-format.ts'
import { userPluginDef } from './plugin/builtin/user/index.ts'
import { collectDefinitions } from './plugin-manager.ts'
import type { PluginDefinition } from './plugin/type.ts'
import type { FiringPort } from './firing/type.ts'
import {
  createWorkspaceOnServer,
  openSqlStore,
  openWorkspace,
  type ConnectionChange,
  type ConnectionSettings,
  type OpenedWorkspace,
  type ReconnectOptions,
  type StoredConnection,
} from './workspace.ts'
import { workspaceKey } from './workspace-key.ts'

/**
 * 端末の層が受け取る保存先の口。ワークスペースごとのフォルダを、フォルダの ID で引く。
 * 場所の決め方 (ディレクトリやファイルのパス) と保存先の種類は口の実装が決め、端末の層はフォルダの ID だけを渡す。
 * DB を消す口は、開いている DB には呼ばない。消す順 (中身 → ワークスペース → 端末固有 → 空のフォルダ) は端末の層だけが決める
 */
export type TerminalStorage = BlobSpace & {
  /** フォルダの ID の一覧 (順は問わない) */
  listFolders(): Promise<string[]>
  /** フォルダに端末固有の DB を作る。既にあれば reject */
  createLocalDb(folder: string): Promise<SqlConnection>
  /** フォルダの端末固有の DB を開く。無ければ null */
  openLocalDb(folder: string): Promise<SqlConnection | null>
  /** フォルダの端末固有の DB を消す。無ければ何もしない */
  deleteLocalDb(folder: string): Promise<void>
  /** フォルダにワークスペース DB を作る。既にあれば reject */
  createWorkspaceDb(folder: string): Promise<SqlConnection>
  /** フォルダのワークスペース DB を開く。無ければ null */
  openWorkspaceDb(folder: string): Promise<SqlConnection | null>
  /** フォルダのワークスペース DB を消す。無ければ何もしない */
  deleteWorkspaceDb(folder: string): Promise<void>
  /** フォルダの中身の DB を開く。無ければ作る */
  openBlobDb(folder: string): Promise<SqlConnection>
  /** フォルダの中身の DB を消す。無ければ何もしない */
  deleteBlobDb(folder: string): Promise<void>
  /** DB の 1 つも無いフォルダを消す。DB が残っていれば何もしない */
  deleteFolderIfEmpty(folder: string): Promise<void>
}

/** 本体の側の端末の層が返すハンドル。自分を閉じる口と、接続の設定を替える口と、つながないハンドルの接続を始める口を持たない
 * (閉じるのは端末の層の `remove` と `close` だけ。設定を替えるのは、登録も書き換える `changeConnection` だけ。
 * つながないハンドルをつなぐのは、サーバに作れたときだけ登録を書き換える `connectLocal` だけ) */
export type TerminalHandle = Omit<
  OpenedWorkspace,
  'close' | 'reconnectWith' | 'startConnection' | 'hasWorkspaceId'
>

/**
 * 一覧の項目。識別子はフォルダの ID。開いた項目はハンドルを、開けなかった項目は理由を持つ。
 * 登録を読めない項目 (端末固有の DB が無い・読めない) は、サーバの URL と名前が null
 */
export type TerminalEntry = { id: string } & (
  | {
      status: 'opened'
      /** サーバの URL。つながない項目は null */
      serverUrl: string | null
      workspaceName: string
      /** サーバにつながない項目か */
      local: boolean
      handle: TerminalHandle
    }
  | {
      status: 'failed'
      /** サーバの URL。つながない項目と、登録を読めない項目は null */
      serverUrl: string | null
      workspaceName: string | null
      local: boolean
      reason: OpenFailure
    }
)

/** 端末の層の一覧の変化の event */
export type TerminalEvents = {
  /** 項目を一覧に加えたか、除いたか、項目のサーバの URL を替えた。event を出す時点で、一覧はその変化を反映している */
  changed: { id: string; type: 'added' | 'removed' | 'updated' }
  /** 閉じた (`close` で一覧の項目をすべて除いた後。ハンドルと端末固有の DB が閉じ終わるのは待たない)。1 回だけ出す */
  closed: undefined
}

export type Terminal = Awaited<ReturnType<typeof createTerminal>>

/** 登録を読めた項目が持つもの */
type Registered = {
  /** 同じワークスペースを見分けるキー (`workspaceKey`) */
  key: string
  /** 保存した接続の設定 (`changeConnection` が、`key` と一緒に替える)。パスワードの null は読めない。つながない登録はサーバの設定を持たない */
  settings: StoredConnection | LocalConnection
  /** このフォルダの端末固有の DB (端末の層が持ち、`remove` と `close` で閉じる) */
  local: LocalDb
}

/** 一覧の項目 (端末の層の中で持つもの)。識別子はフォルダの ID */
type Entry = { id: string } & (
  | ({ status: 'opened'; handle: OpenedWorkspace } & Registered)
  | ({ status: 'failed'; reason: OpenFailure } & Registered)
  /** 登録を読めない項目。端末固有の DB を持たない */
  | { status: 'unreadable'; reason: OpenFailure }
)

type RegistrationRow =
  typeof registrationTableDef extends TableDef<string, infer Columns>
    ? ExtractRecordType<Columns>
    : never

const registrationColumns = registrationTableDef.columns
const registrationTable = raw(sqlTableName(registrationTableDef))

/** 用意のときに、フォルダを読んだ結果 */
type FolderRead =
  | { kind: 'ready'; row: RegistrationRow; local: LocalDb }
  /** 作りかけか消しかけ。用意のときに消す */
  | { kind: 'leftover' }
  | { kind: 'unreadable'; reason: OpenFailure }

/**
 * 端末の層 (本体の側)。1 つの端末に登録したワークスペースを、識別子 (フォルダの ID) ごとにまとめて持つ。
 * 登録 (登録した順・接続の設定・開くプラグインの名前・actorId・登録を書いたときの端末の印・ログイン中のユーザ) は、ワークスペースのフォルダの端末固有の DB に 1 行で保存し、
 * 用意のときにフォルダの一覧からすべて開く。
 * 依存先と宣言した索引の提供者まで含めて、同じ名前の別の定義 (プラグインと提供者を通して) が一覧に含まれるなら、何も開く前に reject する。
 * 用意は、登録をすべて開こうとして、どれも決着してから resolve する。開けなかった登録と、登録を読めないフォルダは、理由を持つ「開けなかった」項目として一覧に残る。
 * 作りかけか消しかけのフォルダは、用意のときに消す。用意に失敗したら、開いた DB を閉じてから reject する
 *
 * @param options.plugins 開けるプラグインの定義の一覧
 * @param options.storage 保存先の口
 * @param options.checkReadScope プラグインの読む範囲を検査するか
 * @param options.metering 従量制の回線かを、どう知るか (`setMetered` で知らせるか、知る手段が無いか)
 * @param options.ensurePlugins 登録に足すプラグインの名前の一覧 (省略すると空)。用意で読めた登録の名前の一覧に無ければ後ろに足して開き、開けたら登録の行に書く。足すだけで、消さない
 * @param options.ensurePluginsByFolder フォルダごとに足すプラグインの名前 (省略すると空)。足し方は `ensurePlugins` と同じで、その後ろに足す
 * @param options.deviceMark この端末の印。登録の行の印と違えば、用意で開く前に actorId を振り直す (作り方は呼ぶ側が決め、ここは文字列として比べるだけ)
 * @param options.passwords 登録のパスワードの扱い (平文・鍵・使えない。`registration-password.ts`)
 * @param options.reassignFolders 端末の印によらず、用意で actorId を振り直すフォルダの ID (戻した写しを見つけた。change tauri-data-folder)
 * @param options.onReassigned 振り直しを書き終えたフォルダを知らせる (呼ぶ側が残りの一覧から除く)。失敗はコンソールに出し、用意は続ける
 */
export async function createTerminal({
  plugins,
  storage,
  checkReadScope,
  metering,
  deviceMark,
  passwords,
  ensurePlugins = [],
  ensurePluginsByFolder = new Map(),
  reconnect,
  blobOptions = defaultBlobOptions,
  reassignFolders = new Set(),
  onReassigned,
  firing = null,
}: {
  plugins: readonly PluginDefinition<any>[]
  storage: TerminalStorage
  checkReadScope: boolean
  metering: Metering
  deviceMark: string
  passwords: RegistrationPasswords
  ensurePlugins?: readonly string[]
  /** フォルダの ID → そのフォルダの登録に足すプラグインの名前の一覧 (ユーザーのプラグイン)。開けるプラグインの一覧に無い名前は、その登録を「入っていないプラグイン」にする */
  ensurePluginsByFolder?: ReadonlyMap<string, readonly string[]>
  /** 開くワークスペースの、接続し直す間隔と試行の上限。省略すると既定 */
  reconnect?: ReconnectOptions
  /** 中身 (blob) の口の時計と間隔。省略すると既定 */
  blobOptions?: BlobOptions
  reassignFolders?: ReadonlySet<string>
  onReassigned?: (folder: string) => Promise<void>
  /** 鳴らす土台の保存先の口と、この端末の層のデータのフォルダ (web は 1 つ)。null なら鳴らす一覧を写さない */
  firing?: { port: FiringPort; dataFolder: string } | null
}) {
  // 依存先と宣言した索引の提供者までたどり、同じ名前の別の定義があれば失敗する
  const definitions = new Map(
    [...collectDefinitions([...plugins, userPluginDef])].flatMap(
      ([name, entry]) =>
        entry.kind === 'plugin' ? [[name, entry.def] as const] : []
    )
  )
  const formats = new Map(
    [...definitions].map(([name, def]) => [name, describePluginFormat(def)])
  )
  const events = createTypedEventTarget<TerminalEvents>()
  // 足す一覧の名前は、開けるプラグインの一覧に無ければ、何も開く前に失敗する (アプリの組み立ての誤り)
  for (const name of ensurePlugins) {
    if (!definitions.has(name)) {
      throw new Error(
        `plugin '${name}' to ensure is not in the plugins that can be opened`
      )
    }
  }

  /** 名前の一覧の定義。開けるプラグインの一覧に無い名前があれば例外を投げる */
  function definitionsOf(names: readonly string[]) {
    return names.map((name) => {
      const def = definitions.get(name)
      if (!def) {
        throw new Error(
          `plugin '${name}' is not in the plugins that can be opened`
        )
      }
      return def
    })
  }

  /**
   * フォルダの DB を、中身 → ワークスペース → 端末固有 → 空のフォルダ の順に消す (どれも閉じていること)。
   * 途中で失敗したら、そこで止めて投げる (端末固有の DB を最後に消すので、止まった後に残るものは、用意のときの見分け方で残りと読める)
   */
  async function deleteFolder(folder: string): Promise<void> {
    await storage.deleteBlobDb(folder)
    await storage.deleteWorkspaceDb(folder)
    await storage.deleteLocalDb(folder)
    await storage.deleteFolderIfEmpty(folder)
  }

  /** フォルダに、表のあるワークスペース DB があるか (開く口が空の DB を返したら、無いと同じ) */
  async function hasWorkspaceDb(folder: string): Promise<boolean> {
    const connection = await storage.openWorkspaceDb(folder)
    if (connection === null) {
      return false
    }
    try {
      const store = await openSqlStore(connection)
      const [{ count } = { count: 0 }] = await store.sql`
        SELECT count(*) AS count FROM sqlite_schema
      `.fetch<{ count: number }>()
      return count > 0
    } finally {
      await connection.close()
    }
  }

  /**
   * 用意のときに、フォルダの端末固有の DB を読んで見分ける (design の Decision 4)。
   * 表の 1 つも無い端末固有の DB には何も作らない。作りかけか消しかけと読むのは、行の印か、ワークスペース DB が無いときだけ
   * (行を失ったフォルダを、作りかけと取り違えて消さないため)
   */
  async function readFolder(folder: string): Promise<FolderRead> {
    let local: LocalDb | undefined
    try {
      const connection = await storage.openLocalDb(folder)
      if (connection !== null) {
        local = await prepareLocalDb(connection, 'open', openSqlStore)
      }
    } catch (error) {
      if (!(error instanceof DbMissingError)) {
        return { kind: 'unreadable', reason: failureOf(error) }
      }
    }
    const noRegistration = async (reason: OpenFailure): Promise<FolderRead> =>
      (await hasWorkspaceDb(folder))
        ? { kind: 'unreadable', reason }
        : { kind: 'leftover' }
    try {
      if (!local) {
        return await noRegistration({ kind: 'localMissing' })
      }
      const rows = await local.run(
        (store) => store.table(registrationTableDef).select``
      )
      const [row] = rows
      if (rows.length === 1 && row!.state === 'ready') {
        const ready = { kind: 'ready', row: row!, local } as const
        local = undefined
        return ready
      }
      if (rows.length === 1) {
        return { kind: 'leftover' }
      }
      return rows.length === 0
        ? await noRegistration({
            kind: 'error',
            error: toErrorSummary(
              new Error('the local DB has no registration')
            ),
          })
        : {
            kind: 'unreadable',
            reason: {
              kind: 'error',
              error: toErrorSummary(
                new Error('the local DB has more than one registration')
              ),
            },
          }
    } catch (error) {
      return { kind: 'unreadable', reason: failureOf(error) }
    } finally {
      await local?.close()
    }
  }

  const folders = await storage.listFolders()
  const reads = await Promise.all(
    folders.map(async (folder) => ({ folder, read: await readFolder(folder) }))
  )
  // 作りかけと消しかけを消す。失敗しても用意は続ける (次の用意でまた消す)
  await Promise.all(
    reads.map(async ({ folder, read }) => {
      if (read.kind === 'leftover') {
        await deleteFolder(folder).catch((error: unknown) => {
          console.error('failed to delete a half-made folder', error)
        })
      }
    })
  )
  // このデータのフォルダの、フォルダの無いワークスペースの予約を消す (開けなかったワークスペースの予約は消さない)
  if (firing) {
    await firing.port
      .retain(
        firing.dataFolder,
        reads.flatMap(({ folder, read }) =>
          read.kind === 'leftover' ? [] : [folder]
        )
      )
      .catch((error: unknown) => {
        console.error(
          'failed to remove the firings of removed workspaces',
          error
        )
      })
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  /**
   * 登録の行の端末の印が今の印と違えば (フォルダを別の端末に写した)、開く前に actorId を新しくし、行の actorId と印を 1 つの文で書き換える。
   * 振り直しはどの端末で起きても安全なので、違う理由は問わない (design の Decision 1)。書き換えに失敗したら、古い actorId で開かずに失敗を返す
   */
  async function reassignIfMoved(
    folder: string,
    row: RegistrationRow,
    local: LocalDb
  ): Promise<{ row: RegistrationRow; failure?: Error }> {
    const pending = reassignFolders.has(folder)
    if (row.deviceMark === deviceMark && !pending) {
      return { row }
    }
    const actorId = crypto.randomUUID()
    try {
      await local.run((store) =>
        store.sql`
          UPDATE ${registrationTable}
          SET ${raw(registrationColumns.actorId.name)} = ${actorId},
            ${raw(registrationColumns.deviceMark.name)} = ${deviceMark}
        `.execute()
      )
    } catch (error) {
      return {
        row,
        failure: new Error(
          'failed to give the moved workspace a new actor ID',
          {
            cause: error,
          }
        ),
      }
    }
    console.info(
      pending
        ? 'the folder may be a restored copy; the workspace gets a new actor ID'
        : 'the device mark differs; the workspace gets a new actor ID'
    )
    if (pending) {
      await onReassigned?.(folder).catch((error: unknown) => {
        console.error('failed to record the reassigned folder', error)
      })
    }
    return { row: { ...row, actorId, deviceMark } }
  }
  /**
   * 登録の行の接続の設定を読む。パスワードは `openPassword` で読み (読めなければ null)、鍵があって平文だった列があれば、
   * 開く前に 2 列を暗号文に書き直す (change `os-secret-store` の design の Decision 4。書けなければコンソールに出し、次の用意でまた書く)
   */
  async function readSettings(
    row: RegistrationRow,
    local: LocalDb
  ): Promise<StoredConnection | LocalConnection> {
    // つながない登録は、パスワードの無い印を読まない (文字列での判定は、登録の行の読み書きの 1 か所)
    if (isLocalServerUrl(row.serverUrl)) {
      return { local: { name: row.workspaceName } }
    }
    const server = await openPassword(passwords, row.serverPass)
    const workspace = await openPassword(passwords, row.workspacePass)
    if (
      passwords.kind === 'sealed' &&
      (server.plain || workspace.plain) &&
      server.password !== null &&
      workspace.password !== null
    ) {
      try {
        const columns = await passwordColumns(passwords, {
          serverPass: server.password,
          workspacePass: workspace.password,
        })
        await local.run((store) => writePasswords(store, columns))
      } catch (error) {
        console.error(
          'failed to seal the plain passwords of the registration',
          error
        )
      }
    }
    return {
      server: { url: row.serverUrl, pass: server.password },
      workspace: { name: row.workspaceName, pass: workspace.password },
    }
  }
  const readyFolders = (
    await Promise.all(
      reads.flatMap(({ folder, read }) =>
        read.kind === 'ready'
          ? [
              reassignIfMoved(folder, read.row, read.local).then(
                async (result) => ({
                  folder,
                  local: read.local,
                  ...result,
                  settings: await readSettings(result.row, read.local),
                })
              ),
            ]
          : []
      )
    )
  ).sort(
    (a, b) => a.row.position - b.row.position || compare(a.folder, b.folder)
  )
  const unreadableFolders = reads
    .flatMap(({ folder, read }) =>
      read.kind === 'unreadable' ? [{ folder, reason: read.reason }] : []
    )
    .sort((a, b) => compare(a.folder, b.folder))

  // 振り直しに失敗した登録と、同じキーか同じ actorId の 2 つ目の登録 (正規化が変わったとき・同じ端末の中でフォルダを複製したとき) は、開かずに「その他の失敗」にする
  const keys = new Set<string>()
  const actorIds = new Set<string>()
  const prepared = readyFolders.map(
    ({ folder, row, local, failure, settings }) => {
      const key = workspaceKey(row.serverUrl, row.workspaceName)
      const refused: Error | undefined =
        failure ??
        (keys.has(key)
          ? new AlreadyOpenError()
          : actorIds.has(row.actorId)
            ? new Error('another registration has the same actor ID')
            : undefined)
      keys.add(key)
      actorIds.add(row.actorId)
      return { folder, row, local, settings, key, refused }
    }
  )

  /** 中身の取り寄せの列 (端末に 1 本) */
  const blobDevice = createBlobDevice(storage, metering, blobOptions)
  /** ワークスペースの中身の口に渡すもの */
  const blobsOf = (folder: string, local: LocalDb) => ({
    storage: {
      open: () => storage.openBlobDb(folder),
      delete: () => storage.deleteBlobDb(folder),
    },
    values: local,
    device: blobDevice,
    options: blobOptions,
  })
  const firingOf = (folder: string) =>
    firing
      ? {
          port: firing.port,
          scope: { dataFolder: firing.dataFolder, workspace: folder },
        }
      : null

  /** 次に登録する行の、登録した順の整数 */
  let nextPosition =
    Math.max(0, ...readyFolders.map(({ row }) => row.position)) + 1

  /** 一覧 (登録した順) */
  const entries = new Map<string, Entry>()
  /** 開いている途中か、項目の接続の設定をそれに変えている途中のワークスペースのキー (前のハンドルが閉じ終わるのを待っているものを含む) */
  const opening = new Set<string>()
  /** 外している途中の項目の、キーごとのハンドルの閉じ終わりと、識別子ごとの外し終わり */
  const removingByKey = new Map<string, Promise<void>>()
  const removingById = new Map<string, Promise<void>>()
  /** 途中の `open`・`remove`・`changeConnection` (本体の端末の層の `close` が決着を待つ) */
  const pending = new Set<Promise<unknown>>()
  /** 接続の設定の変更の列 (1 つずつ順に行う) */
  let changing: Promise<unknown> = Promise.resolve()
  /** 本体の端末の層の閉じ終わり。立っていれば閉じた (閉じている途中を含む) */
  let closing: Promise<void> | undefined

  function assertOpen() {
    if (closing) {
      throw new TerminalClosedError()
    }
  }

  function trackPending<T>(promise: Promise<T>): Promise<T> {
    pending.add(promise)
    const forget = () => pending.delete(promise)
    promise.then(forget, forget)
    return promise
  }

  /** 登録の行の状態を書く (1 文。端末固有の DB の列を通る) */
  function writeState(local: LocalDb, state: RegistrationState) {
    return local.run((store) =>
      store.sql`
        UPDATE ${registrationTable}
        SET ${raw(registrationColumns.state.name)} = ${state}
      `.execute()
    )
  }

  /** ログイン中のユーザを登録に保存する。待たずに列に積む (積んだ順に実行され、最後の値が残る) */
  function saveUser(local: LocalDb, user: string | null) {
    local
      .run((store) =>
        store.sql`
          UPDATE ${registrationTable}
          SET ${raw(registrationColumns.user.name)} = ${user}
        `.execute()
      )
      .catch((error: unknown) => {
        console.error('failed to save the logged-in user', error)
      })
  }

  /**
   * 項目を一覧に加える。開いた項目には、ログイン中のユーザを保存するリスナを足し、ハンドルの閉じ終わりで外す
   * (`open` と用意の両方がここを通る。閉じたの知らせで外すと、閉じる途中に終わった `login` の変化を取りこぼす)
   */
  function enter(entry: Entry) {
    entries.set(entry.id, entry)
    if (entry.status !== 'opened') {
      return
    }
    const { handle, local } = entry
    const { abort } = handle.addEventListener('userChanged', ({ detail }) => {
      saveUser(local, detail.user)
    })
    handle.whenClosed().then(abort, abort)
  }

  /** 登録を開く (用意のとき)。開けなければ理由を返す */
  async function openRegistered(
    folder: string,
    row: RegistrationRow,
    settings: StoredConnection | LocalConnection,
    local: LocalDb
  ): Promise<{ handle: OpenedWorkspace } | { reason: OpenFailure }> {
    // 登録の名前の一覧の後ろに、足す一覧とフォルダごとの名前で無いものを渡した順で足す (足した一覧で開けなければ、行は変えない)
    const names = [
      ...new Set([
        ...row.plugins,
        ...ensurePlugins,
        ...(ensurePluginsByFolder.get(folder) ?? []),
      ]),
    ]
    const missing = names.filter((name) => !definitions.has(name))
    if (missing.length > 0) {
      return { reason: { kind: 'missingPlugins', names: missing } }
    }
    try {
      const defs = definitionsOf(names)
      const connection = await storage.openWorkspaceDb(folder)
      if (connection === null) {
        return { reason: { kind: 'missing' } }
      }
      const handle = await openWorkspace({
        connection: settings,
        plugins: defs,
        storage: async () => connection,
        mode: 'open',
        actorId: row.actorId,
        user: row.user,
        checkReadScope,
        reconnect,
        blobs: blobsOf(folder, local),
        firing: firingOf(folder),
      })
      if (names.length !== row.plugins.length) {
        await savePlugins(local, names)
      }
      return { handle }
    } catch (error) {
      return { reason: failureOf(error) }
    }
  }

  /** 足した一覧で開けたことを登録の行に書く。書けなければコンソールに出すだけ (開く組は毎回の用意で決めるので、次の用意でまた書く) */
  async function savePlugins(local: LocalDb, names: readonly string[]) {
    try {
      await local.run((store) =>
        store.sql`
          UPDATE ${registrationTable}
          SET ${raw(registrationColumns.plugins.name)} = ${JSON.stringify(names)}
        `.execute()
      )
    } catch (error) {
      console.error(
        'failed to save the plugins added to the registration',
        error
      )
    }
  }

  // 登録をすべて並行に開き、どれも決着してから登録した順に一覧に加える (加えた event は出さない)
  const results = await Promise.all(
    prepared.map(({ folder, row, settings, local, refused }) =>
      refused
        ? { reason: failureOf(refused) }
        : openRegistered(folder, row, settings, local)
    )
  )
  prepared.forEach(({ folder, settings, local, key }, i) => {
    const result = results[i]!
    const common = {
      id: folder,
      key,
      settings,
      local,
    }
    enter(
      'handle' in result
        ? { ...common, status: 'opened', handle: result.handle }
        : { ...common, status: 'failed', reason: result.reason }
    )
  })
  for (const { folder, reason } of unreadableFolders) {
    enter({ id: folder, status: 'unreadable', reason })
  }

  /**
   * 登録して開く (`open` の中身)。作る順: 端末固有の DB を作って登録の行を作りかけの印で書く → ワークスペース DB を作って開く →
   * 行を使える状態にする。途中で失敗したら、開いたものを閉じてフォルダを消す
   */
  async function register(
    connection: ConnectionSettings | LocalConnection,
    names: readonly string[]
  ): Promise<{ id: string; handle: TerminalHandle }> {
    assertOpen()
    const defs = definitionsOf(names)
    // フォルダの ID を作るのはここだけ。actorId を作るのは、ここ (新しいワークスペース DB は、必ず新しい actorId を持つ) と、用意で端末の印が違ったときの振り直しだけ
    const id = crypto.randomUUID()
    const actorId = crypto.randomUUID()
    if (
      !isLocalConnection(connection) &&
      isLocalServerUrl(connection.server.url)
    ) {
      throw new LocalWorkspaceError()
    }
    // パスワードを書けない (保管庫を使えない) なら、何も作らずに失敗する。暗号文は行を書く前に作る。つながない登録はパスワードの無い印を書く
    const row = isLocalConnection(connection)
      ? {
          serverUrl: localServerUrlOf(id),
          workspaceName: connection.local.name,
          ...noPasswordColumns(),
        }
      : {
          serverUrl: connection.server.url,
          workspaceName: connection.workspace.name,
          ...(await passwordColumns(passwords, {
            serverPass: connection.server.pass,
            workspacePass: connection.workspace.pass,
          })),
        }
    const key = workspaceKey(row.serverUrl, row.workspaceName)
    if (
      opening.has(key) ||
      [...entries.values()].some(
        (entry) => entry.status !== 'unreadable' && entry.key === key
      )
    ) {
      throw new AlreadyOpenError()
    }
    opening.add(key)
    try {
      await removingByKey.get(key)
      let local: LocalDb | undefined
      let handle: OpenedWorkspace | undefined
      try {
        local = await prepareLocalDb(
          await storage.createLocalDb(id),
          'create',
          openSqlStore
        )
        // 順の整数は、行を書く直前に同期的に取る
        const position = nextPosition++
        await local.run((store) =>
          store.table(registrationTableDef).saveAll([
            {
              actorId,
              deviceMark,
              state: 'creating',
              position,
              ...row,
              plugins: [...names],
              user: null,
            },
          ])
        )
        const db = await storage.createWorkspaceDb(id)
        // 失敗したら、openWorkspace が DB を閉じている
        handle = await openWorkspace({
          connection,
          plugins: defs,
          storage: async () => db,
          mode: 'create',
          actorId,
          user: null,
          checkReadScope,
          reconnect,
          blobs: blobsOf(id, local),
          firing: firingOf(id),
        })
        await writeState(local, 'ready')
      } catch (error) {
        await handle?.close().catch(() => {})
        await local?.close().catch(() => {})
        await deleteFolder(id).catch((deleteError: unknown) => {
          console.error(
            'failed to delete the folder of the workspace that failed to open',
            deleteError
          )
        })
        throw error
      }
      enter({
        id,
        key,
        settings: connection,
        local,
        status: 'opened',
        handle,
      })
      events.dispatchEvent('changed', { detail: { id, type: 'added' } })
      return { id, handle }
    } finally {
      opening.delete(key)
    }
  }

  /** 保存した接続の設定を変える (`changeConnection` の中身)。端末固有の DB に書いてから、一覧とハンドルに反映する */
  async function saveConnection(
    id: string,
    change: ConnectionChange
  ): Promise<void> {
    const openedEntry = () => {
      const entry = entries.get(id)
      if (entry?.status !== 'opened') {
        throw new WorkspaceClosedError()
      }
      return entry
    }
    const { key: oldKey, settings, local } = openedEntry()
    // つながない登録は接続の設定を持たない。`local://` の URL には変えない
    if (isLocalConnection(settings) || isLocalServerUrl(change.serverUrl)) {
      throw new LocalWorkspaceError()
    }
    // 読めないパスワード (null) は補えない (change `os-secret-store` の design の Decision 4)
    const serverPass = change.serverPass ?? settings.server.pass
    const workspacePass = change.workspacePass ?? settings.workspace.pass
    if (serverPass === null || workspacePass === null) {
      throw new PasswordRequiredError()
    }
    // 名前は変えない (名前が違えば別のワークスペース)
    const next: ConnectionSettings = {
      server: { url: change.serverUrl, pass: serverPass },
      workspace: { name: settings.workspace.name, pass: workspacePass },
    }
    // 保管庫を使えなければ、端末固有の DB に書かずにその起動の間だけ接続し直す (design の Decision 5)。書くなら暗号文を先に作る
    const columns =
      passwords.kind === 'unavailable'
        ? undefined
        : await passwordColumns(passwords, { serverPass, workspacePass })
    const key = workspaceKey(next.server.url, next.workspace.name)
    // キーが変わるなら、`open` と同じく、重なりを調べて、書き終えるまでキーを取っておく
    const moving = key !== oldKey
    if (moving) {
      if (
        opening.has(key) ||
        [...entries.values()].some(
          (entry) => entry.status !== 'unreadable' && entry.key === key
        )
      ) {
        throw new AlreadyOpenError()
      }
      opening.add(key)
    }
    try {
      if (moving) {
        await removingByKey.get(key)
      }
      if (columns) {
        // パスワードの列を書くのは `writePasswords` だけ (`registration-password.ts` の不変条件)
        await local.run((store) =>
          writePasswords(store, columns, next.server.url)
        )
      }
      // 書く間に外されていたら失敗にする
      const entry = openedEntry()
      entry.key = key
      entry.settings = next
      events.dispatchEvent('changed', { detail: { id, type: 'updated' } })
      entry.handle.reconnectWith(next)
    } finally {
      if (moving) {
        opening.delete(key)
      }
    }
  }

  /**
   * つながない項目をサーバにつなぐ (`connectLocal` の中身。change connect-local-workspace の design の Decision 1)。
   * 検査と暗号文 → サーバに作る (`changing` の列の外) → 列の中で検査し直す → 登録の行の URL とパスワードを書き換える → 項目とハンドル。
   * 作れたときだけ書き換える (作ったワークスペースはまだどの端末の operation も持たず、最初のログインで保存する識別子がほかのワークスペースと混ざらない)
   */
  async function connectLocalEntry(
    id: string,
    connection: LocalConnectInput,
    options: { timeoutMs?: number }
  ): Promise<void> {
    /** 開いたつながない項目と、つないだ後の接続の設定とキー。違えば失敗する */
    const target = () => {
      const entry = entries.get(id)
      if (entry?.status !== 'opened') {
        throw new WorkspaceClosedError()
      }
      if (!isLocalConnection(entry.settings)) {
        throw new AlreadyConnectedError()
      }
      const next: ConnectionSettings = {
        server: { url: connection.serverUrl, pass: connection.serverPass },
        workspace: {
          name: entry.settings.local.name,
          pass: connection.workspacePass,
        },
      }
      const key = workspaceKey(next.server.url, next.workspace.name)
      if (
        opening.has(key) ||
        [...entries.values()].some(
          (other) => other.status !== 'unreadable' && other.key === key
        )
      ) {
        throw new AlreadyOpenError()
      }
      return { entry, next, key }
    }
    if (isLocalServerUrl(connection.serverUrl)) {
      throw new LocalWorkspaceError()
    }
    const { entry, next } = target()
    // 識別子を持つ DB は、どれかのサーバのワークスペースのものになっている (サーバに作る前に断る)
    if (await entry.handle.hasWorkspaceId()) {
      throw new AlreadyConnectedError()
    }
    // 保管庫を使えなければ、作っても登録に書けない。暗号文は作る前に作る (作った後に失敗する道を増やさない)
    const columns = await passwordColumns(passwords, {
      serverPass: connection.serverPass,
      workspacePass: connection.workspacePass,
    })
    await createWorkspaceOnServer(next, options)
    const write = changing.then(async () => {
      // 作る間に外された・別の connectLocal でつながった・同じキーが現れた、を断る (サーバに作ったワークスペースは残る)。
      // 端末の層が閉じ始めていても断らない (閉じる処理がこの決着を待つ)
      const checked = target()
      const { local } = checked.entry
      opening.add(checked.key)
      try {
        await removingByKey.get(checked.key)
        // パスワードの列を書くのは `writePasswords` だけ (`registration-password.ts` の不変条件)
        await local.run((store) =>
          writePasswords(store, columns, checked.next.server.url)
        )
        // 書く間に外されていたら失敗にする
        const opened = entries.get(id)
        if (opened?.status !== 'opened') {
          throw new WorkspaceClosedError()
        }
        opened.key = checked.key
        opened.settings = checked.next
        events.dispatchEvent('changed', { detail: { id, type: 'updated' } })
        opened.handle.startConnection(checked.next)
      } finally {
        opening.delete(checked.key)
      }
    })
    changing = write.catch(() => {})
    await write
  }

  /**
   * 項目を外す (`remove` の中身)。一覧から除いて知らせる → ハンドルを閉じる → 登録の行を消しかけの印にして端末固有の DB を閉じる →
   * 中身 → ワークスペース → 端末固有 → 空のフォルダ の順に消す。途中で失敗したら、そこで止めて reject する (残りは次の用意で消す)。
   * 登録を読めない項目は、印を書かずに DB を消す
   */
  function unregister(entry: Entry): Promise<void> {
    const { id } = entry
    const key = entry.status === 'unreadable' ? undefined : entry.key
    entries.delete(id)
    events.dispatchEvent('changed', { detail: { id, type: 'removed' } })
    const closed =
      entry.status === 'opened' ? entry.handle.close() : Promise.resolve()
    const removed = (async () => {
      await closed
      if (entry.status !== 'unreadable') {
        try {
          await writeState(entry.local, 'removing')
        } finally {
          await entry.local.close()
        }
      }
      // 外したワークスペースの予約を消す (用意し直さなくても鳴らないように)
      await firing?.port
        .clearWorkspace(firing.dataFolder, id)
        .catch((error: unknown) => {
          console.error('failed to remove the firings of the workspace', error)
        })
      await deleteFolder(id)
    })()
    if (key !== undefined) {
      removingByKey.set(key, closed)
    }
    removingById.set(id, removed)
    const forget = () => {
      if (key !== undefined && removingByKey.get(key) === closed) {
        removingByKey.delete(key)
      }
      removingById.delete(id)
    }
    removed.then(forget, forget)
    return removed
  }

  return {
    addEventListener: events.addEventListener,
    /** 開けるプラグインの形式。一覧に無い名前は undefined */
    formatOf(name: string): PluginFormat | undefined {
      return formats.get(name)
    },
    /**
     * 新しいフォルダ (識別子) と新しい actorId で、プラグインの名前の一覧のワークスペースを登録して開き、一覧に加えて `added` を出す。
     * 同じワークスペース (`workspaceKey`) が一覧にあるか (開けなかった項目を含む) 開いている途中なら `AlreadyOpenError` で失敗し、
     * 外している途中なら前のハンドルが閉じ終わるのを待ってから開く (待つ間は開いている途中に数える)。
     * 開けるプラグインの一覧に無い名前があれば、開かずに失敗する。開くか登録に失敗したら、作った DB を閉じてフォルダを消してから失敗する。
     * 閉じた後は `TerminalClosedError` で失敗する
     */
    open(
      connection: ConnectionSettings,
      names: readonly string[]
    ): Promise<{ id: string; handle: TerminalHandle }> {
      return trackPending(register(connection, names))
    },
    /**
     * サーバにつながないワークスペース (change user-plugins) を、名前とプラグインの名前の一覧で登録して開く。
     * 同じ名前を幾つでも登録できる。ほかは `open` と同じ
     */
    openLocal(
      name: string,
      names: readonly string[]
    ): Promise<{ id: string; handle: TerminalHandle }> {
      return trackPending(register({ local: { name } }, names))
    },
    /**
     * 開いた項目の保存した接続の設定 (サーバの URL と 2 つのパスワード) を変え、新しい設定で接続し直す。
     * 端末固有の DB に書けたら、一覧のサーバの URL を替えて `updated` を出し、接続の状態を接続中にしてから resolve する。接続の結果は待たない。
     * 続けて呼んだ変更は 1 つずつ順に行う。書けなければ何も変えずに失敗する。
     * 変えた先が一覧の別の項目か開いている途中のワークスペースと同じなら `AlreadyOpenError` で、
     * 開いた項目が一覧に無いか、書く間に外されたら `WorkspaceClosedError` で、閉じた後は `TerminalClosedError` で失敗する
     */
    async changeConnection(
      id: string,
      change: ConnectionChange
    ): Promise<void> {
      assertOpen()
      const result = changing.then(() => saveConnection(id, change))
      changing = result.catch(() => {})
      await trackPending(result)
    },
    /**
     * つながない開いた項目を、サーバに新しく作ったワークスペースにつなぐ (change connect-local-workspace)。名前は項目の名前のまま。
     * サーバに作れたときだけ、登録の行の URL とパスワードを書き換え、一覧の項目をつながる項目にして `updated` を出し、
     * ハンドルの接続を始めてから resolve する (接続の結果は待たない)。作れなければ (`WorkspaceExistsError`・`ResultUnknownError` など) 何も変えずに失敗する。
     * つながる項目か識別子を持つ項目なら `AlreadyConnectedError`、`local://` の URL なら `LocalWorkspaceError`、保管庫を使えなければ `SecretStoreUnavailableError`、
     * つないだ後が一覧の別の項目か開いている途中と同じなら `AlreadyOpenError`、項目が無いか外されたら `WorkspaceClosedError` で失敗する。
     * 呼んだ時点から、閉じる処理が決着を待つ。閉じた後は `TerminalClosedError` で失敗する
     */
    async connectLocal(
      id: string,
      connection: LocalConnectInput,
      options: { timeoutMs?: number } = {}
    ): Promise<void> {
      assertOpen()
      await trackPending(connectLocalEntry(id, connection, options))
    },
    /** 識別子の開いた項目のハンドル。一覧に無いか、開けなかった項目なら undefined */
    get(id: string): TerminalHandle | undefined {
      const entry = entries.get(id)
      return entry?.status === 'opened' ? entry.handle : undefined
    },
    /** 一覧 (登録した順) */
    list(): TerminalEntry[] {
      return [...entries.values()].map((entry): TerminalEntry => {
        const { id } = entry
        if (entry.status === 'unreadable') {
          return {
            id,
            serverUrl: null,
            workspaceName: null,
            local: false,
            status: 'failed',
            reason: entry.reason,
          }
        }
        const { settings } = entry
        const local = isLocalConnection(settings)
        const serverUrl = local ? null : settings.server.url
        const workspaceName = local
          ? settings.local.name
          : settings.workspace.name
        return entry.status === 'opened'
          ? {
              id,
              serverUrl,
              workspaceName,
              local,
              status: 'opened',
              handle: entry.handle,
            }
          : {
              id,
              serverUrl,
              workspaceName,
              local,
              status: 'failed',
              reason: entry.reason,
            }
      })
    },
    /**
     * 識別子の項目を外す: 一覧から除いて `removed` を出し (外し始めた時点)、開いた項目ならハンドルを閉じ、登録の行を消しかけの印にし、
     * フォルダの DB を消してから resolve する。外している途中の識別子なら、その外し終わりで resolve する。
     * 一覧に無い識別子は何もしない。閉じた後は `TerminalClosedError` で失敗する
     */
    async remove(id: string): Promise<void> {
      assertOpen()
      const entry = entries.get(id)
      if (!entry) {
        await removingById.get(id)
        return
      }
      await trackPending(unregister(entry))
    },
    /** 登録のパスワードの保管庫の状態 (用意の後は変わらない) */
    secretStore(): SecretStoreState {
      return passwords.kind === 'unavailable'
        ? { status: 'unavailable', error: passwords.error }
        : { status: 'available' }
    },
    /**
     * サーバにワークスペースを作る (開かない)。保管庫を使えなければ、作らずに `SecretStoreUnavailableError` で失敗する
     * (作っても登録できず、サーバにだけ残るため)
     */
    async createWorkspaceOnServer(
      connection: ConnectionSettings,
      options?: { timeoutMs?: number }
    ): Promise<void> {
      assertOpen()
      if (passwords.kind === 'unavailable') {
        throw new SecretStoreUnavailableError()
      }
      await createWorkspaceOnServer(connection, options)
    },
    /** この端末の回線が従量制かを知らせる。変わるたびに呼ぶ */
    setMetered(metered: boolean): void {
      blobDevice.setMetered(metered)
    },
    /**
     * 閉じる (本体の側だけの口)。閉じた印を立て、途中の `open`・`remove`・`changeConnection` が決着するのを待ってから (止めない)、
     * 一覧のすべての項目を除いて `removed` を出してから `closed` を出し、開いたハンドルをすべて閉じ、その後に端末固有の DB を閉じる。
     * 登録・ワークスペース DB・端末固有の DB・中身の DB は消さない。
     * 2 回目以降は 1 回目と同じ Promise を返す
     */
    close(): Promise<void> {
      closing ??= (async () => {
        await Promise.allSettled([...pending])
        const all = [...entries.values()]
        for (const { id } of all) {
          entries.delete(id)
          events.dispatchEvent('changed', { detail: { id, type: 'removed' } })
        }
        events.dispatchEvent('closed', { detail: undefined })
        const closed = await Promise.allSettled(
          all.map((entry) =>
            entry.status === 'opened' ? entry.handle.close() : undefined
          )
        )
        blobDevice.close()
        // ハンドルが閉じ終わってから閉じる (閉じる途中に終わった login の保存の文も、閉じる前に列を通り終える)
        await Promise.allSettled(
          all.map((entry) =>
            entry.status === 'unreadable' ? undefined : entry.local.close()
          )
        )
        for (const result of closed) {
          if (result.status === 'rejected') {
            throw result.reason
          }
        }
      })()
      return closing
    },
  }
}
