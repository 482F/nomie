import { openSqliteWasm } from '@my/util/sql-store/sqlite-wasm.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import { createTerminal } from '@nomie/client-core/terminal.ts'

/*
 * 本体 (DB と接続を持つ側) の組み立て。client-web で本体の側を import するのはこのファイルだけで、
 * このファイルを import できるのは `terminal.ts` だけ (eslint が守る)。
 * 次の change で本体を Worker に移すときは、このファイルを Worker に移して port を渡す形に変える
 */

const terminal = createTerminal({
  plugins: Object.values(builtinPluginDefs),
  // ワークスペース DB はメモリの上 (永続化は次の change)
  storage: () => openSqliteWasm({ type: 'memory' }),
  // 開発時だけ、プラグインの読む範囲を検査する
  checkReadScope: import.meta.env.DEV,
})

// 失敗の知らせをコンソールに出す (接続の失敗は、開いたワークスペースが出す)
terminal.addEventListener('changed', ({ detail }) => {
  const handle = detail.type === 'added' ? terminal.get(detail.id) : undefined
  if (!handle) {
    return
  }
  handle.addEventListener('broken', ({ detail }) => {
    console.error('failed to consume the received operation', detail)
  })
  handle.addEventListener('syncFailed', ({ detail }) => {
    console.warn('failed to communicate with the ally', detail)
  })
  handle.addEventListener('incompatibleAlly', ({ detail }) => {
    console.warn('the ally has an incompatible core format', detail)
  })
})

const served = serveTerminal(terminal)

/** 通り道を本体につなぐ */
export function connectHost(port: TerminalPort) {
  served.connect(port)
}
