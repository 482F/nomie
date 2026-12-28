// Android のエミュレーターで、アプリを閉じている間に裏での同期が相手の投稿を受け取ることを確かめる (change android-sync-engine の tasks 2.3・2.4)。
// 定期: アプリを閉じてプロセスを落とし、相手が投稿してから WorkManager の予約を動かす → 中継サーバを止めてから開いて、相手の投稿が見える。
// 常時: 常時にして戻るボタンで画面を閉じ、相手が投稿する → 中継サーバを止めてから開いて、相手の投稿が見える。
// 始める前と終わった後にアプリのデータを消す。SERIAL は必ずエミュレーター (emulator-NNNN) にする (実機のデータに触れない)。
// playwright を解決するため client-web/scripts に写して流す (android-check.mjs と同じ)。相手は background-peer.ts
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _android } from 'playwright'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const serial = process.env.SERIAL ?? ''
if (!/^emulator-\d+$/.test(serial))
  throw new Error('SERIAL must be an emulator')
const apk = process.env.APK
const testDir = process.env.TEST_DIR
const peerSource = readFileSync(process.env.PEER_TS, 'utf8')
const pkg = 'net.f482.nomie.debug'
const pass = 'android-passphrase-1'
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args])
    .toString()
    .trim()
const port = 26000 + Math.floor(Math.random() * 1000)
const settings = {
  server: { url: `ws://localhost:${port}`, pass: 'pass' },
  workspace: { name: 'e2e', pass: 'workspace-pass' },
}
// 中継サーバは止めて立て直すので、ワークスペースの登録をファイルに置く
const relayDb = join(mkdtempSync(join(tmpdir(), 'relay-')), 'relay.db')
let relay = null
const peers = []
function startRelay() {
  relay = spawn(process.execPath, [process.env.RELAY_MAIN], {
    env: {
      ...process.env,
      SERVER_HOST: 'localhost',
      SERVER_PORT: String(port),
      SERVER_HTTPS_ENABLED: '',
      SQLITE_PATH: relayDb,
      SERVER_PASS_HASH_VALUE:
        'bfb2331151d805c5e7e7d737670239d74815fa655ccfb60a9bd1d8e66bdd39ea80045e3801f7ef494e1b990ee7426f52e32e5b354c7c1da649ccd81de15114df',
      SERVER_PASS_SALT: 'salt',
      SERVER_PASS_STRETCHING_NUM: '2',
      SERVER_PASS_HASH_ALGORITHM: 'SHA-512',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  return sleep(2000)
}
function stopRelay() {
  relay?.kill()
  relay = null
  return sleep(1000)
}
async function startPeer(text) {
  const peer = spawn(
    process.execPath,
    ['--input-type=module-typescript', '-e', peerSource],
    {
      cwd: testDir,
      env: {
        ...process.env,
        PEER_SETTINGS: JSON.stringify(settings),
        PEER_TEXT: text,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  )
  peers.push(peer)
  await new Promise((resolve, reject) => {
    peer.stdout.on('data', (d) => {
      if (String(d).includes('peer posted')) resolve()
    })
    peer.on('exit', (code) => reject(new Error(`the peer exited: ${code}`)))
  })
  return peer
}
// 定期の予約は 15 分より前に動かすと WorkManager が後回しにするので、エミュレーターの時計を進めてから動かす (root が要る。
// adbd が立て直されるので、playwright がつなぐ前に root にする)
execFileSync('adb', ['-s', serial, 'root'])
execFileSync('adb', ['-s', serial, 'wait-for-device'])
await sleep(2000)
const clockAtStart = Number(adb('shell', 'date', '+%s'))
const startedAt = Date.now()
const [device] = (await _android.devices({ omitDriverInstall: true })).filter(
  (d) => d.serial() === serial
)
if (!device) throw new Error(`no ${serial}`)

async function launch() {
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/net.f482.nomie.MainActivity`)
  const webView = await device.webView({ pkg }, { timeout: 60000 })
  return await webView.page()
}
const pid = () => {
  try {
    return adb('shell', 'pidof', pkg)
  } catch {
    return ''
  }
}
/** 投稿が見えるまで待つ。一覧が出ていればワークスペースを開く (開き直したときに前のワークスペースの画面が出ることもある)。見えたら真 */
async function seesPost(page, text) {
  const post = page.locator('.timeline-list .text', { hasText: text }).first()
  const link = page.locator('a', { hasText: 'e2e' }).first()
  await Promise.race([
    post.waitFor({ timeout: 60000 }),
    link.waitFor({ timeout: 60000 }),
  ]).catch(() => {})
  if ((await post.count()) === 0 && (await link.count()) > 0) await link.click()
  return await post.waitFor({ timeout: 30000 }).then(
    () => true,
    async () => {
      log(
        'the post did not appear; page:',
        (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        )
          .slice(0, 300)
          .replace(/\n/g, ' | ')
      )
      return false
    }
  )
}
const syncLog = () => adb('logcat', '-d', '-s', 'nomie-sync:*')

let ok = true
try {
  await startRelay()
  if (apk) log('install:', adb('install', '-r', apk))
  adb('shell', 'pm', 'clear', pkg)
  adb('reverse', `tcp:${port}`, `tcp:${port}`)
  adb('logcat', '-c')
  let page = await launch()
  await page.locator('input[name="new-passphrase"]').waitFor({ timeout: 60000 })
  await page.locator('input[name="name"]').fill('Android のフォルダ')
  await page.locator('input[name="new-passphrase"]').fill(pass)
  await page.locator('input[name="new-passphrase-again"]').fill(pass)
  await page.getByRole('button', { name: '作る', exact: true }).click()
  const form = page.locator('form[data-form="create"]')
  await form.waitFor({ timeout: 120000 })
  await form.locator('input[name="serverUrl"]').fill(settings.server.url)
  await form.locator('input[name="serverPass"]').fill(settings.server.pass)
  await form.locator('input[name="name"]').fill(settings.workspace.name)
  await form
    .locator('input[name="workspacePass"]')
    .fill(settings.workspace.pass)
  await form.locator('button[type="submit"]').click()
  await page
    .locator('.workspace-header .connection[data-connection="connected"]')
    .waitFor({ timeout: 60000 })
  await page.locator('.workspace-header .login').click()
  await page.locator('.login-dialog input[name="userHandle"]').fill('droid')
  await page.locator('.login-dialog input[name="displayName"]').fill('Droid')
  await page.locator('.login-dialog button[type="submit"]').click()
  await page.locator('.post-form textarea').fill('posted on android')
  await page.locator('.post-form textarea').press('Control+Enter')
  await page
    .locator('.timeline-list .text', { hasText: 'posted on android' })
    .first()
    .waitFor({ timeout: 30000 })
  log(
    'created the folder and the workspace, and posted (screen via the relay to the QuickJS core)'
  )

  // ---- 定期 ----
  adb('shell', 'input', 'keyevent', '3')
  await sleep(2000)
  adb('shell', 'am', 'kill', pkg)
  await sleep(2000)
  log('closed the app; process:', pid() || '(none)')
  let peer = await startPeer('posted by the peer while the app is closed')
  log('the peer posted')
  // WorkManager の予約 (JobScheduler の名前空間 androidx.work.systemjobscheduler) を探して動かす。
  // プロセスの起動で WorkManager が予約を立て直すと番号が変わるので、結果が出るまで探し直して動かす
  const findJob = () =>
    adb('shell', 'dumpsys', 'jobscheduler')
      .split('\n')
      .map((l) =>
        l.match(
          /^\s*JOB (\S+):u\d+a\d+\/(\d+): .*net\.f482\.nomie\.debug\/androidx\.work/
        )
      )
      .find(Boolean)
  adb('logcat', '-c')
  const t0 = Date.now()
  const lineOf = (text) =>
    syncLog()
      .split('\n')
      .find((l) => l.includes(text)) ?? ''
  let result = ''
  for (let attempt = 0; attempt < 6 && !result; attempt++) {
    const now = Number(adb('shell', 'date', '+%s'))
    adb('shell', 'date', `@${now + 16 * 60}`)
    const job = findJob()
    log('run the WorkManager job:', job ? `${job[1]} ${job[2]}` : '(none)')
    if (job)
      adb(
        'shell',
        'cmd',
        'jobscheduler',
        'run',
        '-f',
        '-n',
        job[1],
        pkg,
        job[2]
      )
    // 動き出したら終わるまで (最長 3 分)、動き出さなければ探し直して動かす
    const until = Date.now() + 20000
    while (
      !result &&
      (Date.now() < until ||
        (lineOf('periodic run started') && Date.now() - t0 < 300000))
    ) {
      await sleep(2000)
      result = lineOf('periodic run:')
    }
  }
  log(
    'periodic run:',
    result.replace(/^.*periodic run: /, '') || '(none)',
    'in',
    Math.round((Date.now() - t0) / 1000),
    's'
  )
  peer.kill()
  await stopRelay()
  page = await launch()
  const periodicOk = await seesPost(
    page,
    'posted by the peer while the app is closed'
  )
  log('with the relay stopped, the app shows the peer post:', periodicOk)
  await page.goto(page.url().replace(/#.*$/, '#/')).catch(() => {})
  await sleep(1500)
  log(
    'home page last run:',
    (await page.locator('body').innerText()).match(
      /最後に裏で[^\n]*\n?[^\n]*/
    )?.[0] ?? '(not shown)'
  )
  ok &&= result.includes('synced') && periodicOk

  // ---- 常時 ----
  await startRelay()
  await page.getByRole('radio', { name: /^常時/ }).click()
  await sleep(3000)
  log(
    'always: service',
    adb('shell', 'dumpsys', 'activity', 'services', pkg).includes('SyncService')
      ? 'running'
      : 'not running'
  )
  adb('shell', 'input', 'keyevent', '4')
  await sleep(3000)
  log('closed the screen with back; process:', pid() || '(none)')
  peer = await startPeer('posted by the peer while the service runs')
  await sleep(30000)
  peer.kill()
  await stopRelay()
  log(
    'crash log:',
    adb('logcat', '-d', '-b', 'crash').split('\n').slice(0, 4).join(' | ') ||
      '(empty)'
  )
  page = await launch()
  const alwaysOk = await seesPost(
    page,
    'posted by the peer while the service runs'
  )
  log(
    'with the relay stopped, the app shows the post sent while the service ran:',
    alwaysOk
  )
  ok &&= alwaysOk
  log(
    'sync log:',
    syncLog()
      .split('\n')
      .filter((l) => l.includes('nomie-sync'))
      .map((l) => l.replace(/^.*nomie-sync\s*:\s*/, ''))
      .join(' | ')
  )
} catch (e) {
  ok = false
  log('FAILED', e)
} finally {
  for (const peer of peers) peer.kill()
  try {
    adb(
      'shell',
      'date',
      `@${clockAtStart + Math.round((Date.now() - startedAt) / 1000)}`
    )
  } catch {}
  await stopRelay()
  try {
    adb('shell', 'am', 'force-stop', pkg)
    adb('shell', 'pm', 'clear', pkg)
    adb('reverse', '--remove', `tcp:${port}`)
  } catch (e) {
    log('cleanup:', String(e).slice(0, 200))
  }
  await device.close().catch(() => {})
}
log(ok ? 'OK' : 'NG')
process.exit(ok ? 0 : 1)
