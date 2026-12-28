// 実機 (またはエミュレーター) で、アプリを冷えた状態から開き、ワークスペースが中継サーバにつながるまでの秒数を測る (change android-sync-engine)。
// スマホの速さに効きそうな変更 (debug のビルドの設定、暗号・QuickJS・接続まわり) のときに流す。CLAUDE.md の「実機での確かめを勧める変更」を参照。
// データには触れない: アプリを裏に回してプロセスだけを落とし (force-stop はしない)、開き直して、前に開いていたワークスペースか一覧の最初のワークスペースを見る。
// 実機に流すのは、使う人に了承をもらってから。playwright を解決するため client-web/scripts に写して流す (android-check.mjs と同じ)
import { execFileSync } from 'node:child_process'
import { _android } from 'playwright'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const serial = process.env.SERIAL ?? ''
if (!serial) throw new Error('SERIAL is required')
const pkg = process.env.PKG ?? 'net.f482.nomie.debug'
const maxSeconds = Number(process.env.MAX_SECONDS ?? '10')
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args])
    .toString()
    .trim()
const [device] = (await _android.devices({ omitDriverInstall: true })).filter(
  (d) => d.serial() === serial
)
if (!device) throw new Error(`no ${serial}`)

let ok = false
try {
  adb('shell', 'input', 'keyevent', '3')
  await sleep(1500)
  adb('shell', 'am', 'kill', pkg)
  await sleep(1500)
  log('process before launch:', adb('shell', `pidof ${pkg} || true`).trim() || '(none)')
  adb('logcat', '-c')
  const t0 = Date.now()
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/net.f482.nomie.MainActivity`)
  const page = await (await device.webView({ pkg }, { timeout: 60000 })).page()
  const connected = page.locator(
    '.workspace-header .connection[data-connection="connected"]'
  )
  const link = page.locator('a[href*="#/w/"]').first()
  await Promise.race([
    connected.waitFor({ timeout: 60000 }),
    link.waitFor({ timeout: 60000 }),
  ]).catch(() => {})
  if ((await connected.count()) === 0 && (await link.count()) > 0) {
    await link.click()
  }
  await connected.waitFor({ timeout: 120000 })
  const seconds = (Date.now() - t0) / 1000
  ok = seconds <= maxSeconds
  log(
    `connected ${seconds.toFixed(1)} s after the launch (limit ${maxSeconds} s)`
  )
} catch (e) {
  log('FAILED', String(e).slice(0, 300))
} finally {
  const engine = adb('logcat', '-d', '-s', 'nomie_engine:*', 'nomie_lib:*')
  log(
    'engine log:',
    engine
      .split('\n')
      .filter((l) => /nomie_(engine|lib)/.test(l))
      .slice(-8)
      .map((l) => l.replace(/^.*?nomie_(engine|lib)\s*:\s*/, ''))
      .join(' | ') || '(none)'
  )
  await device.close().catch(() => {})
}
log(ok ? 'OK' : 'NG')
process.exit(ok ? 0 : 1)
