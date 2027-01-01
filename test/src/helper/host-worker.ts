import { parentPort, workerData } from 'node:worker_threads'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import {
  importRegistrationPasswordKey,
  type RegistrationPasswords,
} from '@nomie/client-core/registration-password.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import { startRelayServer } from './c2c.ts'
import { feedPluginDef } from './sendable-plugin.ts'
import type {
  HostWorkerCommand,
  HostWorkerData,
  HostWorkerDisposed,
  HostWorkerReady,
  InitialEntry,
} from './host-worker-type.ts'
import {
  createFileStorage,
  createMemoryStorage,
  serveSetup,
  setupTerminal,
  startDroppingServer,
  type TestStorage,
} from './terminal.ts'

/*
 * DOM のテスト (helper/dom.ts) の本体の側を動かす Worker の入口。Node の型の除去で読む (vitest の変換を通らない)。
 * 画面の側と別のスレッドで、本体の端末の層・境の本体の側・中継サーバを動かし、workerData の port を境につなぐ。
 * 保存先はメモリ。最初に作っておく登録があればファイル (用意し直しても登録が残るように。`dispose` の指示で消す)。
 * 本体の側の module は helper/terminal.ts を通して使う (eslint の規則のまま)
 */

const data = workerData as HostWorkerData
const plugins = data.sendablePlugin
  ? [...Object.values(builtinPluginDefs), feedPluginDef]
  : Object.values(builtinPluginDefs)

/** 最初の登録を作る (開いてから閉じ、`missing` の項目のワークスペース DB を、`localMissing` の項目の端末固有の DB を消す) */
async function register(
  storage: TestStorage,
  entries: InitialEntry[],
  passwords: RegistrationPasswords
) {
  const setup = await setupTerminal({ plugins, storage, passwords })
  for (const entry of entries) {
    await setup.terminal.open(
      { server: entry.server, workspace: entry.workspace },
      builtinPluginDefs
    )
  }
  await setup.dispose()
  const folders = storage.createdFolders()
  for (const [index, entry] of entries.entries()) {
    const folder = folders[index]
    if (folder === undefined) {
      throw new Error(`no workspace DB is created for the entry ${index}`)
    }
    if (entry.missing) {
      await storage.deleteWorkspaceDb(folder)
    }
    if (entry.localMissing) {
      await storage.deleteLocalDb(folder)
    }
  }
}

const relay =
  data.relayPort === undefined ? null : await startRelayServer(data.relayPort)
const dropping = data.droppingServer ? await startDroppingServer() : null
const fileStorage = data.entries?.length ? await createFileStorage() : null
const storage = fileStorage ?? createMemoryStorage()
/** 固定の秘密から作った鍵 */
async function keyOf(byte: number): Promise<RegistrationPasswords> {
  return {
    kind: 'sealed',
    key: await importRegistrationPasswordKey(
      new Uint8Array(32).fill(byte).buffer
    ),
  }
}
const passwords: RegistrationPasswords =
  data.secret === 'unavailable'
    ? {
        kind: 'unavailable',
        error: { name: 'NoStorageAccess', message: 'the keyring is locked' },
      }
    : data.secret === 'changed'
      ? await keyOf(2)
      : { kind: 'plain' }
if (data.entries?.length) {
  await register(
    storage,
    data.entries,
    data.secret === 'changed' ? await keyOf(1) : { kind: 'plain' }
  )
}
const served = serveSetup({ plugins, storage, passwords })
// Node の MessagePort は onmessage への代入で受け取りを始める (TerminalPort の約束どおり。型は DOM の MessagePort と違う)
served.connectPort(data.port as unknown as TerminalPort)

parentPort?.on('message', (command: HostWorkerCommand) => {
  switch (command.type) {
    case 'close':
      void served.setup.then((terminal) => terminal.close())
      return
    case 'end':
      void served.end()
      return
    case 'dispose':
      void (async () => {
        await served.dispose()
        relay?.close()
        await dropping?.close()
        await fileStorage?.dispose()
        const disposed: HostWorkerDisposed = { type: 'disposed' }
        parentPort?.postMessage(disposed)
      })()
      return
  }
})

const ready: HostWorkerReady = {
  type: 'ready',
  relay: relay && { url: relay.url, pass: relay.pass },
  droppingUrl: dropping?.url ?? null,
}
parentPort?.postMessage(ready)
