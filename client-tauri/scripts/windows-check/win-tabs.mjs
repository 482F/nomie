// Windows (WebView2) で画面の中のタブを確かめる (change tab-shell の tasks 4.4)。WSL から DevTools のプロトコルで、インストールしていない確かめ用の exe を動かす。
// 2 つのワークスペースを 2 つのタブで開く → 隠れたタブの寸法 → Ctrl を押しながらの link で新しいタブ → 読み直しで戻る → 新しいウィンドウは一覧のタブ 1 つ →
// 保存していない編集のあるタブを閉じると確かめのダイアログが出て、閉じるとやめる → プロセスを止めて開き直すと、ウィンドウとタブが戻る。
// トレイの「終了」は台本で押せないので、ここでは確かめない (Linux の tabs.mjs と、トレイの作業の Windows の確かめ)
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const ps = (script) => {
  try {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}; exit 0`,
      ],
      { cwd: '/mnt/c' }
    ).toString()
  } catch (e) {
    return `(powershell failed: ${String(e.stderr ?? e).slice(0, 300)})`
  }
}
const winDir = process.env.NOMIE_WIN_DIR
const pinipi = process.env.PINIPI_DIR
if (!winDir || !pinipi)
  throw new Error('NOMIE_WIN_DIR and PINIPI_DIR are required')
const data = `${winDir}\\data-tabs`
const pass = 'win-passphrase-123'
const port = 26000 + Math.floor(Math.random() * 1000)
const relay = spawn(process.execPath, [`${pinipi}/server/src/main.ts`], {
  env: {
    ...process.env,
    SERVER_HOST: 'localhost',
    SERVER_PORT: String(port),
    SERVER_HTTPS_ENABLED: '',
    SQLITE_PATH: ':memory:',
    SERVER_PASS_HASH_VALUE:
      'bfb2331151d805c5e7e7d737670239d74815fa655ccfb60a9bd1d8e66bdd39ea80045e3801f7ef494e1b990ee7426f52e32e5b354c7c1da649ccd81de15114df',
    SERVER_PASS_SALT: 'salt',
    SERVER_PASS_STRETCHING_NUM: '2',
    SERVER_PASS_HASH_ALGORITHM: 'SHA-512',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await sleep(2000)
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
const pages = (browser) => browser.contexts().flatMap((c) => c.pages())
const uiPages = (browser) =>
  pages(browser).filter(
    (p) => p.url().startsWith('http') && !p.url().includes('host.html')
  )
async function waitUi(browser, n = 1) {
  for (let i = 0; i < 60; i++) {
    const u = uiPages(browser)
    if (u.length >= n) return u
    await sleep(500)
  }
  throw new Error('no ui page')
}
const vis = '.tab-pane:not(.tab-pane--hidden) '
const tabs = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role="tab"]')].map(
      (t) =>
        (t.getAttribute('aria-selected') === 'true' ? '*' : '') +
        t.innerText.trim()
    )
  )
async function createAndPost(page, name, text) {
  const form = page.locator(vis + 'form[data-form="create"]')
  await form.waitFor({ timeout: 60000 })
  await form.locator('input[name="serverUrl"]').fill(`ws://localhost:${port}`)
  await form.locator('input[name="serverPass"]').fill('pass')
  await form.locator('input[name="name"]').fill(name)
  await form.locator('input[name="workspacePass"]').fill('workspace-pass')
  await form.locator('button[type="submit"]').click()
  await page
    .locator(vis + '.workspace-header .connection[data-connection="connected"]')
    .waitFor({ timeout: 60000 })
  await page.locator(vis + '.workspace-header .login').click()
  await page.locator(vis + '.login-dialog input[name="userHandle"]').fill('win')
  await page
    .locator(vis + '.login-dialog input[name="displayName"]')
    .fill('Win')
  await page.locator(vis + '.login-dialog button[type="submit"]').click()
  await page.locator(vis + '.post-form textarea').fill(text)
  await page.locator(vis + '.post-form textarea').press('Control+Enter')
  await page
    .locator(vis + '.timeline-list .text', { hasText: text })
    .first()
    .waitFor({ timeout: 30000 })
}
/** nomie-dev の見えている確かめのダイアログ (クラス #32770) の数。close なら WM_CLOSE を送る (やめる) */
function dialogs(close = false) {
  return ps(`Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public delegate bool EnumProc(IntPtr h, IntPtr p); [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);';
   $p = (Get-Process nomie-dev -ErrorAction SilentlyContinue | Select-Object -First 1).Id; $n = 0;
   if ($p) { [W.U]::EnumWindows({ param($h,$x) $id=0; [void][W.U]::GetWindowThreadProcessId($h,[ref]$id); $c=New-Object System.Text.StringBuilder 256; [void][W.U]::GetClassName($h,$c,256); if ($id -eq $p -and [W.U]::IsWindowVisible($h) -and $c.ToString() -eq '#32770') { $script:n++; if (${close ? '$true' : '$false'}) { [void][W.U]::PostMessage($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero) } }; $true }, [IntPtr]::Zero) | Out-Null }; $script:n`).trim()
}

try {
  if (ps(`Get-Process nomie-dev -ErrorAction SilentlyContinue`).trim())
    throw new Error('nomie-dev is already running')
  ps(`Remove-Item -Recurse -Force '${data}' -ErrorAction SilentlyContinue`)
  launch()
  let browser = await connect()
  let [ui] = await waitUi(browser)
  ui.on('dialog', (d) => d.accept().catch(() => {}))
  await ui.getByText('データのフォルダ').first().waitFor()
  await ui.locator('input[name="data-folder-path"]').fill(data)
  await ui
    .getByRole('button', { name: '打ち込んだ場所に作る', exact: true })
    .click()
  await ui.locator('input[name="name"]').fill('Windows のタブ')
  await ui.locator('input[name="new-passphrase"]').fill(pass)
  await ui.locator('input[name="new-passphrase-again"]').fill(pass)
  await ui.getByRole('button', { name: '作る', exact: true }).click()

  await createAndPost(ui, 'ws-one', 'posted in the first tab')
  await ui.locator('button[aria-label="タブを足す"]').click()
  await createAndPost(ui, 'ws-two', 'posted in the second tab')
  const t1 = await tabs(ui)
  log('tabs:', t1)
  check(
    t1.length === 2 && t1[1].startsWith('*ws-two'),
    'two tabs, the second shows ws-two'
  )
  await ui.locator('[role="tab"]').first().click()
  await sleep(500)
  check(
    (await ui.locator(vis).innerText()).includes('posted in the first tab'),
    'the first tab still shows its post'
  )
  const hidden = await ui.evaluate(() => {
    const l = document.querySelector('.tab-pane--hidden .timeline-list')
    return l ? [l.clientHeight, l.scrollHeight] : null
  })
  log('hidden timeline size:', hidden)
  check(
    hidden !== null && hidden[0] > 0,
    'the hidden tab keeps the size of its timeline'
  )

  // Ctrl を押しながら 1 件への link を押すと、新しいタブで開く
  await ui
    .locator(vis + '.record-link')
    .first()
    .click({ modifiers: ['Control'] })
  await sleep(1500)
  const t2 = await tabs(ui)
  log('tabs after ctrl-click:', t2)
  check(
    t2.length === 3 &&
      t2[2].startsWith('*ws-one · note/view') &&
      t2[0].startsWith('ws-one · chat/timeline'),
    'ctrl-click opens a new tab'
  )

  // 読み直してもタブが戻る
  await ui.reload()
  await ui.locator('[role="tab"]').first().waitFor({ timeout: 60000 })
  await sleep(2000)
  const t3 = await tabs(ui)
  log('tabs after reload:', t3)
  check(
    t3.length === 3 && t3[2].startsWith('*ws-one · note/view'),
    'reload brings the tabs back'
  )

  // 新しいウィンドウは一覧のタブ 1 つ
  await ui
    .getByRole('button', { name: '新しいウィンドウ', exact: true })
    .click()
  const both = await waitUi(browser, 2)
  const second = both.find((p) => p !== ui)
  await second.locator('[role="tab"]').first().waitFor({ timeout: 60000 })
  const t4 = await tabs(second)
  log('new window tabs:', t4)
  check(
    t4.length === 1 && t4[0].includes('一覧'),
    'a new window starts with one home tab'
  )

  // 保存していない編集のあるタブを閉じると、確かめのダイアログが出る。閉じる (やめる) と、タブと編集が残る
  await ui.bringToFront()
  await ui.locator(vis + '.edit').click()
  await ui.locator(vis + '.note-editor textarea').fill('unsaved edit')
  // タブの帯の閉じるボタン (読み上げの名前は「<タブの名前> を閉じる」)
  const closing = ui
    .locator('button[aria-label^="ws-one · note/view"][aria-label$="を閉じる"]')
    .first()
    .click({ timeout: 10000 })
    .catch((e) => log('close click:', e.message.slice(0, 120)))
  let shown = '0'
  for (let i = 0; i < 20 && shown === '0'; i++) {
    await sleep(500)
    shown = dialogs()
  }
  check(
    shown !== '0',
    `closing a tab with an unsaved edit shows a confirmation (${shown})`
  )
  dialogs(true)
  await closing
  await sleep(1500)
  const t5 = await tabs(ui)
  log('tabs after cancelling:', t5)
  check(
    t5.length === 3 && t5.some((t) => t.startsWith('*ws-one · note/view')),
    'cancelling keeps the tab'
  )
  check(
    (await ui.locator(vis + '.note-editor textarea').inputValue()) ===
      'unsaved edit',
    'the unsaved edit stays'
  )

  // プロセスを止めて開き直すと、2 つのウィンドウとタブが戻る (書き込みは 1 秒ごとなので待ってから)
  await sleep(2500)
  await browser.close().catch(() => {})
  kill()
  await sleep(3000)
  launch()
  browser = await connect()
  ;[ui] = await waitUi(browser)
  ui.on('dialog', (d) => d.accept().catch(() => {}))
  await ui.getByText('データのフォルダ').first().waitFor()
  await ui.locator('input[name="data-folder-path"]').fill(data)
  await ui
    .getByRole('button', { name: '打ち込んだ場所を開く', exact: true })
    .click()
  await sleep(4000)
  if ((await ui.getByText('合言葉を入れてください').count()) > 0) {
    await ui.locator('input[name="passphrase"]').fill(pass)
    await ui.getByRole('button', { name: '開く', exact: true }).click()
  }
  await sleep(6000)
  const restored = []
  for (const p of uiPages(browser)) restored.push(await tabs(p).catch(() => []))
  log('windows after reopening:', JSON.stringify(restored))
  check(
    restored.length === 2 &&
      restored.some(
        (t) => t.length === 3 && t[2].startsWith('*ws-one · note/view')
      ) &&
      restored.some((t) => t.length === 1),
    'reopening brings both windows and their tabs back'
  )
  await browser.close().catch(() => {})
} catch (e) {
  failed++
  log('error:', e.message)
} finally {
  kill()
  relay.kill()
  await sleep(2000)
  ps(`Remove-Item -Recurse -Force '${data}' -ErrorAction SilentlyContinue`)
}
log(failed === 0 ? 'all passed' : `${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
