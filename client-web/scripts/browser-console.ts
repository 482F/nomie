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
import { formatMessage, launchBrowser, startDevServer } from './browser.ts'

const { values } = parseArgs({
  options: {
    'wait-for': { type: 'string' },
    'timeout': { type: 'string', default: '10000' },
    'path': { type: 'string', default: '/' },
  },
})
const waitFor = values['wait-for']
const timeoutMs = Number(values.timeout)

const server = await startDevServer()
const url = new URL(values.path, server.url).toString()
const browser = await launchBrowser()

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
