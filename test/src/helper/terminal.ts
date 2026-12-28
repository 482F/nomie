import type { RegistrationPasswords } from '@nomie/client-core/registration-password.ts'
import type { FiringPort } from '@nomie/client-core/firing/type.ts'
import type { Ringer } from '@nomie/client-core/terminal-channel/type.ts'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import {
  createServer as createTcpServer,
  connect as connectTcp,
  type Socket,
} from 'node:net'
import type { Duplex } from 'node:stream'
import { access, mkdir, mkdtemp, readdir, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { SqlConnection, SqlStore } from '@my/util/sql-store/interface.ts'
import type { Metering } from '@nomie/client-core/blob/blob-device.ts'
import {
  defaultBlobOptions,
  type BlobOptions,
} from '@nomie/client-core/blob/blob-options.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import {
  connectTerminal,
  type ConnectedTerminal,
  type WorkspaceEntry,
  type WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  createWorkspaceOnServer,
  type ReconnectOptions,
} from '@nomie/client-core/workspace.ts'
import {
  createTerminal,
  type TerminalStorage,
} from '@nomie/client-core/terminal.ts'
import { openStatementGatedConnection, openStore } from './sql-store.ts'

/*
 * 本体の端末の層と、Node の MessageChannel の向こうの画面の側の端末の層を用意する。
 * 画面の側のテストはこれを通す (本体の側の module を import できるのは、test ではこのファイルだけ。eslint が守る)
 */

/** 接続を受け付けないサーバの URL (特権のポートなので、どの spec ファイルも bind しない) */
export const unreachableServerUrl = 'ws://localhost:1'

/** 接続を受け付けないサーバの、接続の設定。名前はランダムに作る */
export function unreachableSettings(name: string = crypto.randomUUID()) {
  return {
    server: { url: unreachableServerUrl, pass: 'pass' },
    workspace: { name, pass: 'pass' },
  }
}

/**
 * WebSocket の接続 (握手) だけを受け付け、最初のデータを受けたら、応答せずに接続を切るサーバを立てる。
 * pinipi の client は接続しても何も送らないので、最初のデータはサーバのログインの要求になる。
 * ポートは OS が選ぶ (spec ファイルごとにポートを分けなくてよい)
 */
export function startDroppingServer() {
  return startHandshakeServer({ onData: 'drop' })
}

/**
 * WebSocket の接続 (握手) だけを受け付け、その後に受けたデータには何も応答しない (接続は切らない) サーバを立てる。
 * 受けたデータの数と、開いている接続の数を返す口を持つ
 */
export function startSilentServer() {
  return startHandshakeServer({ onData: 'ignore' })
}

/**
 * TCP の接続と WebSocket の握手の要求を受けるが、握手に答えない (接続は切らない) サーバを立てる。
 * 受け付けた接続の数と、開いている接続の数を返す口を持つ
 */
export function startUnansweringServer() {
  return startHandshakeServer({ onData: 'ignore', handshake: false })
}

/**
 * 握手だけを受け付けるサーバ。最初のデータで接続を切るか (drop)、何もしないか (ignore)。
 * handshake が false なら、握手の要求に答えない
 */
async function startHandshakeServer(options: {
  onData: 'drop' | 'ignore'
  handshake?: boolean
}) {
  const sockets = new Set<Duplex>()
  let received = 0
  let accepted = 0
  const server = createServer()
  server.on('upgrade', (request, socket) => {
    sockets.add(socket)
    accepted++
    socket.once('close', () => sockets.delete(socket))
    // 相手が先に切ったときの ECONNRESET などで、受け手の無い 'error' がプロセスを落とさないように受ける
    socket.on('error', () => {})
    if (options.handshake === false) {
      return
    }
    const key = request.headers['sec-websocket-key']
    if (key === undefined) {
      socket.destroy()
      return
    }
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    )
    socket.on('data', (data: Buffer) => {
      // 閉じる frame (opcode 8) を受けたら、閉じる握手に答える代わりに接続を切る (応答しないサーバでも、相手が閉じた接続は残さない)
      if (((data[0] ?? 0) & 0x0f) === 8) {
        socket.destroy()
        return
      }
      received++
      if (options.onData === 'drop') {
        socket.destroy()
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, 'localhost', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error(`Unexpected server address: ${String(address)}`)
  }
  const url = `ws://localhost:${address.port}`

  return {
    url,
    /** このサーバの接続の設定。名前はランダムに作る */
    settings(name: string = crypto.randomUUID()) {
      return {
        server: { url, pass: 'pass' },
        workspace: { name, pass: 'pass' },
      }
    },
    /** 受け付けた接続の数 (握手の前のものも数える) */
    accepted: () => accepted,
    /** 握手の後に受けたデータの数 (閉じる frame は数えない) */
    received: () => received,
    /** 開いている接続の数 */
    openConnections: () => sockets.size,
    /** 受け付けた接続を切ってから、サーバを止める */
    async close() {
      for (const socket of sockets) {
        socket.destroy()
      }
      await new Promise<void>((resolve, reject) => {
        server.close((e) => (e === undefined ? resolve() : reject(e)))
      })
    },
  }
}

/**
 * 渡した URL の WebSocket サーバへの TCP の中継を立てる。`cut` で中継している接続をすべて切る (そのあとの接続は中継する)。
 * `block` で、そのあとの接続を受けてすぐ切るようにする。
 * `stall` で中継している接続を、開いたまま、どちらの向きにも何も届けないようにする (そのあとの接続は中継する)。
 * 端末とサーバの間の接続が切れることや、応答しなくなることを起こすために使う。ポートは OS が選ぶ
 */
export async function startTcpRelay(targetUrl: string) {
  const target = new URL(targetUrl)
  const sockets = new Set<Socket>()
  const track = (socket: Socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => {})
  }
  const clients = new Set<Socket>()
  let blocked = false
  let holding = false
  const held: (() => void)[] = []
  const server = createTcpServer((client) => {
    if (blocked) {
      client.on('error', () => {})
      client.destroy()
      return
    }
    track(client)
    clients.add(client)
    client.once('close', () => clients.delete(client))
    const relay = () => {
      const upstream = connectTcp(Number(target.port), target.hostname)
      track(upstream)
      client.pipe(upstream)
      upstream.pipe(client)
      client.once('close', () => upstream.destroy())
      upstream.once('close', () => client.destroy())
    }
    if (holding) {
      // 放すまで中継を始めない (端末の側から送ったものは client に溜まる)
      held.push(relay)
      return
    }
    relay()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, 'localhost', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error(`Unexpected server address: ${String(address)}`)
  }
  return {
    url: `ws://localhost:${address.port}`,
    /** 中継している端末の側の接続の数 */
    openConnections: () => clients.size,
    /** true にすると、そのあとの接続を受けてすぐ切る (中継しない) */
    block(value: boolean) {
      blocked = value
    },
    /** true にすると、そのあとの接続を受けたまま中継を始めない。false にすると、溜めた接続の中継を始める */
    hold(value: boolean) {
      holding = value
      if (!value) {
        for (const relay of held.splice(0)) {
          relay()
        }
      }
    },
    /** 受けたまま中継を始めていない接続の数 (`hold`) */
    heldConnections: () => held.length,
    /** 中継している接続を、開いたまま、どちらの向きにも何も届けないようにする (閉じたことも届けない) */
    stall() {
      for (const socket of sockets) {
        socket.unpipe()
        socket.pause()
      }
    },
    /** 中継している接続をすべて切る */
    cut() {
      for (const socket of sockets) {
        socket.destroy()
      }
    },
    /** 中継している接続を切ってから、中継を止める */
    async close() {
      for (const socket of sockets) {
        socket.destroy()
      }
      await new Promise<void>((resolve, reject) => {
        server.close((e) => (e === undefined ? resolve() : reject(e)))
      })
    },
  }
}

/**
 * 本体の `createWorkspaceOnServer` を、境を通さずに直接呼ぶ (上限時間を短くして試すため。境は上限を渡す口を持たない)
 */
export function createWorkspaceOnServerDirect(
  ...args: Parameters<typeof createWorkspaceOnServer>
) {
  return createWorkspaceOnServer(...args)
}

/** 保存先の口の呼び出しの名前 */
type StorageCall = keyof TerminalStorage

/** 接続の文の対象: フォルダの端末固有の DB か、ワークスペース DB か、中身の DB */
type StatementTarget =
  | { localOf: string }
  | { workspaceOf: string }
  | { blobsOf: string }

/** 門で止める箇所: 保存先の口の呼び出しか、口が返した接続の文 */
export type GateTarget =
  | { call: StorageCall }
  | { statementsOf: StatementTarget }

/** 門を通る箇所 */
type GatePoint = { call: StorageCall } | { statementsOf: StatementTarget }

function matches(target: GateTarget, point: GatePoint): boolean {
  if ('call' in target) {
    return 'call' in point && point.call === target.call
  }
  if (!('statementsOf' in point)) {
    return false
  }
  return isDeepStrictEqual(target.statementsOf, point.statementsOf)
}

/**
 * 保存先の口の門。`stop` の後に止める箇所に来た呼び出しを、`release` まで実行の前で待たせ、最初に来たことを `reached` で知らせる。
 * 待ち時間でなく門で順を決めるので、`test` と `test:yield` のどちらでも同じ順になる
 */
function createGate() {
  const stops = new Set<{
    target: GateTarget
    reached: PromiseWithResolvers<void>
    released: PromiseWithResolvers<void>
  }>()
  return {
    stop(target: GateTarget) {
      const stop = {
        target,
        reached: Promise.withResolvers<void>(),
        released: Promise.withResolvers<void>(),
      }
      stops.add(stop)
      return {
        /** 止める箇所に呼び出しが来た */
        reached: stop.reached.promise,
        /** 止めた呼び出しと、以後の呼び出しを通す */
        release() {
          stops.delete(stop)
          stop.released.resolve()
        },
      }
    },
    /** 止める箇所なら、放されるまで待つ */
    async pass(point: GatePoint) {
      for (const stop of [...stops]) {
        if (matches(stop.target, point)) {
          stop.reached.resolve()
          await stop.released.promise
        }
      }
    },
  }
}

/** テストの保存先の口。門・消す口の検査・閉じた回数を持つ */
export type TestStorage = TerminalStorage & {
  gate: ReturnType<typeof createGate>
  /** ワークスペース DB を作ったフォルダ (作った順) */
  createdFolders(): string[]
  /** フォルダのワークスペース DB の、作るか開いて返した接続のうち、閉じ終わっていない数 */
  openCount(folder: string): number
  /** 作るか開いて返したワークスペース DB の接続ごとの、`close` が呼ばれた回数 (返した順) */
  closeCounts(): number[]
  /** 端末固有の DB の接続のうち、閉じ終わっていない数 (フォルダを省くとすべて) */
  localOpenCount(folder?: string): number
  /** フォルダの中身の DB の接続のうち、閉じ終わっていない数 */
  blobOpenCount(folder: string): number
  /** 消す口を失敗させるもの。テストが書き換える */
  failsToDelete: (call: StorageCall, folder: string) => boolean
  /** 端末固有の DB とワークスペース DB の文のうち、失敗させるもの。テストが書き換える */
  failsStatementIn: (
    db: 'local' | 'workspace',
    folder: string,
    sql: string
  ) => boolean
  /** 中身を置く場所の空き。テストが書き換える */
  space: TestSpace
}

/** 中身を置く場所の空き (テストが書き換える値と、口の呼び出しの記録) */
export type TestSpace = {
  /** 保存先が答える空き */
  freeBytes: number | null
  /** 予備の場所があるか */
  reserved: boolean
  /** 予備の場所を取るのに失敗するか */
  failsToReserve: boolean
  /** 中身の DB の文のうち、失敗させるもの */
  failsStatement: (sql: string) => boolean
}

/** 偽の時計 (`vi.useFakeTimers`) に差し替えられる前の setTimeout (接続の閉じ終わりを、偽の時計を進めなくても知らせる) */
const realSetTimeout = globalThis.setTimeout

/** DB の種類ごとの、場所の口 */
type Places = {
  listFolders(): Promise<string[]>
  create(
    db: 'local' | 'workspace',
    folder: string,
    before: (sql: string) => Promise<void>
  ): Promise<SqlConnection>
  open(
    db: 'local' | 'workspace',
    folder: string,
    before: (sql: string) => Promise<void>
  ): Promise<SqlConnection | null>
  openBlobDb(
    folder: string,
    before: (sql: string) => Promise<void>
  ): Promise<SqlConnection>
  delete(db: 'local' | 'workspace' | 'blob', folder: string): Promise<void>
  deleteFolderIfEmpty(folder: string): Promise<void>
}

/**
 * 保存先の口の共通の部分 (門・消す口の検査・閉じた回数)。場所ごとの接続は `places` が開く。
 * 消す口は、そのフォルダのその DB の接続が閉じ終わっていなければ reject する (「開いている DB には呼ばない」を守る。node:sqlite は開いたままのファイルを消しても失敗しない)
 */
function createTestStorage(places: Places): TestStorage {
  const gate = createGate()
  const created: string[] = []
  type Record = {
    db: 'local' | 'workspace' | 'blob'
    folder: string
    closes: number
    closed: boolean
  }
  const records: Record[] = []
  const space: TestSpace = {
    freeBytes: null,
    reserved: false,
    failsToReserve: false,
    failsStatement: () => false,
  }
  let failsToDelete: TestStorage['failsToDelete'] = () => false
  let failsStatementIn: TestStorage['failsStatementIn'] = () => false

  /**
   * 接続の close を数え、閉じ終わりを記録する。
   * 閉じ終わりは 1 つ後のマクロタスクにする: node:sqlite は同期的に閉じるが、本番の保存先 (Worker の sqlite-wasm、Rust) は閉じ終わりを後から知らせる。
   * 閉じ終わりを待たずに次へ進むコード (消す・開き直す・resolve する) を、テストで見つけるため
   */
  function track(
    db: Record['db'],
    folder: string,
    connection: SqlConnection
  ): SqlConnection {
    const record: Record = { db, folder, closes: 0, closed: false }
    records.push(record)
    const close = connection.close
    connection.close = () => {
      record.closes++
      const closing = close().then(
        () => new Promise<void>((resolve) => realSetTimeout(resolve, 0))
      )
      const settle = () => {
        record.closed = true
      }
      closing.then(settle, settle)
      return closing
    }
    return connection
  }
  const openOf = (db: Record['db'], folder?: string) =>
    records.filter(
      (r) =>
        r.db === db &&
        (folder === undefined || r.folder === folder) &&
        !r.closed
    ).length
  const targetOf = (db: Record['db'], folder: string): StatementTarget =>
    db === 'local'
      ? { localOf: folder }
      : db === 'workspace'
        ? { workspaceOf: folder }
        : { blobsOf: folder }
  const beforeOf =
    (db: Record['db'], folder: string) => async (sql: string) => {
      await gate.pass({ statementsOf: targetOf(db, folder) })
      if (db === 'blob' && space.failsStatement(sql)) {
        throw new Error('the disk is full')
      }
      if (db !== 'blob' && failsStatementIn(db, folder, sql)) {
        throw new Error('the statement failed')
      }
    }

  async function deleteDb(call: StorageCall, db: Record['db'], folder: string) {
    await gate.pass({ call })
    if (openOf(db, folder) > 0) {
      throw new Error(`the ${db} DB of ${folder} is still open`)
    }
    if (failsToDelete(call, folder)) {
      throw new Error(`failed to delete the ${db} DB of ${folder}`)
    }
    await places.delete(db, folder)
  }

  return {
    gate,
    createdFolders: () => [...created],
    openCount: (folder) => openOf('workspace', folder),
    closeCounts: () =>
      records
        .filter(({ db }) => db === 'workspace')
        .map(({ closes }) => closes),
    localOpenCount: (folder) => openOf('local', folder),
    blobOpenCount: (folder) => openOf('blob', folder),
    get failsToDelete() {
      return failsToDelete
    },
    set failsToDelete(fn) {
      failsToDelete = fn
    },
    get failsStatementIn() {
      return failsStatementIn
    },
    set failsStatementIn(fn) {
      failsStatementIn = fn
    },
    space,
    async listFolders() {
      await gate.pass({ call: 'listFolders' })
      return places.listFolders()
    },
    async createLocalDb(folder) {
      await gate.pass({ call: 'createLocalDb' })
      return track(
        'local',
        folder,
        await places.create('local', folder, beforeOf('local', folder))
      )
    },
    async openLocalDb(folder) {
      await gate.pass({ call: 'openLocalDb' })
      const connection = await places.open(
        'local',
        folder,
        beforeOf('local', folder)
      )
      return connection === null ? null : track('local', folder, connection)
    },
    deleteLocalDb: (folder) => deleteDb('deleteLocalDb', 'local', folder),
    async createWorkspaceDb(folder) {
      await gate.pass({ call: 'createWorkspaceDb' })
      const connection = await places.create(
        'workspace',
        folder,
        beforeOf('workspace', folder)
      )
      created.push(folder)
      return track('workspace', folder, connection)
    },
    async openWorkspaceDb(folder) {
      await gate.pass({ call: 'openWorkspaceDb' })
      const connection = await places.open(
        'workspace',
        folder,
        beforeOf('workspace', folder)
      )
      return connection === null ? null : track('workspace', folder, connection)
    },
    deleteWorkspaceDb: (folder) =>
      deleteDb('deleteWorkspaceDb', 'workspace', folder),
    async openBlobDb(folder) {
      await gate.pass({ call: 'openBlobDb' })
      return track(
        'blob',
        folder,
        await places.openBlobDb(folder, beforeOf('blob', folder))
      )
    },
    deleteBlobDb: (folder) => deleteDb('deleteBlobDb', 'blob', folder),
    async deleteFolderIfEmpty(folder) {
      await gate.pass({ call: 'deleteFolderIfEmpty' })
      if (failsToDelete('deleteFolderIfEmpty', folder)) {
        throw new Error(`failed to delete the folder ${folder}`)
      }
      await places.deleteFolderIfEmpty(folder)
    },
    async freeBytes() {
      return space.freeBytes
    },
    async reserve() {
      if (space.failsToReserve) {
        throw new Error('the space cannot be reserved')
      }
      space.reserved = true
    },
    async releaseReserve() {
      space.reserved = false
    },
  }
}

/**
 * メモリの保存先の口。フォルダの一覧はいつも空で、開く口はいつも null (メモリの DB は閉じると消えるので、用意し直しても登録は無い)。
 *
 * @param options.connectWorkspace ワークスペース DB の接続を作る (省略すると、`SQL_YIELD` に合わせた node-sqlite のメモリ DB。
 *   渡した接続には、文の門は掛からない)
 */
export function createMemoryStorage(
  options: { connectWorkspace?: () => Promise<SqlConnection> } = {}
): TestStorage {
  const made = new Set<string>()
  return createTestStorage({
    async listFolders() {
      return []
    },
    async create(db, folder, before) {
      const key = `${db}:${folder}`
      if (made.has(key)) {
        throw new Error(`the ${db} DB of ${folder} already exists`)
      }
      made.add(key)
      return db === 'workspace' && options.connectWorkspace
        ? await options.connectWorkspace()
        : openStatementGatedConnection(':memory:', before)
    },
    async open() {
      return null
    },
    async openBlobDb(_, before) {
      return openStatementGatedConnection(':memory:', before)
    },
    async delete(db, folder) {
      made.delete(`${db}:${folder}`)
    },
    async deleteFolderIfEmpty() {},
  })
}

/** DB のファイルを直接開く対象: フォルダの端末固有の DB か、ワークスペース DB か、中身の DB */
export type DbFileTarget = StatementTarget

/**
 * ファイルの保存先の口。一時ディレクトリの下に、フォルダごとのディレクトリを作り、その中に端末固有の DB・ワークスペース DB・中身の DB のファイルを置く
 * (`SQL_YIELD` に合わせた node-sqlite)。作るときは無いことを、開くときはあることを確かめる。`dispose` でディレクトリを消す
 *
 * @param options.beforeWorkspaceStatement ワークスペース DB の文の実行の直前に、フォルダと文を渡して待つ (文を選んで止めるテスト。門の後に待つ)
 */
export async function createFileStorage(
  options: {
    beforeWorkspaceStatement?: (folder: string, sql: string) => Promise<void>
  } = {}
) {
  const dir = await mkdtemp(join(tmpdir(), 'nomie-terminal-'))
  const fileName = { local: 'local', workspace: 'workspace', blob: 'blobs' }
  const pathOf = (db: 'local' | 'workspace' | 'blob', folder: string) =>
    join(dir, folder, `${fileName[db]}.sqlite`)
  const pathOfTarget = (target: DbFileTarget) =>
    'localOf' in target
      ? pathOf('local', target.localOf)
      : 'workspaceOf' in target
        ? pathOf('workspace', target.workspaceOf)
        : pathOf('blob', target.blobsOf)
  async function exists(path: string) {
    return await access(path).then(
      () => true,
      () => false
    )
  }
  function connect(
    db: 'local' | 'workspace',
    folder: string,
    before: (sql: string) => Promise<void>
  ) {
    const hook = options.beforeWorkspaceStatement
    return openStatementGatedConnection(
      pathOf(db, folder),
      db === 'workspace' && hook
        ? async (sql) => {
            await before(sql)
            await hook(folder, sql)
          }
        : before
    )
  }
  const storage = createTestStorage({
    async listFolders() {
      const entries = await readdir(dir, { withFileTypes: true })
      return entries.filter((e) => e.isDirectory()).map((e) => e.name)
    },
    async create(db, folder, before) {
      if (await exists(pathOf(db, folder))) {
        throw new Error(`the ${db} DB of ${folder} already exists`)
      }
      await mkdir(join(dir, folder), { recursive: true })
      return connect(db, folder, before)
    },
    async open(db, folder, before) {
      return (await exists(pathOf(db, folder)))
        ? connect(db, folder, before)
        : null
    },
    async openBlobDb(folder, before) {
      await mkdir(join(dir, folder), { recursive: true })
      return openStatementGatedConnection(pathOf('blob', folder), before)
    },
    async delete(db, folder) {
      const path = pathOf(db, folder)
      await rm(path, { force: true })
      await rm(`${path}-journal`, { force: true })
    },
    async deleteFolderIfEmpty(folder) {
      await rmdir(join(dir, folder)).catch((e: unknown) => {
        const code = (e as { code?: unknown }).code
        if (code !== 'ENOENT' && code !== 'ENOTEMPTY') {
          throw e
        }
      })
    },
  })
  // 広げて写すと、テストが書き換える getter/setter が値に変わるので、同じオブジェクトに足す
  return Object.assign(storage, {
    /** フォルダのディレクトリ */
    folderPath: (folder: string) => join(dir, folder),
    /** フォルダのディレクトリがあるか */
    folderExists: (folder: string) => exists(join(dir, folder)),
    /** ワークスペース DB のファイルがあるか */
    exists: (folder: string) => exists(pathOf('workspace', folder)),
    /** 端末固有の DB のファイルがあるか */
    localExists: (folder: string) => exists(pathOf('local', folder)),
    /** 中身の DB のファイルがあるか */
    blobsExist: (folder: string) => exists(pathOf('blob', folder)),
    /** DB のファイルを消す (門も検査も通らない) */
    deleteDbFile: async (target: DbFileTarget) => {
      const path = pathOfTarget(target)
      await rm(path, { force: true })
      await rm(`${path}-journal`, { force: true })
    },
    /**
     * DB のファイルを直接開く (門も検査も通らない)。テストが記録を書き換え・消し、ログに行を書き足し、表と索引を読む。
     * 使い終えたら閉じる
     */
    openDbFile: async (target: DbFileTarget): Promise<SqlStore> => {
      const path = pathOfTarget(target)
      await mkdir(dirname(path), { recursive: true })
      return openStore(path)
    },
    /** ディレクトリを消す */
    async dispose() {
      await rm(dir, { recursive: true, force: true })
    },
  })
}

/** 画面の側の一覧を、開いた項目はハンドルに、開けなかった項目はそのままにして返す (一覧をハンドルと比べるため) */
export function listHandles(
  terminal: ConnectedTerminal
): (WorkspaceHandle | WorkspaceEntry)[] {
  return terminal
    .list()
    .map((entry) => (entry.status === 'opened' ? entry.handle : entry))
}

/** test の端末の層が既定で使う端末の印 */
export const testDeviceMark = 'test-device'

/**
 * 本体の端末の層 (読む範囲の検査は有効) の用意を始め、その用意の promise を境の本体の側に渡す。用意の決着は待たない。
 * `connect` で通り道をつなぎ、通り道の向こうの画面の側のつなぐ処理を返す (用意が reject した本体にもつなげる)。
 * `end` で境の本体の側を終える。`dispose` で、用意できていれば本体の端末の層を閉じ、通り道を閉じる
 *
 * @param options.plugins 開けるプラグインの定義の一覧 (省略するとビルトイン)
 * @param options.storage 保存先の口 (省略するとメモリ)
 * @param options.deviceMark 端末の印 (省略すると `testDeviceMark`)
 * @param options.passwords 登録のパスワードの扱い (省略すると平文)
 * @param options.ensurePlugins 登録に足すプラグインの名前の一覧 (省略すると空)
 */
export function serveSetup(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    storage?: TerminalStorage
    reconnect?: ReconnectOptions
    metering?: Metering
    blobOptions?: Partial<BlobOptions>
    deviceMark?: string
    passwords?: RegistrationPasswords
    ensurePlugins?: readonly string[]
    ensurePluginsByFolder?: ReadonlyMap<string, readonly string[]>
    firing?: { port: FiringPort; dataFolder: string } | null
    ringer?: Ringer
  } = {}
) {
  const setup = createTerminal({
    plugins: options.plugins ?? Object.values(builtinPluginDefs),
    storage: options.storage ?? createMemoryStorage(),
    checkReadScope: true,
    reconnect: options.reconnect,
    metering: options.metering ?? 'unknown',
    deviceMark: options.deviceMark ?? testDeviceMark,
    passwords: options.passwords ?? { kind: 'plain' },
    ensurePlugins: options.ensurePlugins,
    ensurePluginsByFolder: options.ensurePluginsByFolder,
    blobOptions: { ...defaultBlobOptions, ...options.blobOptions },
    firing: options.firing ?? null,
  })
  const served = serveTerminal(setup, { ringer: options.ringer })
  let ports: MessagePort[] = []

  function closePorts() {
    for (const port of ports) {
      port.close()
    }
    ports = []
  }

  return {
    /** 本体の端末の層の用意 */
    setup,
    /** 通り道をつなぎ、通り道の向こうの画面の側のつなぐ処理を返す */
    connect(): Promise<ConnectedTerminal> {
      const { port1, port2 } = new MessageChannel()
      ports.push(port1, port2)
      served.connect(port1)
      return connectTerminal(port2)
    },
    /**
     * 通り道をつなぎ、画面の側のつなぐ処理と、その通り道が閉じたことを本体に知らせる口と、
     * 閉じた後に画面の側へ届いたメッセージの数を返す
     */
    connectClosable() {
      const { port1, port2 } = new MessageChannel()
      ports.push(port1, port2)
      served.connect(port1)
      const connected = connectTerminal(port2)
      let closed = false
      let afterClose = 0
      port2.addEventListener('message', () => {
        if (closed) {
          afterClose++
        }
      })
      return {
        connected,
        disconnect() {
          closed = true
          served.disconnect(port1)
        },
        receivedAfterClose: () => afterClose,
      }
    },
    /** 渡した通り道 (Worker の向こうの画面の側の port など) を、境の本体の側につなぐ */
    connectPort(port: TerminalPort) {
      served.connect(port)
    },
    /** 境の本体の側を終える (端末の層は閉じない) */
    end: () => served.end(),
    closePorts,
    /** 用意できていれば本体の端末の層を閉じ、通り道を閉じる */
    async dispose() {
      const terminal = await setup.catch(() => undefined)
      await terminal?.close()
      closePorts()
    },
  }
}

/**
 * 本体の端末の層 (読む範囲の検査は有効) と、それを通り道につなぐ境を用意し、1 本目の通り道の向こうの画面の側の端末の層を返す。
 * `connectAnother` で同じ本体に 2 本目の通り道をつなぐ。`restart` で本体の端末の層を閉じ、同じ保存先で用意し直す。
 * `end` で今の境の本体の側を終える。用意 (端末の層の作成) に失敗したら reject する
 *
 * @param options.plugins 開けるプラグインの定義の一覧 (省略するとビルトイン)
 * @param options.storage 保存先の口 (省略するとメモリ)
 * @param options.reconnect 接続し直す間隔と試行の上限 (省略すると既定。用意し直すときも同じ値)
 * @param options.deviceMark 端末の印 (省略すると `testDeviceMark`。`restart` で替えられる)
 * @param options.ensurePlugins 登録に足すプラグインの名前の一覧 (省略すると空。`restart` で替えられる)
 */
export async function setupTerminal(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    storage?: TestStorage
    reconnect?: ReconnectOptions
    metering?: Metering
    blobOptions?: Partial<BlobOptions>
    deviceMark?: string
    passwords?: RegistrationPasswords
    ensurePlugins?: readonly string[]
    /** 鳴らす土台の保存先の口とデータのフォルダ (省略すると写さない。用意し直すときも同じ口) */
    firing?: { port: FiringPort; dataFolder: string } | null
    /** 鳴っている予約を画面の側に知らせるもの (省略すると知らせない) */
    ringer?: Ringer
  } = {}
) {
  const storage = options.storage ?? createMemoryStorage()
  const { reconnect, metering, blobOptions, firing, ringer } = options
  const rest = { storage, reconnect, metering, blobOptions, firing, ringer }
  let plugins = options.plugins ?? Object.values(builtinPluginDefs)
  let deviceMark = options.deviceMark ?? testDeviceMark
  let ensurePlugins = options.ensurePlugins
  let passwords = options.passwords
  let served = serveSetup({
    plugins,
    deviceMark,
    passwords,
    ensurePlugins,
    ...rest,
  })
  let host = await served.setup

  return {
    terminal: await served.connect(),
    connectAnother: () => served.connect(),
    /** 閉じたことを知らせられる通り道をつなぐ (`serveSetup` の `connectClosable`) */
    connectClosable: () => served.connectClosable(),
    storage,
    /** 今の本体の端末の層 */
    host: () => host,
    /** 今の境の本体の側を終える (端末の層は閉じない) */
    end: () => served.end(),
    /**
     * 本体の端末の層を閉じ、同じ保存先の口と、開けるプラグインの一覧と端末の印と登録のパスワードの扱い (渡せば替える) で用意し直し、
     * 新しい通り道の向こうの画面の側の端末の層を返す。用意し直すのに失敗したら reject する (本体は閉じたまま)
     */
    async restart(
      restartOptions: {
        plugins?: readonly PluginDefinition<any>[]
        deviceMark?: string
        passwords?: RegistrationPasswords
        ensurePlugins?: readonly string[]
        /** フォルダごとに足すプラグインの名前 (その用意し直しだけに渡す) */
        ensurePluginsByFolder?: ReadonlyMap<string, readonly string[]>
      } = {}
    ): Promise<ConnectedTerminal> {
      await host.close()
      served.closePorts()
      plugins = restartOptions.plugins ?? plugins
      deviceMark = restartOptions.deviceMark ?? deviceMark
      ensurePlugins = restartOptions.ensurePlugins ?? ensurePlugins
      passwords = restartOptions.passwords ?? passwords
      served = serveSetup({
        plugins,
        deviceMark,
        passwords,
        ensurePlugins,
        ensurePluginsByFolder: restartOptions.ensurePluginsByFolder,
        ...rest,
      })
      host = await served.setup
      return await served.connect()
    },
    /** 本体の端末の層を閉じ (登録とワークスペース DB は消さない)、通り道を閉じる */
    async dispose() {
      await host.close()
      served.closePorts()
    },
  }
}

/**
 * ファイルの保存先の口で `setupTerminal` を用意する。返す `dispose` は、本体の端末の層を閉じてから保存先のディレクトリを消す。
 * 用意に失敗したら、ディレクトリを消してから reject する
 *
 * @param options.beforeWorkspaceStatement `createFileStorage` に渡す (ワークスペース DB の文を選んで止める)
 */
export async function setupFileTerminal(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    reconnect?: ReconnectOptions
    metering?: Metering
    blobOptions?: Partial<BlobOptions>
    deviceMark?: string
    passwords?: RegistrationPasswords
    ensurePlugins?: readonly string[]
    firing?: { port: FiringPort; dataFolder: string } | null
    ringer?: Ringer
  } & Parameters<typeof createFileStorage>[0] = {}
) {
  const { beforeWorkspaceStatement, ...rest } = options
  const storage = await createFileStorage({ beforeWorkspaceStatement })
  try {
    const setup = await setupTerminal({ ...rest, storage })
    return {
      ...setup,
      storage,
      async dispose() {
        await setup.dispose()
        await storage.dispose()
      },
    }
  } catch (error) {
    await storage.dispose()
    throw error
  }
}

/** 保存先の口が最初にワークスペース DB を作ったフォルダ。まだ作っていなければ throw する */
export function firstCreatedFolder(storage: TestStorage): string {
  const [folder] = storage.createdFolders()
  if (folder === undefined) {
    throw new Error('no workspace DB has been created')
  }
  return folder
}

export {
  defaultReconnectOptions,
  reconnectIntervalMs,
  type ReconnectOptions,
} from '@nomie/client-core/workspace.ts'
