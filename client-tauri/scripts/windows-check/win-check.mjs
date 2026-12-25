// Windows (WebView2) で、インストールしていない確かめ用の exe (識別子 net.f482.nomie.dev) を DevTools のプロトコルで操作する (WSL から)
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const ps = (script) => {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}; exit 0`], { cwd: '/mnt/c' }).toString()
  } catch (e) {
    return `(powershell failed: ${String(e.stderr ?? e).slice(0, 300)})`
  }
}
const winDir = process.env.NOMIE_WIN_DIR ?? 'C:\\claude-proto\\tdf'
const data = `${winDir}\\data-marker-XYZ`
const pass = 'win-passphrase-123'
const longWaitMin = Number(process.env.LONG_WAIT_MIN ?? '15')
const port = 26000 + Math.floor(Math.random() * 1000)
const relay = spawn(process.execPath, [`${process.env.HOME}/claude-tdf/pinipi/server/src/main.ts`], {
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

function launch() {
  ps(`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9333'; Start-Process -FilePath '${winDir}\\nomie-dev.exe' -WorkingDirectory '${winDir}'`)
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
function pages(browser) {
  return browser.contexts().flatMap((c) => c.pages())
}
async function uiPages(browser) {
  return pages(browser).filter((p) => p.url().startsWith('http') && !p.url().includes('host.html'))
}
async function waitUi(browser, n = 1) {
  for (let i = 0; i < 60; i++) {
    const u = await uiPages(browser)
    if (u.length >= n) return u
    await sleep(500)
  }
  throw new Error('no ui page')
}
async function clickButton(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click()
}
async function openWorkspace(page) {
  await page.locator('a', { hasText: 'e2e' }).first().click()
}
async function postAndTime(page, text) {
  const t0 = Date.now()
  await page.locator('.post-form textarea').fill(text)
  await page.locator('.post-form textarea').press('Control+Enter')
  await page.locator('.timeline-list .text', { hasText: text }).first().waitFor({ timeout: 30000 })
  return Date.now() - t0
}
function stopApp() {
  // 画面の窓 (見えている Tauri Window) だけに WM_CLOSE を送る (Tao の内部の窓や single-instance の窓に送ると、イベントループが壊れる) (最後の画面の窓を閉じると本体が閉じ、DB を閉じ終えてから終わる)
  ps(`Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public delegate bool EnumProc(IntPtr h, IntPtr p); [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);';
   $p = (Get-Process nomie-dev -ErrorAction SilentlyContinue | Select-Object -First 1).Id;
   if ($p) { [W.U]::EnumWindows({ param($h,$x) $id=0; [void][W.U]::GetWindowThreadProcessId($h,[ref]$id); $c=New-Object System.Text.StringBuilder 256; [void][W.U]::GetClassName($h,$c,256); if ($id -eq $p -and [W.U]::IsWindowVisible($h) -and $c.ToString() -eq 'Tauri Window') { [void][W.U]::PostMessage($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero) }; $true }, [IntPtr]::Zero) | Out-Null }`)
}

try {
  if (ps(`Get-Process nomie-dev -ErrorAction SilentlyContinue`).trim()) throw new Error('nomie-dev is already running')
  ps(`Remove-Item -Recurse -Force '${data}' -ErrorAction SilentlyContinue`)
  launch()
  let browser = await connect()
  let [ui] = await waitUi(browser)
  await ui.getByText('データのフォルダ').first().waitFor()
  await ui.locator('input[name="data-folder-path"]').fill(data)
  await clickButton(ui, '打ち込んだ場所に作る')
  await ui.locator('input[name="name"]').fill('Windows のフォルダ')
  await ui.locator('input[name="new-passphrase"]').fill(pass)
  await ui.locator('input[name="new-passphrase-again"]').fill(pass)
  await clickButton(ui, '作る')
  const form = ui.locator('form[data-form="create"]')
  await form.waitFor({ timeout: 60000 })
  log('opened the data folder')
  await form.locator('input[name="serverUrl"]').fill(`ws://localhost:${port}`)
  await form.locator('input[name="serverPass"]').fill('pass')
  await form.locator('input[name="name"]').fill('e2e')
  await form.locator('input[name="workspacePass"]').fill('workspace-pass')
  await form.locator('button[type="submit"]').click()
  await ui.locator('.workspace-header .connection[data-connection="connected"]').waitFor({ timeout: 60000 })
  await ui.locator('.workspace-header .login').click()
  await ui.locator('.login-dialog input[name="userHandle"]').fill('win')
  await ui.locator('.login-dialog input[name="displayName"]').fill('Win')
  await ui.locator('.login-dialog button[type="submit"]').click()
  await ui.locator('.post-form textarea').waitFor()
  const first = await postAndTime(ui, 'posted at the start')
  log('posted, ms:', first)
  log('pages before:', pages(browser).map((p) => p.url()).join(' '))
  await clickButton(ui, '新しいウィンドウ')
  await sleep(4000)
  log('pages after:', pages(browser).map((p) => p.url()).join(' '))
  log('windows:', ps(`Get-Process nomie-dev | ForEach-Object { $_.MainWindowTitle }; (Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object).Count`).trim().replace(/\r?\n/g, ' / '))
  const both = await waitUi(browser, 2)
  const second = both.find((p) => p !== ui)
  log('second window url:', second.url())
  await second.getByText('ワークスペースの一覧').first().waitFor({ timeout: 30000 }).catch(async () => {
    log('second window text:', (await second.locator('body').innerText()).slice(0, 300))
  })
  await openWorkspace(second)
  await second.locator('.timeline-list .text', { hasText: 'posted at the start' }).first().waitFor({ timeout: 30000 })
  log('the second window shows the post')
  log('host pages:', pages(browser).filter((p) => p.url().includes('host.html')).length)
  // 長く待つ (見えない本体のウィンドウが間引かれないか)
  const samples = []
  for (let m = 1; m <= longWaitMin; m++) {
    await sleep(60000)
    if (m % 5 === 0 || m === longWaitMin) {
      samples.push([m, await postAndTime(ui, `posted after ${m} min`)])
      await second.locator('.timeline-list .text', { hasText: `posted after ${m} min` }).first().waitFor({ timeout: 30000 })
      log('after', m, 'min: post ms', samples.at(-1)[1])
    }
  }
  log('windows before close:', ps(`powershell -NoProfile -ExecutionPolicy Bypass -File '${winDir}\\listwin.ps1' 2>&1`).trim().replace(/\r?\n/g, ' / '))
  await browser.close().catch(() => {})
  stopApp()
  for (let i = 0; i < 30; i++) {
    await sleep(1000)
    if (ps(`(Get-Process nomie-dev -ErrorAction SilentlyContinue | Measure-Object).Count`).trim() === '0') break
  }
  const alive = ps(`(Get-Process nomie-dev -ErrorAction SilentlyContinue | Measure-Object).Count`).trim()
  log('process after close:', alive)
  if (alive !== '0') {
    log('windows left:', ps(`powershell -NoProfile -ExecutionPolicy Bypass -File '${winDir}\\listwin.ps1' 2>&1`).trim().replace(/\r?\n/g, ' / '))
    ps(`Get-Process nomie-dev -ErrorAction SilentlyContinue | Stop-Process -Force`)
    await sleep(2000)
  }
  log('files:', ps(`Get-ChildItem -Recurse -File '${data}' | ForEach-Object { $_.FullName.Replace('${data}','<data>') + ' ' + $_.Length }`).trim().replace(/\r?\n/g, ' / '))

  // 開き直す: 端末の鍵で合言葉を聞かずに開き、投稿が残る
  launch()
  browser = await connect()
  ;[ui] = await waitUi(browser)
  await ui.getByText('データのフォルダ').first().waitFor()
  await ui.locator('input[name="data-folder-path"]').fill(data)
  await clickButton(ui, '打ち込んだ場所を開く')
  await sleep(4000)
  const asked = await ui.getByText('合言葉を入れてください').count()
  log('reopen asked the passphrase:', asked > 0)
  await openWorkspace(ui)
  await ui.locator('.timeline-list .text', { hasText: 'posted at the start' }).first().waitFor({ timeout: 30000 })
  log('reopened: the post remains')
  await browser.close().catch(() => {})
  stopApp()
  await sleep(8000)
} finally {
  relay.kill()
  ps(`Get-Process nomie-dev -ErrorAction SilentlyContinue | Stop-Process -Force`)
}
// 場所が残っていないか
log('leaks in LOCALAPPDATA/TEMP:', ps(`Get-ChildItem -Recurse -File "$env:LOCALAPPDATA\\net.f482.nomie.dev","$env:TEMP" -ErrorAction SilentlyContinue | Select-String -Pattern 'data-marker-XYZ' -SimpleMatch -List -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }`).trim() || 'none')
log('app data:', ps(`Get-ChildItem -Recurse "$env:LOCALAPPDATA\\net.f482.nomie.dev" -ErrorAction SilentlyContinue | Select-Object -First 30 | ForEach-Object { $_.FullName.Replace($env:LOCALAPPDATA,'') }`).trim().replace(/\r?\n/g, ' / '))
log('registry HKCU:', ps(`reg export HKCU "$env:TEMP\\nomie-hkcu.reg" /y | Out-Null; $hit = Select-String -Path "$env:TEMP\\nomie-hkcu.reg" -Pattern 'data-marker-XYZ' -SimpleMatch -Encoding Unicode; Remove-Item "$env:TEMP\\nomie-hkcu.reg"; if ($hit) { $hit.Line } else { 'none' }`).trim())
log('credentials:', ps(`cmdkey /list | Select-String nomie`).trim().replace(/\r?\n/g, ' / '))
