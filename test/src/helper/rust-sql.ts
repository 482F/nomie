/**
 * テストから Rust の DB (sqlcipher の SQLite。client-tauri/src-tauri/store) を呼ぶ。
 * cargo でビルドした `examples/stdio` を子のプロセスで動かし、JSON の行で依頼する (change tauri-data-folder の tasks 2.2・2.6)
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  createRustSqlConnection,
  type RustSqlTransport,
} from '@nomie/client-core/rust-sql.ts'
import type { SqlConnection } from '@my/util/sql-store/interface.ts'

const crateDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../client-tauri/src-tauri'
)

/** テストの鍵 (DB の暗号化を通るが、値に意味は無い) */
const testKey = '11'.repeat(32)

type Pending = {
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}

export type RustSqlServer = {
  transport: RustSqlTransport
  open(
    path: string,
    mode: 'create' | 'open' | 'openOrCreate'
  ): Promise<number | null>
  delete(path: string): Promise<void>
  stop(): void
}

let built = false

/** stdio の口をビルドして起動する */
export function startRustSqlServer(): RustSqlServer {
  if (!built) {
    execFileSync(
      'cargo',
      ['build', '--quiet', '-p', 'nomie-store', '--example', 'stdio'],
      { cwd: crateDir, stdio: 'inherit' }
    )
    built = true
  }
  const child: ChildProcess = spawn(
    join(crateDir, 'target/debug/examples/stdio'),
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const pending = new Map<number, Pending>()
  let nextId = 0
  // 行は \n だけで分ける (readline は U+2028 などでも分けるが、serde_json は U+2028 をそのまま書く)
  let buffered = ''
  child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
    buffered += chunk
    let end: number
    while ((end = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, end)
      buffered = buffered.slice(end + 1)
      receive(line)
    }
  })
  function receive(line: string) {
    const res = JSON.parse(line) as {
      id: number
      ok?: unknown
      error?: { code: string; message: string }
    }
    const p = pending.get(res.id)
    pending.delete(res.id)
    if (res.error) {
      p?.reject(new Error(res.error.message))
    } else {
      p?.resolve(res.ok)
    }
  }
  function call(req: object): Promise<unknown> {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      child.stdin!.write(JSON.stringify({ id, ...req }) + '\n')
    })
  }
  const transport: RustSqlTransport = {
    all: (conn, sql, values, requireTransaction) =>
      call({ op: 'all', conn, sql, values, requireTransaction }) as Promise<
        unknown[]
      >,
    run: async (conn, sql, values, requireTransaction) => {
      await call({ op: 'run', conn, sql, values, requireTransaction })
    },
    close: async (conn) => {
      await call({ op: 'close', conn })
    },
  }
  return {
    transport,
    open: (path, mode) =>
      call({ op: 'open', path, key: testKey, mode }) as Promise<number | null>,
    delete: async (path) => {
      await call({ op: 'delete', path })
    },
    stop: () => child.kill(),
  }
}

let shared: RustSqlServer | undefined

/** プロセスで 1 つの口 (テストのファイルごとに起動しない) */
export function sharedRustSqlServer(): RustSqlServer {
  shared ??= startRustSqlServer()
  return shared
}

/** ファイルを開くか作り、tsutil の接続にする (同期的に返し、開く前の文は開くまで待つ) */
export function openRustConnection(
  path: string,
  beforeCall?: (sql: string) => Promise<void>
): SqlConnection {
  const server = sharedRustSqlServer()
  const opening = server.open(path, 'openOrCreate').then((id) => {
    if (id === null) {
      throw new Error('the Rust database did not open')
    }
    return id
  })
  return createRustSqlConnection(server.transport, opening, { beforeCall })
}
