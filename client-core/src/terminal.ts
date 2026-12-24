import { createTypedEventTarget } from '@my/util/event/typed-event.ts'
import {
  raw,
  sqlTableName,
  type SqlConnection,
  type SqlStore,
} from '@my/util/sql-store/interface.ts'
import {
  AlreadyOpenError,
  TerminalClosedError,
  WorkspaceClosedError,
} from './errors.ts'
import { reconcileFormats } from './db-format.ts'
import {
  createBlobDevice,
  type BlobSpace,
  type Metering,
} from './blob/blob-device.ts'
import { defaultBlobOptions, type BlobOptions } from './blob/blob-options.ts'
import { internalOwners, registrationsTableDef } from './internal-tables.ts'
import { failureOf } from './open-failure.ts'
import type { OpenFailure } from './terminal-channel/type.ts'
import { describePluginFormat, type PluginFormat } from './plugin-format.ts'
import { userPluginDef } from './plugin/builtin/user/index.ts'
import { collectDefinitions } from './plugin-manager.ts'
import type { PluginDefinition } from './plugin/type.ts'
import {
  openSqlStore,
  openWorkspace,
  type ConnectionChange,
  type ConnectionSettings,
  type OpenedWorkspace,
  type ReconnectOptions,
} from './workspace.ts'
import { workspaceKey } from './workspace-key.ts'

/**
 * 端末の層が受け取る保存先の口。場所の決め方 (ディレクトリやファイルのパス) と保存先の種類は口の実装が決め、
 * 端末の層は actorId だけを渡す
 */
export type TerminalStorage = BlobSpace & {
  /** 端末 DB を開く。無ければ作る */
  openTerminalDb(): Promise<SqlConnection>
  /** actorId の場所にワークスペース DB を作る。既にあれば reject */
  createWorkspaceDb(actorId: string): Promise<SqlConnection>
  /** actorId の場所のワークスペース DB を開く。無ければ null */
  openWorkspaceDb(actorId: string): Promise<SqlConnection | null>
  /** actorId の場所のワークスペース DB を消す。無ければ何もしない。開いている間は呼ばない */
  deleteWorkspaceDb(actorId: string): Promise<void>
  /** actorId の場所の中身の DB を開く。無ければ作る */
  openBlobDb(actorId: string): Promise<SqlConnection>
  /** actorId の場所の中身の DB を消す。無ければ何もしない。開いている間は呼ばない */
  deleteBlobDb(actorId: string): Promise<void>
  /** ワークスペース DB の無い場所に残った中身の DB をすべて消す (外す途中で落ちたか、消すのに失敗した残り) */
  deleteOrphanBlobDbs(): Promise<void>
}

/** 本体の側の端末の層が返すハンドル。自分を閉じる口と、接続の設定を替える口を持たない
 * (閉じるのは端末の層の `remove` と `close` だけ。設定を替えるのは、登録も書き換える `changeConnection` だけ) */
export type TerminalHandle = Omit<OpenedWorkspace, 'close' | 'reconnectWith'>

/** 一覧の項目。開いた項目はハンドルを、開けなかった項目は理由を持つ */
export type TerminalEntry = {
  id: string
  serverUrl: string
  workspaceName: string
} & (
  | { status: 'opened'; handle: TerminalHandle }
  | { status: 'failed'; reason: OpenFailure }
)

/** 端末の層の一覧の変化の event */
export type TerminalEvents = {
  /** 項目を一覧に加えたか、除いたか、項目のサーバの URL を替えた。event を出す時点で、一覧はその変化を反映している */
  changed: { id: string; type: 'added' | 'removed' | 'updated' }
  /** 閉じた (`close` で一覧の項目をすべて除いた後。ハンドルと端末 DB が閉じ終わるのは待たない)。1 回だけ出す */
  closed: undefined
}

export type Terminal = Awaited<ReturnType<typeof createTerminal>>

/**
 * 端末 DB の store。照合の後は、トランザクションを使わない (書き込みはどれも 1 文。並行な `open` やユーザの保存の文を巻き込まないため)。
 * 閉じるのは接続で行う (ワークスペース DB と同じく、閉じる経路を 1 つにする)
 */
type TerminalDbStore = Omit<SqlStore, 'transaction' | 'close'>

/** 一覧の項目 (端末の層の中で持つもの) */
type Entry = {
  id: string
  /** 同じワークスペースを見分けるキー (`workspaceKey`) */
  key: string
  actorId: string
  /** 保存した接続の設定 (`changeConnection` が、`key` と一緒に替える) */
  settings: ConnectionSettings
} & (
  | { status: 'opened'; handle: OpenedWorkspace }
  | { status: 'failed'; reason: OpenFailure }
)

const registrationColumns = registrationsTableDef.columns

/**
 * 端末 DB の接続を store にし、内部の表の一覧の端末 DB の持ち主 (形式の記録の表と登録の表) を照合して用意する。
 * 表が 1 つも無ければ作る経路として扱う (初めての起動と端末 DB を失ったことを区別しない。Decision 1)。
 * 全体の store の型はこの中でだけ使い、`transaction` を除いた型で返す。失敗したら接続を閉じてから reject する
 */
async function prepareTerminalDb(
  connection: SqlConnection
): Promise<TerminalDbStore> {
  try {
    const store: SqlStore = await openSqlStore(connection)
    await reconcileFormats(store, internalOwners.terminal, {
      route: 'createIfEmpty',
    })
    return store
  } catch (error) {
    await connection.close()
    throw error
  }
}

/**
 * 端末の層 (本体の側)。1 つの端末に登録したワークスペースを、識別子ごとにまとめて持つ。
 * 登録 (識別子・接続の設定・開くプラグインの名前・actorId・ログイン中のユーザ) は端末 DB に保存し、用意のときにすべて開く。
 * 依存先と宣言した索引の提供者まで含めて、同じ名前の別の定義 (プラグインと提供者を通して) が一覧に含まれるなら、端末 DB を開く前に reject する。
 * 用意は、登録をすべて開こうとして、どれも決着してから resolve する。開けなかった登録は、理由を持つ「開けなかった」項目として一覧に残る。
 * 用意に失敗したら、開いた DB を閉じてから reject する
 *
 * @param options.plugins 開けるプラグインの定義の一覧
 * @param options.storage 保存先の口
 * @param options.checkReadScope プラグインの読む範囲を検査するか
 * @param options.metering 従量制の回線かを、どう知るか (`setMetered` で知らせるか、知る手段が無いか)
 */
export async function createTerminal({
  plugins,
  storage,
  checkReadScope,
  metering,
  reconnect,
  blobOptions = defaultBlobOptions,
}: {
  plugins: readonly PluginDefinition<any>[]
  storage: TerminalStorage
  checkReadScope: boolean
  metering: Metering
  /** 開くワークスペースの、接続し直す間隔と試行の上限。省略すると既定 */
  reconnect?: ReconnectOptions
  /** 中身 (blob) の口の時計と間隔。省略すると既定 */
  blobOptions?: BlobOptions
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

  const terminalConnection = await storage.openTerminalDb()
  const terminalDb = await prepareTerminalDb(terminalConnection)
  const registrations = terminalDb.table(registrationsTableDef)
  let rows: Awaited<ReturnType<typeof registrations.select>>
  let prepared: {
    row: (typeof rows)[number]
    key: string
    duplicated: boolean
  }[]
  try {
    rows =
      await registrations.select`ORDER BY ${raw(registrationColumns.position.name)}`
    // 同じキーの登録が 2 つあれば (正規化が変わったときなど)、後の登録は開かずに「その他の失敗」にする
    const keys = new Set<string>()
    prepared = rows.map((row) => {
      const key = workspaceKey(row.serverUrl, row.workspaceName)
      const duplicated = keys.has(key)
      keys.add(key)
      return { row, key, duplicated }
    })
  } catch (error) {
    await terminalConnection.close()
    throw error
  }

  /** 中身の取り寄せの列 (端末に 1 本) */
  const blobDevice = createBlobDevice(storage, metering, blobOptions)
  /** ワークスペースの中身の口に渡すもの */
  const blobsOf = (actorId: string) => ({
    storage: {
      open: () => storage.openBlobDb(actorId),
      delete: () => storage.deleteBlobDb(actorId),
    },
    device: blobDevice,
    options: blobOptions,
  })

  /** 次に登録する行の、登録した順の整数 */
  let nextPosition = Math.max(0, ...rows.map(({ position }) => position)) + 1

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

  /** ログイン中のユーザを登録に保存する。待たずに 1 文を出す (出した順に実行され、最後の値が残る) */
  function saveUser(id: string, user: string | null) {
    terminalDb.sql`
      UPDATE ${raw(sqlTableName(registrationsTableDef))}
      SET ${raw(registrationColumns.user.name)} = ${user}
      WHERE ${raw(registrationColumns.id.name)} = ${id}
    `
      .execute()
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
    const { id, handle } = entry
    const { abort } = handle.addEventListener('userChanged', ({ detail }) => {
      saveUser(id, detail.user)
    })
    handle.whenClosed().then(abort, abort)
  }

  /** 登録の行の接続の設定 */
  function settingsOf(row: (typeof rows)[number]): ConnectionSettings {
    return {
      server: { url: row.serverUrl, pass: row.serverPass },
      workspace: { name: row.workspaceName, pass: row.workspacePass },
    }
  }

  /** 登録を開く (用意のとき)。開けなければ理由を返す */
  async function openRegistered(
    row: (typeof rows)[number]
  ): Promise<{ handle: OpenedWorkspace } | { reason: OpenFailure }> {
    try {
      const defs = definitionsOf(row.plugins)
      const connection = await storage.openWorkspaceDb(row.actorId)
      if (connection === null) {
        return { reason: { kind: 'missing' } }
      }
      const handle = await openWorkspace({
        connection: settingsOf(row),
        plugins: defs,
        storage: async () => connection,
        mode: 'open',
        actorId: row.actorId,
        user: row.user,
        checkReadScope,
        reconnect,
        blobs: blobsOf(row.actorId),
      })
      return { handle }
    } catch (error) {
      return { reason: failureOf(error) }
    }
  }

  // 残っても使う側に影響は無いので、失敗しても用意は続ける (次の用意でまた消す)
  await storage.deleteOrphanBlobDbs().catch((error: unknown) => {
    console.error('failed to delete the remaining blob DBs', error)
  })

  // 登録をすべて並行に開き、どれも決着してから登録した順に一覧に加える (加えた event は出さない)
  const results = await Promise.all(
    prepared.map(({ row, duplicated }) =>
      duplicated
        ? { reason: failureOf(new AlreadyOpenError()) }
        : openRegistered(row)
    )
  )
  prepared.forEach(({ row, key }, i) => {
    const result = results[i]!
    const common = {
      id: row.id,
      key,
      actorId: row.actorId,
      settings: settingsOf(row),
    }
    enter(
      'handle' in result
        ? { ...common, status: 'opened', handle: result.handle }
        : { ...common, status: 'failed', reason: result.reason }
    )
  })

  /** 登録して開く (`open` の中身)。Decision 6 の順: DB を作って開いてから、端末 DB に書く */
  async function register(
    connection: ConnectionSettings,
    names: readonly string[]
  ): Promise<{ id: string; handle: TerminalHandle }> {
    assertOpen()
    const defs = definitionsOf(names)
    const key = workspaceKey(connection.server.url, connection.workspace.name)
    if (
      opening.has(key) ||
      [...entries.values()].some((entry) => entry.key === key)
    ) {
      throw new AlreadyOpenError()
    }
    opening.add(key)
    try {
      await removingByKey.get(key)
      // actorId を作るのはここだけ (新しいワークスペース DB は、必ず新しい actorId を持つ)
      const id = crypto.randomUUID()
      const actorId = crypto.randomUUID()
      const db = await storage.createWorkspaceDb(actorId)
      let handle: OpenedWorkspace
      try {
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
          blobs: blobsOf(actorId),
        })
      } catch (error) {
        await discard(actorId)
        throw error
      }
      try {
        // 順の整数は、行を書く直前に同期的に取る (書く文は呼んだ順に実行されるので、一覧の順と揃う)
        const position = nextPosition++
        await registrations.saveAll([
          {
            id: registrationColumns.id.as(id),
            position,
            serverUrl: connection.server.url,
            serverPass: connection.server.pass,
            workspaceName: connection.workspace.name,
            workspacePass: connection.workspace.pass,
            plugins: [...names],
            actorId,
            user: null,
          },
        ])
      } catch (error) {
        await handle.close().catch(() => {})
        await discard(actorId)
        throw error
      }
      enter({
        id,
        key,
        actorId,
        settings: connection,
        status: 'opened',
        handle,
      })
      events.dispatchEvent('changed', { detail: { id, type: 'added' } })
      return { id, handle }
    } finally {
      opening.delete(key)
    }
  }

  /**
   * 開くか登録に失敗したワークスペースの、中身の DB とワークスペース DB を消す (この順。中身の DB だけが残らないように)。
   * 消すのに失敗したら、DB はゴミとして残る (actorId は使い回さない)
   */
  async function discard(actorId: string) {
    for (const remove of [
      () => storage.deleteBlobDb(actorId),
      () => storage.deleteWorkspaceDb(actorId),
    ]) {
      try {
        await remove()
      } catch (error) {
        console.error(
          'failed to delete the DB of the workspace that failed to open',
          error
        )
      }
    }
  }

  /** 保存した接続の設定を変える (`changeConnection` の中身)。端末 DB に書いてから、一覧とハンドルに反映する */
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
    const { key: oldKey, settings } = openedEntry()
    // 名前は変えない (名前が違えば別のワークスペース)
    const next: ConnectionSettings = {
      server: {
        url: change.serverUrl,
        pass: change.serverPass ?? settings.server.pass,
      },
      workspace: {
        name: settings.workspace.name,
        pass: change.workspacePass ?? settings.workspace.pass,
      },
    }
    const key = workspaceKey(next.server.url, next.workspace.name)
    // キーが変わるなら、`open` と同じく、重なりを調べて、書き終えるまでキーを取っておく
    const moving = key !== oldKey
    if (moving) {
      if (
        opening.has(key) ||
        [...entries.values()].some((entry) => entry.key === key)
      ) {
        throw new AlreadyOpenError()
      }
      opening.add(key)
    }
    try {
      if (moving) {
        await removingByKey.get(key)
      }
      await terminalDb.sql`
        UPDATE ${raw(sqlTableName(registrationsTableDef))}
        SET ${raw(registrationColumns.serverUrl.name)} = ${next.server.url},
          ${raw(registrationColumns.serverPass.name)} = ${next.server.pass},
          ${raw(registrationColumns.workspacePass.name)} = ${next.workspace.pass}
        WHERE ${raw(registrationColumns.id.name)} = ${id}
      `.execute()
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
   * 項目を外す (`remove` の中身)。一覧から除いて知らせる → ハンドルを閉じる → 中身の DB を消す → 登録を消す → ワークスペース DB を消す。
   * 中身の DB を消せなくても、残りを消してから、その失敗で reject する (残った中身の DB は、次の用意で消す)
   */
  function unregister(entry: Entry): Promise<void> {
    const { id, key } = entry
    entries.delete(id)
    events.dispatchEvent('changed', { detail: { id, type: 'removed' } })
    const closed =
      entry.status === 'opened' ? entry.handle.close() : Promise.resolve()
    const removed = (async () => {
      await closed
      const [blobs] = await Promise.allSettled([
        storage.deleteBlobDb(entry.actorId),
      ])
      await registrations.delete`WHERE ${raw(registrationColumns.id.name)} = ${id}`
      await storage.deleteWorkspaceDb(entry.actorId)
      if (blobs.status === 'rejected') {
        throw blobs.reason
      }
    })()
    removingByKey.set(key, closed)
    removingById.set(id, removed)
    const forget = () => {
      if (removingByKey.get(key) === closed) {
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
     * 新しい識別子と新しい actorId で、プラグインの名前の一覧のワークスペースを登録して開き、一覧に加えて `added` を出す。
     * 同じワークスペース (`workspaceKey`) が一覧にあるか (開けなかった項目を含む) 開いている途中なら `AlreadyOpenError` で失敗し、
     * 外している途中なら前のハンドルが閉じ終わるのを待ってから開く (待つ間は開いている途中に数える)。
     * 開けるプラグインの一覧に無い名前があれば、開かずに失敗する。開くか登録に失敗したら、作った DB を閉じて消してから失敗する。
     * 閉じた後は `TerminalClosedError` で失敗する
     */
    open(
      connection: ConnectionSettings,
      names: readonly string[]
    ): Promise<{ id: string; handle: TerminalHandle }> {
      return trackPending(register(connection, names))
    },
    /**
     * 開いた項目の保存した接続の設定 (サーバの URL と 2 つのパスワード) を変え、新しい設定で接続し直す。
     * 端末 DB に書けたら、一覧のサーバの URL を替えて `updated` を出し、接続の状態を接続中にしてから resolve する。接続の結果は待たない。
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
    /** 識別子の開いた項目のハンドル。一覧に無いか、開けなかった項目なら undefined */
    get(id: string): TerminalHandle | undefined {
      const entry = entries.get(id)
      return entry?.status === 'opened' ? entry.handle : undefined
    },
    /** 一覧 (登録した順) */
    list(): TerminalEntry[] {
      return [...entries.values()].map(
        ({ id, settings, ...entry }): TerminalEntry => {
          const serverUrl = settings.server.url
          const workspaceName = settings.workspace.name
          return entry.status === 'opened'
            ? {
                id,
                serverUrl,
                workspaceName,
                status: 'opened',
                handle: entry.handle,
              }
            : {
                id,
                serverUrl,
                workspaceName,
                status: 'failed',
                reason: entry.reason,
              }
        }
      )
    },
    /**
     * 識別子の項目を外す: 一覧から除いて `removed` を出し (外し始めた時点)、開いた項目ならハンドルを閉じ、登録を端末 DB から消し、
     * 中身の DB とワークスペース DB を消してから resolve する。外している途中の識別子なら、その外し終わりで resolve する。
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
    /** この端末の回線が従量制かを知らせる。変わるたびに呼ぶ */
    setMetered(metered: boolean): void {
      blobDevice.setMetered(metered)
    },
    /**
     * 閉じる (本体の側だけの口)。閉じた印を立て、途中の `open`・`remove`・`changeConnection` が決着するのを待ってから (止めない)、
     * 一覧のすべての項目を除いて `removed` を出してから `closed` を出し、開いたハンドルをすべて閉じ、端末 DB を閉じる。登録・ワークスペース DB・中身の DB は消さない。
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
        // ハンドルが閉じ終わってから閉じる (閉じる途中に終わった login の保存の文も、閉じる前に終わる)
        await terminalConnection.close()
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
