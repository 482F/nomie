// 試しのインストーラ (nomie-dev, 識別子 net.f482.nomie.dev) で、.nomie の関連付けと「最近使ったファイル」を確かめる (WSL から)
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const ps = (script) => {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}; exit 0`], { cwd: '/mnt/c' }).toString()
  } catch (e) {
    return `(powershell failed: ${String(e.stderr ?? e).slice(0, 300)})`
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const one = (s) => s.trim().replace(/\r?\n/g, ' / ')
const winDir = process.env.NOMIE_WIN_DIR ?? 'C:\\claude-proto\\tdf'
const data = `${winDir}\\data-marker-XYZ`
const setup = `${winDir}\\nomie-dev_0.1.0_x64-setup.exe`
const installDir = '$env:LOCALAPPDATA\\nomie-dev'
const recentState = () =>
  one(ps(`"recentdocs-key: " + (Test-Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\RecentDocs\\.nomie'); "recent-lnk: " + ((Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Recent" -Filter '*.nomie*' -ErrorAction SilentlyContinue | Measure-Object).Count); "recent-folder-lnk: " + ((Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Recent" -Filter 'data-marker*' -ErrorAction SilentlyContinue | Measure-Object).Count); "jumplist-marker: " + ((Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Recent\\AutomaticDestinations","$env:APPDATA\\Microsoft\\Windows\\Recent\\CustomDestinations" -File -ErrorAction SilentlyContinue | Select-String -Pattern 'data-marker' -SimpleMatch -Encoding Unicode -List | Measure-Object).Count)`))
function stopApp() {
  ps(`Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public delegate bool EnumProc(IntPtr h, IntPtr p); [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);';
   $p = (Get-Process nomie-dev -ErrorAction SilentlyContinue | Select-Object -First 1).Id;
   if ($p) { [W.U]::EnumWindows({ param($h,$x) $id=0; [void][W.U]::GetWindowThreadProcessId($h,[ref]$id); $c=New-Object System.Text.StringBuilder 256; [void][W.U]::GetClassName($h,$c,256); if ($id -eq $p -and [W.U]::IsWindowVisible($h) -and $c.ToString() -eq 'Tauri Window') { [void][W.U]::PostMessage($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero) }; $true }, [IntPtr]::Zero) | Out-Null }`)
}
async function waitGone() {
  for (let i = 0; i < 30; i++) {
    if (one(ps(`(Get-Process nomie-dev -ErrorAction SilentlyContinue | Measure-Object).Count`)) === '0') return true
    await sleep(1000)
  }
  return false
}

if (one(ps(`Test-Path 'HKCU:\\Software\\Classes\\.nomie'`)) !== 'False') throw new Error('.nomie is already registered; stop')
if (one(ps(`Test-Path "${installDir}"`)) !== 'False') throw new Error('nomie-dev is already installed; stop')
if (one(ps(`Test-Path '${data}\\workspaces.nomie'`)) !== 'True') throw new Error('no data folder from the earlier check')
log('before:', recentState())
log('install:', one(ps(`Start-Process -FilePath '${setup}' -ArgumentList '/S' -Wait; Get-ChildItem "${installDir}" | ForEach-Object { $_.Name }`)))
log('.nomie:', one(ps(`(Get-ItemProperty 'HKCU:\\Software\\Classes\\.nomie').'(default)'`)))
log('progid:', one(ps(`Get-ChildItem -Recurse 'HKCU:\\Software\\Classes\\nomie.datafolder' | ForEach-Object { $_.Name.Replace('HKEY_CURRENT_USER\\Software\\Classes\\','') + ' = ' + ($_.GetValue('') ) }; "EditFlags=" + (Get-ItemProperty 'HKCU:\\Software\\Classes\\nomie.datafolder').EditFlags`)))
// 関連付けで開く (エクスプローラーでダブルクリックするのと同じ ShellExecute)
ps(`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9333'; Start-Process -FilePath '${data}\\workspaces.nomie'`)
let browser
for (let i = 0; i < 60 && !browser; i++) {
  try {
    browser = await chromium.connectOverCDP('http://localhost:9333')
  } catch {
    await sleep(1000)
  }
}
if (!browser) throw new Error('no CDP')
let ui
for (let i = 0; i < 60 && !ui; i++) {
  ui = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('http') && !p.url().includes('host.html'))
  if (!ui) await sleep(500)
}
log('exe path:', one(ps(`(Get-Process nomie-dev | Select-Object -First 1).Path.Replace($env:LOCALAPPDATA,'<LOCALAPPDATA>')`)))
await ui.locator('a', { hasText: 'e2e' }).first().waitFor({ timeout: 60000 })
log('opened by the association: the folder and its workspace e2e are shown, passphrase asked:', await ui.locator('input[name="passphrase"]').count() > 0)
await browser.close().catch(() => {})
stopApp()
log('exited after close:', await waitGone())
log('after ShellExecute:', recentState())
// エクスプローラーに開かせる (ダブルクリックに近い)
ps(`Start-Process explorer.exe -ArgumentList '"${data}\\workspaces.nomie"'`)
let started = false
for (let i = 0; i < 30 && !started; i++) {
  await sleep(1000)
  started = one(ps(`(Get-Process nomie-dev -ErrorAction SilentlyContinue | Measure-Object).Count`)) !== '0'
}
log('explorer started the app:', started)
await sleep(5000)
stopApp()
log('exited after close:', await waitGone())
log('after explorer:', recentState())
log('uninstall:', one(ps(`Start-Process -FilePath "${installDir}\\uninstall.exe" -ArgumentList '/S' -Wait; Start-Sleep 3; "dir: " + (Test-Path "${installDir}"); ".nomie: " + (Test-Path 'HKCU:\\Software\\Classes\\.nomie'); "progid: " + (Test-Path 'HKCU:\\Software\\Classes\\nomie.datafolder')`)))
