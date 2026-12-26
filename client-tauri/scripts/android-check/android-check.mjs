// Android のエミュレーターで、debug のアプリ (net.f482.nomie.debug) のデータのフォルダを確かめる (change tauri-data-folder の tasks 4.3)。
// アプリの中のフォルダを作る → ワークスペースを作って投稿 → 終えて開き直す (端末の鍵で合言葉を聞かない) → DB が暗号化されている →
// 戻るボタンで閉じたときに落ちるか (tasks 0.9)、端末の印 (ANDROID_ID のハッシュ) が起動し直しても同じか (tasks 1.6) を見る。始める前と終わった後にアプリのデータを消し、最後にアプリを消す。
// SERIAL は必ずエミュレーター (emulator-NNNN) にする (実機のデータに触れない)
import { execFileSync, spawn } from 'node:child_process'
import { _android } from 'playwright'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const serial = process.env.SERIAL ?? ''
if (!/^emulator-\d+$/.test(serial))
  throw new Error('SERIAL must be an emulator')
const apk = process.env.APK
const pkg = 'net.f482.nomie.debug'
const pass = 'android-passphrase-1'
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args])
    .toString()
    .trim()
const port = 26000 + Math.floor(Math.random() * 1000)
const relay = spawn(process.execPath, [process.env.RELAY_MAIN], {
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
await sleep(2000)
const [device] = (await _android.devices({ omitDriverInstall: true })).filter(
  (d) => d.serial() === serial
)
if (!device) throw new Error(`no ${serial}`)

async function launch() {
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/net.f482.nomie.MainActivity`)
  const webView = await device.webView({ pkg }, { timeout: 60000 })
  return await webView.page()
}
async function postAndTime(page, text) {
  const t0 = Date.now()
  await page.locator('.post-form textarea').fill(text)
  await page.locator('.post-form textarea').press('Control+Enter')
  await page
    .locator('.timeline-list .text', { hasText: text })
    .first()
    .waitFor({ timeout: 30000 })
  return Date.now() - t0
}
const pid = () => {
  try {
    return adb('shell', 'pidof', pkg)
  } catch {
    return ''
  }
}

try {
  if (apk) log('install:', adb('install', '-r', apk))
  adb('shell', 'pm', 'clear', pkg)
  adb('reverse', `tcp:${port}`, `tcp:${port}`)
  adb('logcat', '-c')
  let page = await launch()
  await page.locator('input[name="new-passphrase"]').waitFor({ timeout: 60000 })
  log('the create screen is shown for the app folder')
  const mark1 = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('device_mark')
  )
  log(
    'device mark (ANDROID_ID):',
    /^[0-9a-f]{64}$/.test(mark1 ?? '')
      ? 'a 64-hex mark'
      : `unexpected: ${mark1}`
  )
  await page.locator('input[name="name"]').fill('Android のフォルダ')
  await page.locator('input[name="new-passphrase"]').fill(pass)
  await page.locator('input[name="new-passphrase-again"]').fill(pass)
  const t0 = Date.now()
  await page.getByRole('button', { name: '作る', exact: true }).click()
  const form = page.locator('form[data-form="create"]')
  await form.waitFor({ timeout: 120000 })
  log(
    'created and opened the data folder, ms (Argon2id and the first DB):',
    Date.now() - t0
  )
  await form.locator('input[name="serverUrl"]').fill(`ws://localhost:${port}`)
  await form.locator('input[name="serverPass"]').fill('pass')
  await form.locator('input[name="name"]').fill('e2e')
  await form.locator('input[name="workspacePass"]').fill('workspace-pass')
  await form.locator('button[type="submit"]').click()
  await page
    .locator('.workspace-header .connection[data-connection="connected"]')
    .waitFor({ timeout: 60000 })
  await page.locator('.workspace-header .login').click()
  await page.locator('.login-dialog input[name="userHandle"]').fill('droid')
  await page.locator('.login-dialog input[name="displayName"]').fill('Droid')
  await page.locator('.login-dialog button[type="submit"]').click()
  await page.locator('.post-form textarea').waitFor()
  log('posted, ms:', await postAndTime(page, 'posted on android'))
  log('posted again, ms:', await postAndTime(page, 'posted on android again'))
  // 終えて開き直す
  adb('shell', 'am', 'force-stop', pkg)
  await sleep(2000)
  page = await launch()
  const opened = page.locator('a', { hasText: 'e2e' }).first()
  const asked = page.locator('input[name="passphrase"]')
  await Promise.race([
    opened.waitFor({ timeout: 60000 }),
    asked.waitFor({ timeout: 60000 }),
  ])
  log('reopen asked the passphrase:', (await asked.count()) > 0)
  const mark2 = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('device_mark')
  )
  log('device mark is the same after restart:', mark1 === mark2)
  await opened.click()
  await page
    .locator('.timeline-list .text', { hasText: 'posted on android again' })
    .first()
    .waitFor({ timeout: 30000 })
  log('reopened: the post remains')
  // DB のファイル
  const files = adb(
    'shell',
    'run-as',
    pkg,
    'find',
    '.',
    '-path',
    '*data-folder*',
    '-type',
    'f'
  )
  for (const f of files.split(/\s+/).filter(Boolean)) {
    const head = f.endsWith('.db')
      ? adb('shell', 'run-as', pkg, 'head', '-c', '15', f)
      : ''
    log(
      'file',
      f.replace(/^.*data-folder/, '<data>'),
      f.endsWith('.db')
        ? head.startsWith('SQLite format')
          ? 'PLAIN'
          : 'encrypted'
        : ''
    )
  }
  // 戻るボタン (tasks 0.9)
  const before = pid()
  adb('shell', 'input', 'keyevent', '4')
  await sleep(5000)
  log('pid before back:', before, 'after back:', pid() || '(none)')
  const crash = adb('logcat', '-d', '-b', 'crash')
  log(
    'crash log after back:',
    crash ? crash.split('\n').slice(0, 12).join(' | ') : '(empty)'
  )
  const fatal = adb(
    'logcat',
    '-d',
    '-s',
    'AndroidRuntime:E',
    'DEBUG:*',
    'libc:F'
  )
  log(
    'fatal lines:',
    fatal
      .split('\n')
      .filter((l) => /FATAL|signal|Abort/.test(l))
      .slice(0, 8)
      .join(' | ') || '(none)'
  )
  const files2 = adb(
    'shell',
    'run-as',
    pkg,
    'find',
    '.',
    '-path',
    '*data-folder*',
    '-name',
    '*-wal'
  )
  log('wal files after back:', files2 || '(none)')
} finally {
  relay.kill()
  try {
    adb('shell', 'am', 'force-stop', pkg)
    adb('shell', 'pm', 'clear', pkg)
    adb('reverse', '--remove', `tcp:${port}`)
  } catch (e) {
    log('cleanup:', String(e).slice(0, 200))
  }
  await device.close().catch(() => {})
}
