import type { SqlConnection } from '@my/util/sql-store/interface.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import { connectTerminal } from '@nomie/client-core/terminal-channel/connect.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import { createTerminal } from '@nomie/client-core/terminal.ts'
import { openMemoryConnection } from './sql-store.ts'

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

/** 接続の `close` が呼ばれた回数を数えるように包む (登録の前後どちらの close も、接続の close を通る) */
export function countCloses(connection: SqlConnection) {
  let count = 0
  const close = connection.close
  connection.close = () => {
    count++
    return close()
  }
  return { connection, closeCount: () => count }
}

/**
 * 本体の端末の層 (保存先は `SQL_YIELD` に合わせた node-sqlite のメモリ DB、読む範囲の検査は有効) と、それを通り道につなぐ境を用意し、
 * 1 本目の通り道の向こうの画面の側の端末の層を返す。`connectAnother` で同じ本体に 2 本目の通り道をつなぐ。
 * 用意 (端末の層の作成) に失敗したら reject する
 *
 * @param options.plugins 開けるプラグインの定義の一覧 (省略するとビルトイン)
 * @param options.storage 保存先を作る手段 (省略すると、`close` を数えるメモリ DB)
 */
export async function setupTerminal(
  options: {
    plugins?: readonly PluginDefinition<any>[]
    storage?: () => Promise<SqlConnection>
  } = {}
) {
  const counted: ReturnType<typeof countCloses>[] = []
  const terminal = createTerminal({
    plugins: options.plugins ?? Object.values(builtinPluginDefs),
    storage:
      options.storage ??
      (async () => {
        const entry = countCloses(openMemoryConnection())
        counted.push(entry)
        return entry.connection
      }),
    checkReadScope: true,
  })
  const served = serveTerminal(terminal)
  const ports: MessagePort[] = []

  async function connectAnother() {
    const { port1, port2 } = new MessageChannel()
    ports.push(port1, port2)
    served.connect(port1)
    return await connectTerminal(port2)
  }

  return {
    terminal: await connectAnother(),
    connectAnother,
    /** 保存先として作った接続ごとの、`close` が呼ばれた回数 (作った順) */
    closeCounts: () => counted.map(({ closeCount }) => closeCount()),
    /** 開いているワークスペースをすべて閉じ、通り道を閉じる */
    async dispose() {
      for (const { id } of terminal.list()) {
        await terminal.close(id)
      }
      for (const port of ports) {
        port.close()
      }
    },
  }
}
