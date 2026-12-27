// タスクトレイへの常駐を確かめる (change tauri-tray の tasks 2.1)。
// 最後の窓を閉じると隠れて本体が残る → 2 回目の起動で出る → トレイの「nomie を表示」で出る →
// 2 つ目の窓は閉じる (隠れない) → トレイの「終了」で DB を閉じてプロセスが終わる。
// トレイのメニューは、appindicator が D-Bus に出す dbusmenu を gdbus で押す (Xvfb には表示する側が無いため)
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { session, S, sleep, trayMenu, wd } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const data = process.env.E2E_DATA
const pass = 'e2e-passphrase-123'
const title = 'E2E のトレイ - nomie'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const short = (t) => t.slice(0, 300).replace(/\n/g, ' | ')
let failed = 0
const check = (ok, what) => {
  log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}

const port = 25000 + Math.floor(Math.random() * 1000)
const relay = spawn(
  process.execPath,
  [new URL('../../../../pinipi/server/src/main.ts', import.meta.url).pathname],
  {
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
  }
)
await sleep(2000)

async function fill(s, selector, value) {
  await s.exec(
    `const i=document.querySelector(arguments[0]); if(!i) throw new Error('no '+arguments[0]); i.value=arguments[1]; i.dispatchEvent(new Event('input',{bubbles:true})); return true`,
    [selector, value]
  )
}
async function click(s, selector) {
  await s.exec(
    `const e=document.querySelector(arguments[0]); if(!e) throw new Error('no '+arguments[0]); e.click(); return true`,
    [selector]
  )
}
async function waitSel(s, selector, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (
      await s.exec('return !!document.querySelector(arguments[0])', [selector])
    )
      return
    await sleep(300)
  }
  throw new Error(`${selector} did not appear; page: ${short(await s.text())}`)
}
async function post(s, text) {
  await fill(s, '.post-form textarea', text)
  await s.exec(
    `document.querySelector('.post-form textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true`
  )
  await s.waitText(text)
}
// 見えている (マップされた) 窓の数。隠した窓は wmctrl に出ない
const mapped = () =>
  execFileSync('wmctrl', ['-l'])
    .toString()
    .split('\n')
    .filter((l) => l.includes(title)).length
const alive = () =>
  spawnSync('pgrep', ['-f', 'src-tauri/target/debug/nomie']).status === 0
// 画面のウィンドウの handle (本体のウィンドウを除く)
async function uiHandles(s) {
  const out = []
  for (const h of await s.handles()) {
    await s.switchTo(h)
    if ((await s.title()) !== 'nomie host') out.push(h)
  }
  if (out[0]) await s.switchTo(out[0])
  return out
}
const files = () => {
  const left = []
  const walk = (d) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name)
      if (n.isDirectory()) walk(p)
      else left.push(p)
    }
  }
  walk(data)
  return left
}
const wal = () => files().filter((f) => f.endsWith('-wal')).length
try {
  const sid = await session(app, {})
  const s = S(sid)
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', data)
  await s.clickButton('打ち込んだ場所に作る')
  await s.waitText('新しいデータのフォルダ')
  await s.setField('name', 'E2E のトレイ')
  await s.setField('new-passphrase', pass)
  await s.setField('new-passphrase-again', pass)
  await s.clickButton('作る')
  await waitSel(s, 'form[data-form="create"]', 60000)
  await fill(
    s,
    'form[data-form="create"] input[name="serverUrl"]',
    `ws://localhost:${port}`
  )
  await fill(s, 'form[data-form="create"] input[name="serverPass"]', 'pass')
  await fill(s, 'form[data-form="create"] input[name="name"]', 'e2e')
  await fill(
    s,
    'form[data-form="create"] input[name="workspacePass"]',
    'workspace-pass'
  )
  await click(s, 'form[data-form="create"] button[type="submit"]')
  await waitSel(
    s,
    '.workspace-header .connection[data-connection="connected"]',
    60000
  )
  await click(s, '.workspace-header .login')
  await fill(s, '.login-dialog input[name="userHandle"]', 'e2e')
  await fill(s, '.login-dialog input[name="displayName"]', 'E2E')
  await click(s, '.login-dialog button[type="submit"]')
  await waitSel(s, '.post-form textarea')
  await post(s, 'posted before hiding')
  log('opened a workspace and posted; windows:', mapped())

  // 1. 最後の窓を閉じると隠れる
  execFileSync('wmctrl', ['-c', title])
  await sleep(3000)
  check(mapped() === 0, 'closing the last window hides it')
  check(alive(), 'the process stays')
  check((await uiHandles(s)).length === 1, 'the window still exists')
  check(wal() > 0, 'the DB stays open (a -wal file exists)')
  await post(s, 'posted while hidden')
  log('the hidden window still posts')

  // 2. 2 回目の起動で出る (窓は増えない)
  const second = spawnSync(app, [], { timeout: 20000 })
  check(
    second.status === 0,
    `the second launch ends at once (${second.status})`
  )
  await sleep(2000)
  check(mapped() === 1, 'the second launch shows the hidden window')
  check((await uiHandles(s)).length === 1, 'no window is added')
  check(
    (await s.text()).includes('posted while hidden'),
    'the shown window keeps the workspace screen'
  )

  // 3. トレイの「nomie を表示」で出る
  execFileSync('wmctrl', ['-c', title])
  await sleep(2000)
  check(mapped() === 0, 'hidden again')
  trayMenu('nomie を表示')
  await sleep(2000)
  check(mapped() === 1, 'the tray menu shows the hidden window')
  await post(s, 'posted after the tray')
  log('the shown window posts')

  // 4. ほかに見えている窓があれば、閉じる (隠さない)
  await s.clickButton('新しいウィンドウ')
  await sleep(3000)
  check((await uiHandles(s)).length === 2, 'a second window opens')
  execFileSync('wmctrl', ['-c', title])
  await sleep(3000)
  check(
    (await uiHandles(s)).length === 1 && mapped() === 1,
    'closing one of two windows closes it'
  )
  execFileSync('wmctrl', ['-c', title])
  await sleep(3000)
  check(
    mapped() === 0 && (await uiHandles(s)).length === 1,
    'the last one hides'
  )
  trayMenu('nomie を表示')
  await sleep(2000)
  check(mapped() === 1, 'only the hidden one comes back')
  execFileSync('wmctrl', ['-c', title])
  await sleep(2000)

  // 5. トレイの「終了」で DB を閉じて終わる
  trayMenu('終了')
  const started = Date.now()
  while (alive() && Date.now() < started + 15000) await sleep(300)
  // 10 秒で強制的に終えるので、それより前に終われば本体が閉じ終えている
  check(
    !alive() && Date.now() - started < 9000,
    `quitting from the tray ends the process after the hosts close (${Date.now() - started} ms)`
  )
  check(wal() === 0, 'no -wal file is left')
  await wd('DELETE', `/session/${sid}`).catch(() => {})
} catch (e) {
  failed++
  log('error:', e.message)
} finally {
  relay.kill()
}
log(failed === 0 ? 'all passed' : `${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
