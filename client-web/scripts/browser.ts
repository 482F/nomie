/**
 * ブラウザでの確認のスクリプト (browser-console.ts、browser-check.ts) が共有する部分: dev サーバ・preview を立てる、headless の chromium を起動する、コンソールの出力を 1 行にする。
 * ブラウザは nix develop の PLAYWRIGHT_BROWSERS_PATH のものを使う
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createConnection, createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type BrowserContext, type ConsoleMessage } from 'playwright'
import { build, createServer, preview } from 'vite'

/** client-web のディレクトリ (vite の root) */
const root = fileURLToPath(new URL('..', import.meta.url))

/** 立てたサーバ。`url` は配っている origin の URL */
export type RunningServer = { url: string; close(): Promise<void> }

/**
 * vite の dev サーバを立てる。使用中の dev サーバ (35942) と重ならないように、番号の固定を外して空いている番号を使う。
 * 保存場所は、スクリプトが起動するブラウザのプロファイルが毎回新しいので、番号によらず毎回空
 */
export async function startDevServer(): Promise<RunningServer> {
  const server = await createServer({
    root,
    server: { port: 0, strictPort: false },
    logLevel: 'warn',
  })
  await server.listen()
  const url = server.resolvedUrls?.local[0]
  if (!url) {
    throw new Error('the dev server has no local URL')
  }
  return { url, close: () => server.close() }
}

/** client-web をビルドし、ビルドしたものを vite preview で配る (空いている番号を使う) */
export async function startPreview(): Promise<RunningServer> {
  await build({ root, logLevel: 'warn' })
  const server = await preview({
    root,
    preview: { port: 0, strictPort: false },
    logLevel: 'warn',
  })
  const url = server.resolvedUrls?.local[0]
  if (!url) {
    throw new Error('the preview server has no local URL')
  }
  return { url, close: () => server.close() }
}

/** 立てた中継サーバ。`url` は ws:// の URL、`pass` はサーバのパスワード */
export type RunningRelay = { url: string; pass: string; close(): Promise<void> }

/** 中継サーバ (pinipi/server) の入口。nomie と同じディレクトリに pinipi がある */
const relayMain = fileURLToPath(
  new URL('../../../pinipi/server/src/main.ts', import.meta.url)
)

/**
 * 確認用の中継サーバのパスワード。hash は pass を salt / stretchingNum / SHA-512 でハッシュ化した値
 * (test/src/helper/c2c.ts の serverPass と同じ値)
 */
const relayPass = {
  pass: 'pass',
  hash: 'bfb2331151d805c5e7e7d737670239d74815fa655ccfb60a9bd1d8e66bdd39ea80045e3801f7ef494e1b990ee7426f52e32e5b354c7c1da649ccd81de15114df',
  salt: 'salt',
  stretchingNum: '2',
}

/** localhost の空いている番号を 1 つ得る */
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, 'localhost', () => {
      const address = server.address()
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port'))
      )
    })
  })
}

/** localhost:port に TCP でつながるか (WSL のミラーモードでは Windows の待ち受けにもつながる) */
export function canConnect(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: 'localhost', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

/**
 * pinipi の中継サーバを、別のプロセスで localhost の空いている番号に立てる。サーバのデータはメモリ上にだけ持つ。
 * 待ち受けを始めた (TCP でつながる) ところで返す
 */
export async function startRelay(): Promise<RunningRelay> {
  const port = await freePort()
  const child = spawn(process.execPath, [relayMain], {
    env: {
      ...process.env,
      SERVER_HOST: 'localhost',
      SERVER_PORT: String(port),
      // 中継サーバは使わない値 (Boolean で読むので空にする)
      SERVER_HTTPS_ENABLED: '',
      SQLITE_PATH: ':memory:',
      SERVER_PASS_HASH_VALUE: relayPass.hash,
      SERVER_PASS_SALT: relayPass.salt,
      SERVER_PASS_STRETCHING_NUM: relayPass.stretchingNum,
      SERVER_PASS_HASH_ALGORITHM: 'SHA-512',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => resolve())
  )
  let alive = true
  void exited.then(() => {
    alive = false
  })
  const end = Date.now() + 30_000
  while (!(await canConnect(port))) {
    if (!alive) {
      throw new Error('the relay server exited before listening')
    }
    if (Date.now() > end) {
      child.kill()
      throw new Error('the relay server did not start listening')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return {
    url: `ws://localhost:${port}`,
    pass: relayPass.pass,
    async close() {
      if (alive) {
        child.kill()
        await exited
      }
    },
  }
}

/** ブラウザに渡す環境変数 */
function browserEnv() {
  // ホストの LD_LIBRARY_PATH (別の nixpkgs のライブラリ) がブラウザに混ざると glibc の版が合わずに落ちるので外す。
  // ブラウザが要るライブラリは nixpkgs の playwright-driver.browsers が自分で持つ
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'LD_LIBRARY_PATH' && entry[1] !== undefined
    )
  )
}

/** headless の chromium を起動する */
export function launchBrowser() {
  return chromium.launch({ env: browserEnv() })
}

/**
 * 空のプロファイル (一時ディレクトリ) で headless の chromium を起動する。閉じるとプロファイルを消す。
 * `browser.newContext()` は使わない: シークレットウィンドウと同じ扱いで、OPFS の書き込みが普通のプロファイルの約 50 倍遅い
 */
export async function launchProfile(): Promise<BrowserContext> {
  const directory = await mkdtemp(join(tmpdir(), 'nomie-profile-'))
  const context = await chromium.launchPersistentContext(directory, {
    env: browserEnv(),
  })
  context.on('close', () => {
    void rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  return context
}

/** コンソールの出力の引数を、オブジェクトは JSON にして 1 行にする */
export async function formatMessage(message: ConsoleMessage) {
  const args = await Promise.all(
    message.args().map(async (arg) => {
      try {
        const value: unknown = await arg.jsonValue()
        return typeof value === 'string' ? value : JSON.stringify(value)
      } catch {
        return arg.toString()
      }
    })
  )
  return `[console.${message.type()}] ${args.length ? args.join(' ') : message.text()}`
}
