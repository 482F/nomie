// Windows (WebView2) でユーザーのプラグインの写しを取り込んで使う (change tauri-user-plugins の tasks 3.3)。WSL から DevTools のプロトコルで、インストールしていない確かめ用の exe を動かす。
// データのフォルダを作る → つながないワークスペースを作る → プラグインの画面で写し (ビルドした dist) を取り込み、使うに選ぶ → 本体を始め直す →
// 写しの画面で曲を取り込み、評価する → 写しを読んで開き直しても残る → 写しを読まずに開き直す → 戻す → 置き場所が暗号化されている。
// CSP の違反と、取り込み・始め直しにかかった時間も出す。トレイの「終了」は台本で押せないので、最後はプロセスを止める。
//
//   NOMIE_WIN_DIR=<exe を置いた Windows のパス> E2E_PLUGIN=<写しの dist (WSL のパス)> E2E_TRACKS=<曲のフォルダ (WSL のパス)> node win-plugins.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const ps = (script) =>
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}; exit 0`,
    ],
    { cwd: '/mnt/c' }
  ).toString()
const winDir = process.env.NOMIE_WIN_DIR
const plugin = process.env.E2E_PLUGIN
const tracks = process.env.E2E_TRACKS
if (!winDir || !plugin || !tracks)
  throw new Error('NOMIE_WIN_DIR, E2E_PLUGIN and E2E_TRACKS are required')
const data = `${winDir}\\data-plugins-${Date.now()}`
/** `C:\\...` を WSL の `/mnt/c/...` にする */
const dataInWsl = data
  .replace(/^([A-Za-z]):\\/, (_, drive) => `/mnt/${drive.toLowerCase()}/`)
  .replaceAll('\\', '/')
const pass = 'win-passphrase-123'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}

function launch() {
  ps(
    `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9333'; Start-Process -FilePath '${winDir}\\nomie-dev.exe' -WorkingDirectory '${winDir}'`
  )
}
function kill() {
  ps(
    `Get-Process nomie-dev -ErrorAction SilentlyContinue | Stop-Process -Force`
  )
}
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      return await chromium.connectOverCDP('http://localhost:9333')
    } catch {
      await sleep(1000)
    }
  }
  throw new Error('no CDP')
}
const uiPage = async (browser) => {
  for (let i = 0; i < 60; i++) {
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith('http') && !p.url().includes('host.html'))
    if (page) return page
    await sleep(500)
  }
  throw new Error('no ui page')
}
const vis = '.tab-pane:not(.tab-pane--hidden) '

/** 見えているタブの中で `#/...` に移る (タブの画面は location を使わない。素の link のクリックをタブの router が受ける) */
async function go(page, hash) {
  await page.evaluate((h) => {
    const pane = document.querySelector('.tab-pane:not(.tab-pane--hidden)')
    if (!pane) throw new Error('no visible tab')
    const a = document.createElement('a')
    a.href = h
    a.textContent = 'e2e'
    pane.appendChild(a)
    a.click()
    a.remove()
  }, hash)
}

function folderFiles(dir, label) {
  return readdirSync(dir).map((name) => ({
    path: `${label}/${name}`,
    data: readFileSync(join(dir, name)).toString('base64'),
  }))
}

/** フォルダを選ぶ入力に、フォルダのファイルを選んだことにする (DevTools のプロトコルからは WSL のファイルを選べない) */
async function pickFolder(page, selector, files) {
  await page.evaluate(
    ([sel, list]) => {
      const input = document.querySelector(sel)
      if (!input) throw new Error('no folder input ' + sel)
      const picked = list.map(({ path, data }) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        const file = new File([bytes], path.split('/').pop())
        Object.defineProperty(file, 'webkitRelativePath', { value: path })
        return file
      })
      Object.defineProperty(input, 'files', {
        configurable: true,
        get: () => picked,
      })
      input.dispatchEvent(new Event('change'))
      delete input.files
    },
    [selector, files]
  )
}

/** CSP の違反を、ページを読み直すまで window に集める */
const watchCsp = (page) =>
  page.evaluate(() => {
    window.__csp = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)
    )
  })
const cspViolations = (page) => page.evaluate(() => window.__csp ?? [])
const text = (page) => page.evaluate(() => document.body.innerText)
const waitText = (page, t, timeout = 60000) =>
  page.getByText(t).first().waitFor({ timeout })
const button = (page, name) =>
  page.getByRole('button', { name, exact: true }).first()

kill()
await sleep(1000)
launch()
let browser = await connect()
try {
  let page = await uiPage(browser)
  await waitText(page, 'データのフォルダ')
  await page.locator('input[name="data-folder-path"]').fill(data)
  await button(page, '打ち込んだ場所に作る').click()
  await waitText(page, '新しいデータのフォルダ')
  await page.locator('input[name="name"]').fill('Win プラグイン')
  await page.locator('input[name="new-passphrase"]').fill(pass)
  await page.locator('input[name="new-passphrase-again"]').fill(pass)
  await button(page, '作る').click()
  const local = page.locator(vis + 'form[data-form="local"]')
  await local.waitFor({ timeout: 60000 })
  await local.locator('input[name="name"]').fill('try')
  await local.locator('button[type="submit"]').click()
  await waitText(page, 'ログインして投稿')
  const folders = readdirSync(dataInWsl, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^[0-9a-f-]{36}$/.test(e.name))
    .map((e) => e.name)
  check(folders.length === 1, `つながないワークスペースを作った (${folders})`)
  const segment = `~${folders[0]}`

  await go(page, '#/plugins')
  await waitText(page, '写しはまだありません')
  await watchCsp(page)
  let started = Date.now()
  await pickFolder(
    page,
    vis + '.ui-folder-picker input[type="file"]',
    folderFiles(plugin, 'dist')
  )
  await waitText(page, 'f482.music を取り込みました')
  log(`取り込み ${Date.now() - started} ms`)
  await button(page, '使う').click()
  await waitText(page, '次の起動で足す')
  await button(page, '再読み込み').click()
  started = Date.now()
  await waitText(page, '使用中')
  log(`始め直し (再読み込み) ${Date.now() - started} ms`)
  check(
    !(await text(page)).includes('読めませんでした'),
    '本体と画面が写しを読んだ'
  )

  await go(page, `#/w/${segment}/try/f482.music/player`)
  await waitText(page, 'すべての曲')
  await watchCsp(page)
  started = Date.now()
  await pickFolder(
    page,
    vis + '.music .ui-folder-picker input[type="file"]',
    folderFiles(tracks, 'album')
  )
  await page
    .locator(vis + '.music-tracks__row')
    .nth(2)
    .waitFor({ timeout: 60000 })
  log(`曲 3 つの取り込み ${Date.now() - started} ms`)
  const titles = await page
    .locator(vis + '.music-tracks__title')
    .allInnerTexts()
  log('titles', JSON.stringify(titles))
  check(titles.length === 3, '写しの画面で 3 曲を取り込んだ')
  await page.evaluate(() => {
    const row = [
      ...document.querySelectorAll(
        '.tab-pane:not(.tab-pane--hidden) .music-tracks__row'
      ),
    ][1]
    const radio = row.querySelector(
      '[role="radio"][aria-label="4"], input[type="radio"][value="4"]'
    )
    if (!radio) throw new Error('no rating radio')
    radio.click()
  })
  await sleep(1000)
  // 再生する (中身を Blob URL にして <audio> に渡す。CSP の media-src が blob: を許していないと読めない)
  await page
    .locator(vis + '.music-tracks__row')
    .first()
    .dblclick()
  await sleep(3000)
  const playError = (await text(page)).includes('曲を読めませんでした')
  const csp = await cspViolations(page)
  check(
    csp.length === 0 && !playError,
    `写しの画面で曲を再生しても、CSP の違反も「曲を読めませんでした」も出ない (${csp.join(', ')})`
  )

  await go(page, '#/plugins')
  await button(page, '写しを読んで開き直す').click()
  started = Date.now()
  await sleep(1500)
  await waitText(page, '使用中')
  log(`写しを読んで開き直す ${Date.now() - started + 1500} ms`)
  await go(page, `#/w/${segment}/try/f482.music/player`)
  await page
    .locator(vis + '.music-tracks__row')
    .nth(2)
    .waitFor({ timeout: 60000 })
  const rated = await page.evaluate(() => {
    const row = [
      ...document.querySelectorAll(
        '.tab-pane:not(.tab-pane--hidden) .music-tracks__row'
      ),
    ][1]
    const r = row.querySelector(
      '[role="radio"][aria-checked="true"], input[type="radio"]:checked'
    )
    return r ? r.getAttribute('aria-label') || r.value : null
  })
  check(rated === '4', `開き直した後も評価が残った (${rated})`)

  await go(page, '#/plugins')
  await button(page, '写しを読まずに開き直す').click()
  await sleep(1500)
  await waitText(page, 'この起動では写しを読んでいません')
  check(true, '写しを読まずに開き直した')
  await button(page, '写しを読んで開き直す').click()
  await sleep(1500)
  await waitText(page, '使用中')
  check(
    !(await text(page)).includes('この起動では写しを読んでいません'),
    '写しを読んで開き直した'
  )

  const files = readdirSync(dataInWsl)
  check(files.includes('plugins.db'), `plugins.db がある (${files.join(', ')})`)
  check(
    !readFileSync(join(dataInWsl, 'plugins.db')).includes(
      Buffer.from('f482.music')
    ),
    'plugins.db に写しの名前が平文で無い'
  )
} catch (e) {
  failed++
  console.error('FAILED', e)
  try {
    const page = await uiPage(browser)
    console.error(
      'page:',
      (await text(page)).slice(0, 1500).replace(/\n/g, ' | ')
    )
    console.error('csp:', await cspViolations(page))
  } catch {}
} finally {
  await browser.close().catch(() => {})
  kill()
}
log(failed === 0 ? 'done' : `${failed} failed`)
log(`データのフォルダ: ${data} (終わったら消してよい)`)
process.exitCode = failed === 0 ? 0 : 1
