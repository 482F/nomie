import { readHostStart, type HostStart } from '@nomie/client-core/host-start.ts'
import { loadUserPlugins } from '@nomie/client-core/user-plugin/host-load.ts'
import type { ImportModule } from '@nomie/client-core/user-plugin/load.ts'
import type { PluginShelf } from '@nomie/client-core/user-plugin/shelf.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { FiringPort } from '@nomie/client-core/firing/type.ts'
import { serveTerminal } from '@nomie/client-core/terminal-channel/serve.ts'
import type { Ringer } from '@nomie/client-core/terminal-channel/type.ts'
import {
  createTerminal,
  type TerminalHandle,
  type TerminalStorage,
} from '@nomie/client-core/terminal.ts'

/*
 * 本体の Worker の入口 (web 版の `host.ts`、Tauri の PC 版の `host-side/tauri-host.ts`) が共に使う、本体の組み立て
 * (change tauri-data-folder の design の Decision 3)。保存先の口と、用意を始めてよい時 (web 版はタブの引き継ぎのロック) は入口が決める。
 * このファイルは本体の入口からだけ import する (eslint が守る)
 */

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

/** 本体の端末の層を用意する。用意で開いた項目と、後で開いた項目の両方に、失敗の知らせのリスナを足す */
async function setupTerminal(
  storage: TerminalStorage,
  start: HostStart,
  reassign: {
    folders: ReadonlySet<string>
    done: (folder: string) => Promise<void>
  },
  userPlugins: UserPluginSource | null,
  firing: HostFiring | null
) {
  const builtins = Object.values(builtinPluginDefs)
  // ユーザーのプラグインの写し (change user-plugins)。置き場所の無い入口 (Tauri) と、URL の safe で開いたときは読まない
  const user =
    userPlugins !== null && start.userPlugins
      ? await loadUserPlugins({ ...userPlugins, builtins })
      : { plugins: [], ensurePluginsByFolder: new Map<string, string[]>() }
  const terminal = await createTerminal({
    plugins: [...builtins, ...user.plugins],
    storage,
    // 開発時だけ、プラグインの読む範囲を検査する
    checkReadScope: import.meta.env.DEV,
    // ブラウザには、従量制の回線かを確かに知る手段が無い
    metering: 'unknown',
    deviceMark: start.deviceMark,
    passwords: start.passwords,
    // ビルトインのプラグインは、どの登録でも開く (コードの更新で足したビルトインを、今の登録にも足す)
    ensurePlugins: Object.keys(builtinPluginDefs),
    // 写しを使うワークスペースに選んだフォルダには、その写しのプラグインを足す
    ensurePluginsByFolder: user.ensurePluginsByFolder,
    reassignFolders: reassign.folders,
    onReassigned: reassign.done,
    firing: firing && { port: firing.port, dataFolder: firing.dataFolder },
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
  return terminal
}

/** 鳴らす土台の保存先の口と、鳴っている予約をページに知らせるもの、この本体のデータのフォルダ (web 版の入口が渡す) */
export type HostFiring = {
  port: FiringPort
  ringer: Ringer | null
  dataFolder: string
}

/** ユーザーのプラグインの写しの置き場所と、module のテキストを評価する関数 (web 版の入口が渡す) */
export type UserPluginSource = {
  shelf: PluginShelf
  importModule: ImportModule
}

/**
 * 本体を組み立てる。起動の引数 (ページの最初の、通り道でないメッセージ) を `receiveStart` で受け、`gate` が resolve してから端末の層を用意する。
 * 用意の結果 (失敗を含む) は、境の本体の側がつないだ通り道に知らせる
 */
export function startHostSide({
  storage,
  gate,
  reassign = { folders: new Set(), done: async () => {} },
  userPlugins = null,
  firing = null,
}: {
  storage: TerminalStorage
  gate: Promise<unknown>
  reassign?: {
    folders: ReadonlySet<string>
    done: (folder: string) => Promise<void>
  }
  /** ユーザーのプラグインの写し。無い入口 (Tauri) は null */
  userPlugins?: UserPluginSource | null
  /** 鳴らす土台。無い入口 (今の Tauri) は null */
  firing?: HostFiring | null
}) {
  const hostStart = Promise.withResolvers<HostStart>()
  const setup = gate.then(async () =>
    setupTerminal(
      storage,
      await hostStart.promise,
      reassign,
      userPlugins,
      firing
    )
  )
  const served = serveTerminal(setup, { ringer: firing?.ringer ?? undefined })
  let startReceived = false
  return {
    setup,
    served,
    /** 最初の、通り道でないメッセージを起動の引数として受ける。2 つ目以降は無視する */
    receiveStart(data: unknown) {
      if (startReceived) {
        return
      }
      startReceived = true
      try {
        hostStart.resolve(readHostStart(data))
      } catch (error) {
        hostStart.reject(error)
      }
    },
  }
}
