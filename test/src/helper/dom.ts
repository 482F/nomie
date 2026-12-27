import { fileURLToPath } from 'node:url'
import { MessageChannel, Worker } from 'node:worker_threads'
import {
  connectTerminal,
  type ConnectedTerminal,
} from '@nomie/client-core/terminal-channel/connect.ts'
import type { TerminalPort } from '@nomie/client-core/terminal-channel/type.ts'
import { createShellRouter } from '@nomie/client-web/src/shell/router.ts'
import ShellRoot from '@nomie/client-web/src/shell/ShellRoot.vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach } from 'vitest'
import { createWebHashHistory } from 'vue-router'
import type {
  HostWorkerCommand,
  HostWorkerData,
  HostWorkerReady,
  InitialEntry,
} from './host-worker-type.ts'

/*
 * DOM のテスト (`*.dom.spec.ts`) の helper。DOM のテストが import できる test の helper はこれだけ (eslint が守る)。
 * 本体の側 (端末の層・保存先・中継サーバ) は worker_threads の Worker (helper/host-worker.ts) で動かし、
 * 画面の側の端末の層だけをこのスレッド (happy-dom の環境) に置く
 */

export type { InitialEntry }

/** テストごとに起こした Worker と mount した部品 (afterEach で終える) */
let cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) {
    await cleanup()
  }
  cleanups = []
})

// happy-dom は大域の URL も替え、その URL を Worker も fileURLToPath も受け付けないので、文字列の URL からパスを求める
const workerPath = fileURLToPath(
  import.meta.url.replace(/[^/]*$/, 'host-worker.ts')
)

/**
 * Worker に本体の側を用意し、画面の側の端末の層をつなぐ。返す `terminal` はつなぐ処理の Promise (外枠に渡す)。
 * Worker はテストの終わり (afterEach) に終える
 *
 * @param options.relayPort Worker の中に立てる中継サーバの番号 (spec ファイルごとに分ける)
 * @param options.droppingServer 作る要求で接続を切るサーバを立てる
 * @param options.entries 最初に作っておく登録
 */
export async function startHost(options: Omit<HostWorkerData, 'port'> = {}) {
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker(workerPath, {
    workerData: { ...options, port: port2 } satisfies HostWorkerData,
    transferList: [port2],
  })
  const send = (command: HostWorkerCommand) => worker.postMessage(command)
  cleanups.push(async () => {
    // 片付け (保存先のディレクトリを消す) を待ってから終える。Worker が落ちていれば待たない
    const disposed = new Promise<void>((resolve) => {
      worker.on('message', (message: { type: string }) => {
        if (message.type === 'disposed') {
          resolve()
        }
      })
      worker.once('exit', () => resolve())
      setTimeout(resolve, 5000)
    })
    send({ type: 'dispose' })
    await disposed
    port1.close()
    await worker.terminate()
  })
  const ready = await new Promise<HostWorkerReady>((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) =>
      reject(new Error(`the host worker exited with ${code}`))
    )
  })
  // Node の MessagePort は onmessage への代入で受け取りを始める (TerminalPort の約束どおり)
  const terminal: Promise<ConnectedTerminal> = connectTerminal(
    port1 as unknown as TerminalPort
  )
  return {
    terminal,
    /** 中継サーバの URL とパスワード (立てていなければ null) */
    relay: ready.relay,
    /** 作る要求で接続を切るサーバの URL (立てていなければ null) */
    droppingUrl: ready.droppingUrl,
    /** 本体の端末の層を閉じる */
    close: () => send({ type: 'close' }),
    /** 境の本体の側を終える */
    end: () => send({ type: 'end' }),
  }
}

/**
 * 画面の URL (hash の後) を `path` にしてから、外枠を router ごと mount する。端末の層のつなぐ処理 (Promise) を外枠に渡す。
 * 外枠はテストの終わり (afterEach) に外す。`options.resetSecret` は保管庫の鍵を作り直す口 (省略すると渡さない)。
 * `options.tabbed` で画面の中にタブを持つ外枠にする (試作 tab-ui)
 */
export async function mountShell(
  terminal: Promise<ConnectedTerminal>,
  path = '/',
  options: { resetSecret?: () => Promise<void>; tabbed?: boolean } = {}
) {
  window.history.replaceState(null, '', `/#${path}`)
  const router = createShellRouter(createWebHashHistory())
  const wrapper = mount(ShellRoot, {
    props: {
      terminal,
      resetSecret: options.resetSecret ?? null,
      tabbed: options.tabbed ?? false,
    },
    global: { plugins: [router] },
    attachTo: document.body,
  })
  cleanups.push(() => wrapper.unmount())
  await router.isReady()
  await flushPromises()
  return { wrapper, router }
}

/** 画面の URL の hash の後 (`#` を除く。符号化したまま) */
export function currentPath(): string {
  return window.location.hash.slice(1)
}

/** 条件が成り立つまで待つ (描画と本体の知らせを待つ)。`timeout` ミリ秒で成り立たなければ例外 */
export async function waitUntil(
  condition: () => boolean,
  timeout = 5000
): Promise<void> {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) {
      throw new Error('the condition is not satisfied in time')
    }
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
