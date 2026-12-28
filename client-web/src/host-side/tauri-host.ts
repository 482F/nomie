import { importBlobModule } from '@nomie/client-core/user-plugin/blob-module.ts'
import { rustError, startRustHost } from './rust-host.ts'

/*
 * Tauri の PC 版の本体の Worker の入口 (change tauri-data-folder の design の Decision 3・4)。
 * 見えない本体のウィンドウのページ (`tauri/host-page.ts`) が作る。DB は Rust が持ち、ページが Rust のコマンドを中継する。
 * 画面のウィンドウとの通り道も、ページが Rust の中継を取り次ぐ。組み立ては `rust-host.ts` (Android の QuickJS の本体と共に使う)。
 *
 * ページとの約束 (`rust-host.ts` の約束に、次を足す):
 * - このファイルは `{ kind: 'call', id, cmd, args }` で Rust のコマンドを頼み、ページは `{ kind: 'reply', id, ok | error }` で応える
 *   (ページが世代を足す)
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
    pending?.reject(rustError(error))
  } else {
    pending?.resolve(ok)
  }
}

const host = startRustHost({
  call,
  post: (message) => self.postMessage(message),
  importModule: importBlobModule,
})

self.addEventListener('message', ({ data }: MessageEvent) => {
  if ((data as { kind?: unknown } | null)?.kind === 'reply') {
    receiveReply(data as Reply)
  } else {
    host.receive(data)
  }
})

// 一番外のコードの最後の文 (これより前の失敗は、ページの Worker の error になる)
self.postMessage('started')
