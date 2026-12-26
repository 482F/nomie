import { TerminalClosedError } from '@nomie/client-core/errors.ts'
import { createRustSqlConnection } from '@nomie/client-core/rust-sql.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  packetFromText,
  packetToText,
} from '@nomie/client-core/terminal-channel/text-packet.ts'
import type { TerminalStorage } from '@nomie/client-core/terminal.ts'
import { startHostSide } from './run-host.ts'

/*
 * Tauri の PC 版の本体の Worker の入口 (change tauri-data-folder の design の Decision 3・4)。
 * 見えない本体のウィンドウのページ (`tauri/host-page.ts`) が作る。DB は Rust が持ち、ページが Rust のコマンドを中継する。
 * 画面のウィンドウとの通り道も、ページが Rust の中継を取り次ぐ。
 *
 * ページとの約束:
 * - ページは最初のメッセージで起動の引数を送り、続けて `{ kind: 'reassign', folders }` (振り直すフォルダの ID) を送る
 * - このファイルは `{ kind: 'call', id, cmd, args }` で Rust のコマンドを頼み、ページは `{ kind: 'reply', id, ok | error }` で応える
 *   (ページが世代を足す)
 * - ページは画面の通り道を `{ kind: 'relay', t: 'open' | 'msg' | 'closed', ui, p }` で知らせ、このファイルは `{ kind: 'send', to, text }` で送る
 * - ページは `{ kind: 'close' }` で閉じることを頼み、このファイルは閉じ終えたら `{ kind: 'closed' }` を送る
 * - このファイルは、一番外のコードの最後の文で `'started'` を送る
 */

type Reply = {
  kind: 'reply'
  id: number
  ok?: unknown
  error?: { code: string; message: string }
}

let nextCall = 0
const calls = new Map<number, PromiseWithResolvers<unknown>>()

/** Rust のコマンドを、ページに頼んで呼ぶ */
function call<T>(cmd: string, args: object = {}): Promise<T> {
  const id = ++nextCall
  const pending = Promise.withResolvers<unknown>()
  calls.set(id, pending)
  self.postMessage({ kind: 'call', id, cmd, args })
  return pending.promise as Promise<T>
}

function receiveReply({ id, ok, error }: Reply) {
  const pending = calls.get(id)
  calls.delete(id)
  if (error) {
    pending?.reject(
      error.code === 'closed'
        ? new TerminalClosedError()
        : Object.assign(new Error(error.message), { code: error.code })
    )
  } else {
    pending?.resolve(ok)
  }
}

const transport = {
  all: (
    conn: number,
    sql: string,
    values: unknown[],
    requireTransaction: boolean
  ) => call<unknown[]>('db_all', { conn, sql, values, requireTransaction }),
  run: async (
    conn: number,
    sql: string,
    values: unknown[],
    requireTransaction: boolean
  ) => {
    await call('db_run', { conn, sql, values, requireTransaction })
  },
  close: async (conn: number) => {
    await call('db_close', { conn })
  },
}

async function openDb(
  folder: string,
  kind: 'workspace' | 'local' | 'blobs',
  mode: 'create' | 'open' | 'openOrCreate'
) {
  const id = await call<number | null>('db_open', { folder, kind, mode })
  return id === null ? null : createRustSqlConnection(transport, id)
}

async function mustOpen(
  folder: string,
  kind: 'workspace' | 'local' | 'blobs',
  mode: 'create' | 'openOrCreate'
) {
  const connection = await openDb(folder, kind, mode)
  if (!connection) {
    throw new Error('the database did not open')
  }
  return connection
}

/** 保存先の口 (データのフォルダの暗号化した DB。Rust が持つ) */
const rustStorage: TerminalStorage = {
  listFolders: () => call<string[]>('folder_list'),
  createLocalDb: (folder) => mustOpen(folder, 'local', 'create'),
  openLocalDb: (folder) => openDb(folder, 'local', 'open'),
  deleteLocalDb: (folder) => call('db_delete', { folder, kind: 'local' }),
  createWorkspaceDb: (folder) => mustOpen(folder, 'workspace', 'create'),
  openWorkspaceDb: (folder) => openDb(folder, 'workspace', 'open'),
  deleteWorkspaceDb: (folder) =>
    call('db_delete', { folder, kind: 'workspace' }),
  openBlobDb: (folder) => mustOpen(folder, 'blobs', 'openOrCreate'),
  deleteBlobDb: (folder) => call('db_delete', { folder, kind: 'blobs' }),
  deleteFolderIfEmpty: (folder) => call('folder_delete_if_empty', { folder }),
  freeBytes: () => call<number | null>('space_free_bytes'),
  reserve: () => call('space_reserve'),
  releaseReserve: () => call('space_release'),
}

const reassign = Promise.withResolvers<ReadonlySet<string>>()
const { setup, served, receiveStart } = startHostSide({
  storage: rustStorage,
  gate: reassign.promise,
  reassign: {
    get folders() {
      return reassignFolders
    },
    done: (folder) => call('reassign_done', { folder }),
  },
})
let reassignFolders: ReadonlySet<string> = new Set()

/** 画面のウィンドウごとの通り道 (ラベルで引く) */
const ports = new Map<string, TerminalPort & { open: boolean }>()

function openPort(ui: string) {
  const port: TerminalPort & { open: boolean } = {
    open: true,
    onmessage: null,
    postMessage(packet: unknown) {
      if (port.open) {
        self.postMessage({ kind: 'send', to: ui, text: packetToText(packet) })
      }
    },
  }
  ports.set(ui, port)
  served.connect(port)
}

/** 最後の画面のウィンドウが閉じた: 端末の層を閉じ、境の本体の側を終え、閉じ終えたことを送る */
async function close() {
  try {
    const terminal = await setup.catch(() => undefined)
    await terminal?.close()
  } catch (e) {
    console.error('failed to close the terminal', e)
  }
  await served.end()
  self.postMessage({ kind: 'closed' })
}

self.addEventListener('message', ({ data }: MessageEvent) => {
  const kind = (data as { kind?: unknown } | null)?.kind
  switch (kind) {
    case 'reply':
      receiveReply(data as Reply)
      return
    case 'reassign':
      reassignFolders = new Set((data as { folders: string[] }).folders)
      reassign.resolve(reassignFolders)
      return
    case 'relay': {
      const { t, ui, p } = data as { t: string; ui: string; p?: string }
      if (t === 'open') {
        // 読み直した画面のページは、新しい通り道として来る (前の通り道は closed で閉じてある)
        openPort(ui)
      } else if (t === 'msg') {
        ports
          .get(ui)
          ?.onmessage?.({ data: packetFromText(p ?? '') } as MessageEvent)
      } else if (t === 'closed') {
        const port = ports.get(ui)
        if (port) {
          port.open = false
          ports.delete(ui)
          // その通り道が始めた検索・中身を開く待ち・入れる途中の中身を取り消す
          served.disconnect(port)
        }
      }
      return
    }
    case 'close':
      void close()
      return
    default:
      // 最初の、上のどれでもないメッセージが起動の引数
      receiveStart(data)
  }
})

// 一番外のコードの最後の文 (これより前の失敗は、ページの Worker の error になる)
self.postMessage('started')
