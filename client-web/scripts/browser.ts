/**
 * ブラウザでの確認のスクリプト (browser-console.ts、browser-check.ts) が共有する部分: dev サーバ・preview を立てる、headless の chromium を起動する、コンソールの出力を 1 行にする。
 * ブラウザは nix develop の PLAYWRIGHT_BROWSERS_PATH のものを使う
 */
import { fileURLToPath } from 'node:url'
import { chromium, type ConsoleMessage } from 'playwright'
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

/** headless の chromium を起動する */
export function launchBrowser() {
  // ホストの LD_LIBRARY_PATH (別の nixpkgs のライブラリ) がブラウザに混ざると glibc の版が合わずに落ちるので外す。
  // ブラウザが要るライブラリは nixpkgs の playwright-driver.browsers が自分で持つ
  return chromium.launch({
    env: Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] =>
          entry[0] !== 'LD_LIBRARY_PATH' && entry[1] !== undefined
      )
    ),
  })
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
