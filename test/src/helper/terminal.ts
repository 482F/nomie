import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import {
  createServer as createTcpServer,
  connect as connectTcp,
  type Socket,
} from 'node:net'
import type { Duplex } from 'node:stream'
import { access, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import {
  openConnection,
  openStatementGatedConnection,
  openStore,
} from './sql-store.ts'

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
  const server = createTcpServer((client) => {
    if (blocked) {
      client.on('error', () => {})
      client.destroy()
      return
    }
    track(client)
    clients.add(client)
    client.once('close', () => clients.delete(client))
    const upstream = connectTcp(Number(target.port), target.hostname)
    track(upstream)
    client.pipe(upstream)
    upstream.pipe(client)
    client.once('close', () => upstream.destroy())
    upstream.once('close', () => client.destroy())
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

/** 接続の文の対象: 端末 DB か、actorId を指定したワークスペース DB か中身の DB */
type StatementTarget = 'terminal' | { actorId: string } | { blobsOf: string }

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
  /** 作ったワークスペース DB の actorId (作った順) */
  createdActorIds(): string[]
  /** actorId のワークスペース DB の、作るか開いて返した接続のうち、閉じ終わっていない数 */
  openCount(actorId: string): number
  /** 作るか開いて返したワークスペース DB の接続ごとの、`close` が呼ばれた回数 (返した順) */
  closeCounts(): number[]
  /** 端末 DB の接続のうち、閉じ終わっていない数 */
  terminalOpenCount(): number
  /** actorId の中身の DB の接続のうち、閉じ終わっていない数 */
  blobOpenCount(actorId: string): number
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

/**
 * 保存先の口の共通の部分 (門・消す口の検査・閉じた回数)。`open` は場所ごとの接続を開く (門の掛かる node-sqlite か、テストが渡す接続)。
 * 消す口は、その actorId の接続が閉じ終わっていなければ reject する (「開いている間は呼ばない」を守る。node:sqlite は開いたままのファイルを消しても失敗しない)
 */
function createTestStorage(places: {
  openTerminalDb(before: () => Promise<void>): Promise<SqlConnection>
  createWorkspaceDb(
    actorId: string,
    before: () => Promise<void>
  ): Promise<SqlConnection>
  openWorkspaceDb(
    actorId: string,
    before: () => Promise<void>
  ): Promise<SqlConnection | null>
  deleteWorkspaceDb(actorId: string): Promise<void>
  openBlobDb(
    actorId: string,
    before: (sql: string) => Promise<void>
  ): Promise<SqlConnection>
  deleteBlobDb(actorId: string): Promise<void>
  deleteOrphanBlobDbs(): Promise<void>
}): TestStorage {
  const gate = createGate()
  const created: string[] = []
  const connections: {
    actorId: string
    closes: number
    closed: boolean
  }[] = []

  /** 中身の DB の接続の close の数と閉じ終わり */
  const blobConnections: {
    actorId: string
    closes: number
    closed: boolean
  }[] = []
  const space: TestSpace = {
    freeBytes: null,
    reserved: false,
    failsToReserve: false,
    failsStatement: () => false,
  }

  /** 端末 DB の接続の close の数と閉じ終わり */
  const terminalConnections: { closes: number; closed: boolean }[] = []

  /** ワークスペース DB の接続の close を数え、閉じ終わりを記録する */
  function track(actorId: string, connection: SqlConnection) {
    const record = { actorId, closes: 0, closed: false }
    connections.push(record)
    return recordClose(record, connection)
  }

  /** 接続の close を数え、閉じ終わりを記録する */
  function recordClose(
    record: { closes: number; closed: boolean },
    connection: SqlConnection
  ) {
    const close = connection.close
    connection.close = () => {
      record.closes++
      const closing = close()
      const settle = () => {
        record.closed = true
      }
      closing.then(settle, settle)
      return closing
    }
    return connection
  }
  const statementsOf = (target: StatementTarget) => () =>
    gate.pass({ statementsOf: target })

  return {
    gate,
    createdActorIds: () => [...created],
    openCount: (actorId) =>
      connections.filter((c) => c.actorId === actorId && !c.closed).length,
    closeCounts: () => connections.map(({ closes }) => closes),
    terminalOpenCount: () =>
      terminalConnections.filter(({ closed }) => !closed).length,
    async openTerminalDb() {
      await gate.pass({ call: 'openTerminalDb' })
      const record = { closes: 0, closed: false }
      terminalConnections.push(record)
      return recordClose(
        record,
        await places.openTerminalDb(statementsOf('terminal'))
      )
    },
    async createWorkspaceDb(actorId) {
      await gate.pass({ call: 'createWorkspaceDb' })
      const connection = await places.createWorkspaceDb(
        actorId,
        statementsOf({ actorId })
      )
      created.push(actorId)
      return track(actorId, connection)
    },
    async openWorkspaceDb(actorId) {
      await gate.pass({ call: 'openWorkspaceDb' })
      const connection = await places.openWorkspaceDb(
        actorId,
        statementsOf({ actorId })
      )
      return connection === null ? null : track(actorId, connection)
    },
    async deleteWorkspaceDb(actorId) {
      await gate.pass({ call: 'deleteWorkspaceDb' })
      if (connections.some((c) => c.actorId === actorId && !c.closed)) {
        throw new Error(`the workspace DB of ${actorId} is still open`)
      }
      await places.deleteWorkspaceDb(actorId)
    },
    blobOpenCount: (actorId) =>
      blobConnections.filter((c) => c.actorId === actorId && !c.closed).length,
    space,
    async openBlobDb(actorId) {
      await gate.pass({ call: 'openBlobDb' })
      const record = { actorId, closes: 0, closed: false }
      blobConnections.push(record)
      const pass = statementsOf({ blobsOf: actorId })
      return recordClose(
        record,
        await places.openBlobDb(actorId, async (sql) => {
          await pass()
          if (space.failsStatement(sql)) {
            throw new Error('the disk is full')
          }
        })
      )
    },
    async deleteBlobDb(actorId) {
      await gate.pass({ call: 'deleteBlobDb' })
      if (blobConnections.some((c) => c.actorId === actorId && !c.closed)) {
        throw new Error(`the blob DB of ${actorId} is still open`)
      }
      await places.deleteBlobDb(actorId)
    },
    async deleteOrphanBlobDbs() {
      await gate.pass({ call: 'deleteOrphanBlobDbs' })
      await places.deleteOrphanBlobDbs()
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
 * メモリの保存先の口 (端末 DB もメモリ)。開く口はいつも null (メモリの DB は閉じると消えるので、用意し直しても登録は無い)。
 *
 * @param options.connectWorkspace ワークスペース DB の接続を作る (省略すると、`SQL_YIELD` に合わせた node-sqlite のメモリ DB。
 *   渡した接続には、文の門は掛からない)
 */
export function createMemoryStorage(
  options: { connectWorkspace?: () => Promise<SqlConnection> } = {}
): TestStorage {
  const actorIds = new Set<string>()
  return createTestStorage({
    async openTerminalDb(before) {
      return openConnection(':memory:', before)
    },
    async createWorkspaceDb(actorId, before) {
      if (actorIds.has(actorId)) {
        throw new Error(`the workspace DB of ${actorId} already exists`)
      }
      actorIds.add(actorId)
      return options.connectWorkspace
        ? await options.connectWorkspace()
        : openConnection(':memory:', before)
    },
    async openWorkspaceDb() {
      return null
    },
    async deleteWorkspaceDb(actorId) {
      actorIds.delete(actorId)
    },
    async openBlobDb(_, before) {
      return openStatementGatedConnection(':memory:', before)
    },
    async deleteBlobDb() {},
    async deleteOrphanBlobDbs() {},
  })
}

/** DB のファイルを直接開く対象: 端末 DB か、actorId のワークスペース DB か中身の DB */
export type DbFileTarget = StatementTarget

/**
 * ファイルの保存先の口。一時ディレクトリの下に、端末 DB と、actorId ごとのワークスペース DB のファイルを置く (`SQL_YIELD` に合わせた node-sqlite)。
 * 作るときは無いことを、開くときはあることを確かめる。`dispose` でディレクトリを消す
 *
 * @param options.beforeWorkspaceStatement ワークスペース DB の文の実行の直前に、actorId と文を渡して待つ (文を選んで止めるテスト。門の後に待つ)
 */
export async function createFileStorage(
  options: {
    beforeWorkspaceStatement?: (actorId: string, sql: string) => Promise<void>
  } = {}
) {
  const dir = await mkdtemp(join(tmpdir(), 'nomie-terminal-'))
  const pathOf = (target: DbFileTarget) =>
    join(
      dir,
      target === 'terminal'
        ? 'terminal.sqlite'
        : 'actorId' in target
          ? `workspace-${target.actorId}.sqlite`
          : `blobs-${target.blobsOf}.sqlite`
    )
  /** ワークスペース DB のファイルの接続を開く */
  function openWorkspaceFile(actorId: string, before: () => Promise<void>) {
    const path = pathOf({ actorId })
    const hook = options.beforeWorkspaceStatement
    return hook
      ? openStatementGatedConnection(path, async (sql) => {
          await before()
          await hook(actorId, sql)
        })
      : openConnection(path, before)
  }
  async function exists(path: string) {
    return await access(path).then(
      () => true,
      () => false
    )
  }
  async function deleteFile(target: DbFileTarget) {
    const path = pathOf(target)
    await rm(path, { force: true })
    await rm(`${path}-journal`, { force: true })
  }
  const storage = createTestStorage({
    async openTerminalDb(before) {
      return openConnection(pathOf('terminal'), before)
    },
    async createWorkspaceDb(actorId, before) {
      const path = pathOf({ actorId })
      if (await exists(path)) {
        throw new Error(`the workspace DB of ${actorId} already exists`)
      }
      return openWorkspaceFile(actorId, before)
    },
    async openWorkspaceDb(actorId, before) {
      const path = pathOf({ actorId })
      return (await exists(path)) ? openWorkspaceFile(actorId, before) : null
    },
    deleteWorkspaceDb: (actorId) => deleteFile({ actorId }),
    async openBlobDb(actorId, before) {
      return openStatementGatedConnection(pathOf({ blobsOf: actorId }), before)
    },
    deleteBlobDb: (blobsOf) => deleteFile({ blobsOf }),
    async deleteOrphanBlobDbs() {
      for (const name of await readdir(dir)) {
        const actorId = /^blobs-(.*)\.sqlite$/.exec(name)?.[1]
        if (actorId !== undefined && !(await exists(pathOf({ actorId })))) {
          await deleteFile({ blobsOf: actorId })
        }
      }
    },
  })
  return {
    ...storage,
    /** ワークスペース DB のファイルがあるか */
    exists: (actorId: string) => exists(pathOf({ actorId })),
    /** 中身の DB のファイルがあるか */
    blobsExist: (actorId: string) => exists(pathOf({ blobsOf: actorId })),
    /**
     * DB のファイルを直接開く (門も検査も通らない)。テストが記録を書き換え・消し、ログに行を書き足し、表と索引を読む。
     * 使い終えたら閉じる
     */
    openDbFile: (target: DbFileTarget): Promise<SqlStore> =>
      openStore(pathOf(target)),
    /** ディレクトリを消す */
    async dispose() {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** 画面の側の一覧を、開いた項目はハンドルに、開けなかった項目はそのままにして返す (一覧をハンドルと比べるため) */
export function listHandles(
  terminal: ConnectedTerminal
): (WorkspaceHandle | WorkspaceEntry)[] {
  return terminal
    .list()
    .map((entry) => (entry.status === 'opened' ? entry.handle : entry))
}

/**
 * 本体の端末の層 (読む範囲の検査は有効) の用意を始め、その用意の promise を境の本体の側に渡す。用意の決着は待たない。
 * `connect` で通り道をつなぎ、通り道の向こうの画面の側のつなぐ処理を返す (用意が reject した本体にもつなげる)。
 * `end` で境の本体の側を終える。`dispose` で、用意できていれば本体の端末の層を閉じ、通り道を閉じる
 *
 * @param options.plugins 開けるプラグインの定義の一覧 (省略するとビルトイン)
 * @param options.storage 保存先の口 (省略するとメモリ)
 */
export function serveSetup(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    storage?: TerminalStorage
    reconnect?: ReconnectOptions
    metering?: Metering
    blobOptions?: Partial<BlobOptions>
  } = {}
) {
  const setup = createTerminal({
    plugins: options.plugins ?? Object.values(builtinPluginDefs),
    storage: options.storage ?? createMemoryStorage(),
    checkReadScope: true,
    reconnect: options.reconnect,
    metering: options.metering ?? 'unknown',
    blobOptions: { ...defaultBlobOptions, ...options.blobOptions },
  })
  const served = serveTerminal(setup)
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
 */
export async function setupTerminal(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    storage?: TestStorage
    reconnect?: ReconnectOptions
    metering?: Metering
    blobOptions?: Partial<BlobOptions>
  } = {}
) {
  const storage = options.storage ?? createMemoryStorage()
  const { reconnect, metering, blobOptions } = options
  const rest = { storage, reconnect, metering, blobOptions }
  let plugins = options.plugins ?? Object.values(builtinPluginDefs)
  let served = serveSetup({ plugins, ...rest })
  let host = await served.setup

  return {
    terminal: await served.connect(),
    connectAnother: () => served.connect(),
    storage,
    /** 今の本体の端末の層 */
    host: () => host,
    /** 今の境の本体の側を終える (端末の層は閉じない) */
    end: () => served.end(),
    /**
     * 本体の端末の層を閉じ、同じ保存先の口と、開けるプラグインの一覧 (渡せば替える) で用意し直し、
     * 新しい通り道の向こうの画面の側の端末の層を返す。用意し直すのに失敗したら reject する (本体は閉じたまま)
     */
    async restart(
      restartOptions: { plugins?: readonly PluginDefinition<any>[] } = {}
    ): Promise<ConnectedTerminal> {
      await host.close()
      served.closePorts()
      plugins = restartOptions.plugins ?? plugins
      served = serveSetup({ plugins, ...rest })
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

/** 保存先の口が最初に作ったワークスペース DB の actorId。まだ作っていなければ throw する */
export function firstCreatedActorId(storage: TestStorage): string {
  const [actorId] = storage.createdActorIds()
  if (actorId === undefined) {
    throw new Error('no workspace DB has been created')
  }
  return actorId
}

export {
  defaultReconnectOptions,
  reconnectIntervalMs,
  type ReconnectOptions,
} from '@nomie/client-core/workspace.ts'
