import { TerminalClosedError } from '@nomie/client-core/errors.ts'
import { createRustSqlConnection } from '@nomie/client-core/rust-sql.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  packetFromText,
  packetToText,
} from '@nomie/client-core/terminal-channel/text-packet.ts'
import type { TerminalStorage } from '@nomie/client-core/terminal.ts'
import type { ImportModule } from '@nomie/client-core/user-plugin/load.ts'
import { createRustShelfStorage } from '@nomie/client-core/user-plugin/rust-shelf-storage.ts'
import { createPluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import { startHostSide } from './run-host.ts'

/*
 * DB を Rust が持つ本体 (Tauri の PC 版の Worker `tauri-host.ts` と、Android の QuickJS の `engine-host.ts`) が共に使う部分
 * (change tauri-data-folder の design の Decision 3・4、change android-sync-engine の Decision 3)。
 *
 * 外との約束 (入口が運び方を決める):
 * - 外は最初のメッセージで起動の引数を渡し、続けて `{ kind: 'reassign', folders }` (振り直すフォルダの ID) を渡す
 * - 外は画面の通り道を `{ kind: 'relay', t: 'open' | 'msg' | 'closed', ui, p }` で知らせ、このファイルは `{ kind: 'send', to, text }` で送る
 * - 外は `{ kind: 'close' }` で閉じることを頼み、このファイルは閉じ終えたら `{ kind: 'closed' }` を送る
 * - Rust のコマンドは入口の `call` で呼ぶ。誤りは `{ code, message }` で、`rustError` で例外にする
 * - ユーザーのプラグインの写しは、データのフォルダの置き場所 (`shelf_host`) から読み、入口の `importModule` で評価する
 *   (PC の Worker は blob:、QuickJS は名前を付けた module。change tauri-user-plugins)。起動の引数の `userPlugins` が false なら読まない
 */

/** 本体が外に送るメッセージ */
export type FromRustHost =
  | { kind: 'send'; to: string; text: string }
  | { kind: 'closed' }

/** Rust のコマンドを呼ぶ口 */
export type RustCall = <T>(cmd: string, args?: object) => Promise<T>

/** Rust のコマンドの誤りを例外にする (`closed` は端末の層が閉じたことの誤り) */
export function rustError(error: { code: string; message: string }): Error {
  return error.code === 'closed'
    ? new TerminalClosedError()
    : Object.assign(new Error(error.message), { code: error.code })
}

/** 保存先の口 (データのフォルダの暗号化した DB。Rust が持つ) */
function rustStorage(call: RustCall): TerminalStorage {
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

  return {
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
}

/**
 * Rust の DB の本体を組み立てる。返す `receive` に、外からのメッセージ (起動の引数・振り直し・通り道・閉じる頼み) を渡す
 */
export function startRustHost({
  call,
  post,
  importModule,
}: {
  call: RustCall
  post: (message: FromRustHost) => void
  importModule: ImportModule
}) {
  const reassign = Promise.withResolvers<ReadonlySet<string>>()
  let reassignFolders: ReadonlySet<string> = new Set()
  const { setup, served, receiveStart } = startHostSide({
    storage: rustStorage(call),
    gate: reassign.promise,
    reassign: {
      get folders() {
        return reassignFolders
      },
      done: (folder) => call('reassign_done', { folder }),
    },
    userPlugins: {
      shelf: createPluginShelf(
        createRustShelfStorage((op, path, data) =>
          call('shelf_host', { op, path, data })
        )
      ),
      importModule,
    },
  })

  /** 画面のウィンドウごとの通り道 (ラベルで引く) */
  const ports = new Map<string, TerminalPort & { open: boolean }>()

  function openPort(ui: string) {
    const port: TerminalPort & { open: boolean } = {
      open: true,
      onmessage: null,
      postMessage(packet: unknown) {
        if (port.open) {
          post({ kind: 'send', to: ui, text: packetToText(packet) })
        }
      },
    }
    ports.set(ui, port)
    served.connect(port)
  }

  /** 最後の画面が閉じたか、裏の処理が手を離した: 端末の層を閉じ、境の本体の側を終え、閉じ終えたことを送る */
  async function close() {
    try {
      const terminal = await setup.catch(() => undefined)
      await terminal?.close()
    } catch (e) {
      console.error('failed to close the terminal', e)
    }
    await served.end()
    post({ kind: 'closed' })
  }

  return {
    receive(data: unknown) {
      const kind = (data as { kind?: unknown } | null)?.kind
      switch (kind) {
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
    },
  }
}
