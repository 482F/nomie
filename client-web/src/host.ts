import { openSqliteWasm } from '@my/util/sql-store/sqlite-wasm.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import {
  createTerminal,
  type TerminalHandle,
  type TerminalStorage,
} from '@nomie/client-core/terminal.ts'

/*
 * 本体 (DB と接続を持つ側) の組み立て。client-web で本体の側を import するのはこのファイルだけで、
 * このファイルを import できるのは `terminal.ts` だけ (eslint が守る)。
 * 次の change で本体を Worker に移すときは、このファイルを Worker に移して port を渡す形に変える
 */

/**
 * 保存先の口。端末 DB もワークスペース DB もメモリの上で、読み込み直すと消える (永続化は次の change)。
 * 開く口はいつも null (用意のときに開く登録は無い)。消す口は何もしない (メモリの DB は閉じると消える)
 */
const memoryStorage: TerminalStorage = {
  openTerminalDb: () => openSqliteWasm({ type: 'memory' }),
  createWorkspaceDb: () => openSqliteWasm({ type: 'memory' }),
  openWorkspaceDb: async () => null,
  deleteWorkspaceDb: async () => {},
}

/** 失敗の知らせをコンソールに出す (接続の失敗は、開いたワークスペースが出す) */
function reportFailures(handle: TerminalHandle) {
  handle.addEventListener('broken', ({ detail }) => {
    console.error('failed to consume the received operation', detail)
  })
  handle.addEventListener('syncFailed', ({ detail }) => {
    console.warn('failed to communicate with the ally', detail)
  })
  handle.addEventListener('incompatibleAlly', ({ detail }) => {
    console.warn('the ally has an incompatible core format', detail)
  })
}

/** 本体を用意し、境の本体の側を返す。用意で開いた項目と、後で開いた項目の両方に、失敗の知らせのリスナを足す */
async function setupHost() {
  const terminal = await createTerminal({
    plugins: Object.values(builtinPluginDefs),
    storage: memoryStorage,
    // 開発時だけ、プラグインの読む範囲を検査する
    checkReadScope: import.meta.env.DEV,
  })
  for (const entry of terminal.list()) {
    if (entry.status === 'opened') {
      reportFailures(entry.handle)
    }
  }
  terminal.addEventListener('changed', ({ detail }) => {
    const handle = detail.type === 'added' ? terminal.get(detail.id) : undefined
    if (handle) {
      reportFailures(handle)
    }
  })
  return serveTerminal(terminal)
}

const served = setupHost()
// 用意に失敗したら、コンソールに出す (画面の側は状態を受け取れずに待つ。本体の喪失と一緒に次の change で扱う)
served.catch((error: unknown) => {
  console.error('failed to set up the terminal', error)
})

/** 通り道を本体につなぐ。本体の用意の前に渡された通り道は、用意の後につなぐ */
export function connectHost(port: TerminalPort) {
  void served.then(
    (host) => host.connect(port),
    () => {}
  )
}
