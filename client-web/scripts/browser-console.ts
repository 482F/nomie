/**
 * client-web の dev サーバを立て、headless の chromium で画面を開いて、コンソールの出力とページのエラーを標準出力に書く。
 * 画面の動作確認を、ブラウザを手で開かずに行うためのもの (nix develop の PLAYWRIGHT_BROWSERS_PATH のブラウザを使う)。
 *
 * 使い方 (nomie のルートで):
 *   node client-web/scripts/browser-console.ts [--wait-for <文字列>] [--timeout <ミリ秒>] [--path <パス>]
 *
 * - `--wait-for` を指定すると、その文字列を含むコンソールの出力が出るまで待つ (出たら成功)
 * - 指定しなければ、ページを読み込んでから `--timeout` の間だけ出力を集める (ページのエラーが無ければ成功)
 * - ページのエラー (捕まえられなかった例外) か、console.error が出たら失敗 (終了コード 1)
 */
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { chromium, type ConsoleMessage } from 'playwright'
import { createServer } from 'vite'

const { values } = parseArgs({
  options: {
    'wait-for': { type: 'string' },
    'timeout': { type: 'string', default: '10000' },
    'path': { type: 'string', default: '/' },
  },
})
const waitFor = values['wait-for']
const timeoutMs = Number(values.timeout)

/** コンソールの出力の引数を、オブジェクトは JSON にして 1 行にする */
async function formatMessage(message: ConsoleMessage) {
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

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  // 使用中の dev サーバと重ならないように、空いているポートを使う
  server: { port: 0, strictPort: false },
  logLevel: 'warn',
})
await server.listen()
const url = new URL(values.path, server.resolvedUrls?.local[0]).toString()
// ホストの LD_LIBRARY_PATH (別の nixpkgs のライブラリ) がブラウザに混ざると glibc の版が合わずに落ちるので外す。
// ブラウザが要るライブラリは nixpkgs の playwright-driver.browsers が自分で持つ
const browser = await chromium.launch({
  env: Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'LD_LIBRARY_PATH' && entry[1] !== undefined
    )
  ),
})

let failed = false
try {
  const page = await browser.newPage()
  const found = new Promise<boolean>((resolve) => {
    page.on('console', (message) => {
      void formatMessage(message).then((line) => {
        console.log(line)
        if (message.type() === 'error') {
          failed = true
        }
        if (waitFor !== undefined && line.includes(waitFor)) {
          resolve(true)
        }
      })
    })
    page.on('pageerror', (error) => {
      console.log(`[pageerror] ${error.stack ?? error.message}`)
      failed = true
    })
    setTimeout(() => resolve(waitFor === undefined), timeoutMs)
  })
  console.log(`[open] ${url}`)
  await page.goto(url)
  if (!(await found)) {
    console.log(`[timeout] '${waitFor}' was not logged in ${timeoutMs} ms`)
    failed = true
  }
} finally {
  await browser.close()
  await server.close()
}
process.exitCode = failed ? 1 : 0
