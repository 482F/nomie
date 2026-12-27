// change tab-shell: 画面の中のタブで 2 つのワークスペースを同時に開き、タブを替えても画面が残り、
// 読み込み直してもタブが戻り、新しいウィンドウは自分のタブで始まり、アプリを終えて開き直すとウィンドウとタブが戻り、
// 残したタブのファイルに中身が平文で出ないことを確かめる。各段のスクリーンショットを E2E_SHOTS に書く
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { wd } from './wd.mjs'
import { session, S, sleep, trayMenu } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const data = process.env.E2E_DATA
const xdg = process.env.E2E_XDG
const env = { XDG_DATA_HOME: xdg }
const pass = 'e2e-passphrase-123'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const short = (t) => t.slice(0, 300).replace(/\n/g, ' | ')

// 中継サーバ (pinipi/server) を立てる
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
const relayUrl = `ws://localhost:${port}`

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

const alive = () =>
  spawnSync('pgrep', ['-f', 'src-tauri/target/debug/nomie']).status === 0
/** トレイの「終了」を選び、プロセスが終わるのを待つ (終わった ms を返す。終わらなければ null) */
async function quitFromTray(ms = 15000) {
  trayMenu('終了')
  const started = Date.now()
  while (alive() && Date.now() < started + ms) await sleep(300)
  return alive() ? null : Date.now() - started
}
/** アプリを開き直し、合言葉で開いて、画面のウィンドウごとのタブを返す */
async function reopen() {
  sid = await session(app, env)
  const r = S(sid)
  await r.waitText('データのフォルダ')
  await r.setField('data-folder-path', data)
  await r.clickButton('打ち込んだ場所を開く')
  await sleep(3000)
  if ((await r.text()).includes('合言葉を入れてください')) {
    await r.setField('passphrase', pass)
    await r.clickButton('開く')
  }
  await waitSel(r, '[role="tab"]', 60000)
  await sleep(5000)
  const windows = []
  for (const h of await r.handles()) {
    await r.switchTo(h)
    if ((await r.title()) === 'nomie host') continue
    windows.push({ h, tabs: await tabs(r).catch(() => []) })
  }
  return { r, windows }
}

const shots = process.env.E2E_SHOTS ?? '/tmp/e2e/shots'
mkdirSync(shots, { recursive: true })
/** 見えているタブの中身の中 */
const vis = '.tab-pane:not(.tab-pane--hidden) '
let sid
async function shot(name) {
  const png = await wd('GET', `/session/${sid}/screenshot`)
  writeFileSync(join(shots, `${name}.png`), Buffer.from(png, 'base64'))
  log('screenshot', name)
}
async function tabs(s) {
  return await s.exec(
    `return [...document.querySelectorAll('[role="tab"]')].map(t => (t.getAttribute('aria-selected') === 'true' ? '*' : '') + t.innerText.trim())`
  )
}
async function createAndPost(s, name, text) {
  await fill(
    s,
    vis + 'form[data-form="create"] input[name="serverUrl"]',
    relayUrl
  )
  await fill(
    s,
    vis + 'form[data-form="create"] input[name="serverPass"]',
    'pass'
  )
  await fill(s, vis + 'form[data-form="create"] input[name="name"]', name)
  await fill(
    s,
    vis + 'form[data-form="create"] input[name="workspacePass"]',
    'workspace-pass'
  )
  await click(s, vis + 'form[data-form="create"] button[type="submit"]')
  await waitSel(
    s,
    vis + '.workspace-header .connection[data-connection="connected"]',
    60000
  )
  await click(s, vis + '.workspace-header .login')
  await fill(s, vis + '.login-dialog input[name="userHandle"]', 'e2e')
  await fill(s, vis + '.login-dialog input[name="displayName"]', 'E2E')
  await click(s, vis + '.login-dialog button[type="submit"]')
  await waitSel(s, vis + '.post-form textarea')
  await fill(s, vis + '.post-form textarea', text)
  await s.exec(
    `document.querySelector(arguments[0]).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true`,
    [vis + '.post-form textarea']
  )
  await s.waitText(text)
  log('posted in', name)
}
async function visibleText(s) {
  return await s.exec(
    `return document.querySelector(arguments[0])?.innerText ?? ''`,
    [vis.trim()]
  )
}
function check(ok, what) {
  log(ok ? 'OK ' : 'NG ', what)
  if (!ok) process.exitCode = 1
}

try {
  sid = await session(app, env)
  const s = S(sid)
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', data)
  await s.clickButton('打ち込んだ場所に作る')
  await s.waitText('新しいデータのフォルダ')
  await s.setField('name', 'タブのフォルダ')
  await s.setField('new-passphrase', pass)
  await s.setField('new-passphrase-again', pass)
  await s.clickButton('作る')
  await waitSel(s, vis + 'form[data-form="create"]', 60000)
  log('tabs:', await tabs(s))
  await shot('1-first-tab-home')

  await createAndPost(s, 'ws-one', 'posted in the first tab')
  log('tabs:', await tabs(s))

  await click(s, 'button[aria-label="タブを足す"]')
  await waitSel(s, vis + 'form[data-form="create"]')
  await createAndPost(s, 'ws-two', 'posted in the second tab')
  const t2 = await tabs(s)
  log('tabs:', t2)
  check(
    t2.length === 2 && t2[1].startsWith('*ws-two'),
    'two tabs, the second shows ws-two'
  )
  check(
    !(await visibleText(s)).includes('posted in the first tab'),
    'the second tab does not show the first post'
  )
  await shot('2-second-tab-ws-two')

  await s.exec(`document.querySelector('[role="tab"]').click(); return true`)
  await sleep(500)
  const v1 = await visibleText(s)
  check(
    v1.includes('posted in the first tab') && v1.includes('ws-one'),
    'back on the first tab, ws-one and its post are shown'
  )
  check(
    await s.exec(
      `return document.querySelectorAll('.workspace-header').length === 2`
    ),
    'both workspace screens stay in the page'
  )
  await shot('3-back-to-first-tab')
  // 隠れたタブの timeline の寸法が 0 にならない (寸法で読み足しと追従を決めるため)
  const hidden = await s.exec(
    `const l = document.querySelector('.tab-pane--hidden .timeline-list'); return l ? [l.clientHeight, l.scrollHeight] : null`
  )
  log('hidden timeline size [clientHeight, scrollHeight]:', hidden)
  check(
    hidden !== null && hidden[0] > 0 && hidden[1] > 0,
    'the hidden tab keeps the size of its timeline'
  )

  // 読み込み直してもタブが戻る (Rust に残したウィンドウのタブ)
  await s.exec('location.reload(); return true')
  await sleep(3000)
  await waitSel(s, '[role="tab"]', 60000)
  await sleep(2000)
  const t3 = await tabs(s)
  log('tabs after reload:', t3)
  check(
    t3.length === 2 && t3[0].startsWith('*ws-one'),
    'after reload the same two tabs come back'
  )
  await s.waitText('posted in the first tab', 30000)
  await shot('4-after-reload')

  // 新しいウィンドウは自分のタブ (一覧 1 つ) で始まる
  await s.exec(
    `window.__TAURI_INTERNALS__.invoke('window_open_ui'); return true`
  )
  await sleep(4000)
  const windowTabs = async () => {
    const all = []
    for (const h of await s.handles()) {
      await s.switchTo(h)
      if ((await s.title()) === 'nomie host') continue
      all.push({ h, tabs: await tabs(s).catch(() => []) })
    }
    return all
  }
  const before = await windowTabs()
  log('windows:', JSON.stringify(before.map((w) => w.tabs)))
  check(
    before.length === 2 &&
      before.some((w) => w.tabs.length === 1 && !w.tabs[0].includes('ws-')),
    'a new window starts with one home tab'
  )
  await sleep(2000)
  // トレイの「終了」で終える (開いていたウィンドウとタブをすべて残す)
  const quitMs = await quitFromTray()
  check(quitMs !== null, `quitting from the tray ends the app (${quitMs} ms)`)
  await wd('DELETE', `/session/${sid}`).catch(() => {})
  await sleep(1000)

  // 残したタブのファイル: 平文でワークスペースの名前やフォルダの場所が出ない
  const dir = join(homedir(), '.local/share/net.f482.nomie/ui-sessions')
  const files = readdirSync(dir)
  log('ui-sessions files:', files.length)
  check(files.length === 1, 'one file for the folder')
  const bytes = readFileSync(join(dir, files[0]))
  check(
    !bytes.includes('ws-one') && !bytes.includes(data),
    'the file holds no plain workspace name or folder path'
  )

  // アプリを開き直し、合言葉で開くと、ウィンドウとタブが戻る
  const reopened = await reopen()
  const s2 = reopened.r
  const after = reopened.windows.map((w) => w.tabs)
  log('windows after restart:', JSON.stringify(after))
  check(
    after.length === 2 &&
      after.some(
        (t) =>
          t.length === 2 &&
          t[0].startsWith('*ws-one') &&
          t[1].startsWith('ws-two')
      ) &&
      after.some((t) => t.length === 1),
    'after restart both windows and their tabs come back'
  )
  for (const h of await s2.handles()) {
    await s2.switchTo(h)
    if ((await s2.title()) === 'nomie host') continue
    if ((await tabs(s2)).length !== 2) continue
    log(
      'restored window visibility, focus, size:',
      await s2.exec(
        'return [document.visibilityState, document.hasFocus(), innerWidth, innerHeight]'
      )
    )
    const restored = await s2.exec(
      `return document.querySelector(arguments[0])?.innerText ?? ''`,
      [vis.trim()]
    )
    check(
      restored.includes('posted in the first tab'),
      'the restored tab shows the post'
    )
    // タブを替えた直後に読み直しても、替えた後のタブが戻る (保存を待たずに送っても、読む前に書き込みの列を待つ)
    await s2.exec(
      `document.querySelectorAll('[role="tab"]')[1].click(); location.reload(); return true`
    )
    await sleep(3000)
    await waitSel(s2, '[role="tab"]', 60000)
    await sleep(1000)
    const t4 = await tabs(s2)
    log('tabs after select + reload:', t4)
    check(
      t4.length === 2 && t4[1].startsWith('*ws-two'),
      'a reload right after selecting keeps the selected tab'
    )
  }
  // 隠れたタブに保存していない編集があるとき、トレイの「終了」でそのタブを見せて聞く。やめれば終えず、捨てれば終える
  for (const h of await s2.handles()) {
    await s2.switchTo(h)
    if ((await s2.title()) === 'nomie host') continue
    if ((await tabs(s2)).length === 2) break
  }
  await s2.exec(
    `document.querySelectorAll('[role="tab"]')[0].click(); return true`
  )
  await sleep(500)
  await click(s2, vis + '.record-link')
  await waitSel(s2, vis + '.edit')
  await click(s2, vis + '.edit')
  await fill(s2, vis + '.note-editor textarea', 'unsaved edit')
  await s2.exec(
    `document.querySelectorAll('[role="tab"]')[1].click(); return true`
  )
  await sleep(1500)
  // Tauri 版の window.confirm は dialog のプラグインの GTK のダイアログ (WebDriver の alert ではない)。wmctrl で現れたウィンドウを見て、閉じる (やめる)
  const windowIds = () =>
    execFileSync('wmctrl', ['-l'])
      .toString()
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(/\s+/)[0])
  const visibleWindows = () =>
    spawnSync('bash', [
      '-c',
      'for w in $(xdotool search --onlyvisible --name "."); do echo "$w $(xdotool getwindowname $w)"; done',
    ])
      .stdout.toString()
      .trim()
  /** トレイの「終了」を選び、確かめのダイアログ (新しく見えたウィンドウ) を待って、その id を返す */
  async function quitAndWaitDialog() {
    const openWindows = new Set(windowIds())
    trayMenu('終了')
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      const id = windowIds().find((w) => !openWindows.has(w))
      if (id) return id
    }
    return null
  }
  const dialog = await quitAndWaitDialog()
  check(dialog !== null, 'quitting shows a confirmation for the unsaved edit')
  log('visible x windows:', visibleWindows())
  if (dialog !== null) {
    execFileSync('wmctrl', ['-i', '-c', dialog])
  }
  await sleep(2000)
  check(alive(), 'closing the confirmation cancels quitting')
  const t5 = await tabs(s2)
  log('tabs after cancelling:', t5)
  check(
    t5[0]?.startsWith('*ws-one · note/view'),
    'the tab with the unsaved edit is shown'
  )
  check(
    (await s2.exec(
      `return document.querySelector(arguments[0])?.value ?? null`,
      [vis + '.note-editor textarea']
    )) === 'unsaved edit',
    'the unsaved edit stays'
  )
  // もう一度「終了」を選び、ダイアログで「はい」(Enter) を押すと終える
  await s2.exec(
    `document.querySelectorAll('[role="tab"]')[1].click(); return true`
  )
  await sleep(1000)
  const dialog2 = await quitAndWaitDialog()
  check(dialog2 !== null, 'quitting again asks again')
  if (dialog2 !== null) {
    execFileSync('xdotool', [
      'windowactivate',
      '--sync',
      String(parseInt(dialog2, 16)),
    ])
    execFileSync('xdotool', ['key', 'alt+o'])
  }
  const started = Date.now()
  while (alive() && Date.now() < started + 15000) await sleep(300)
  check(
    !alive(),
    `discarding the edit ends the app (${Date.now() - started} ms)`
  )
  await wd('DELETE', `/session/${sid}`).catch(() => {})
  await sleep(1000)

  // 開き直すと、1 件の画面のタブも戻る
  const third = await reopen()
  log(
    'windows after the second restart:',
    JSON.stringify(third.windows.map((w) => w.tabs))
  )
  check(
    third.windows.some((w) => w.tabs.some((t) => t.includes('note/view'))),
    'the note tab comes back'
  )
  const quit3 = await quitFromTray()
  check(quit3 !== null, 'the last quit ends the app')
  await wd('DELETE', `/session/${sid}`).catch(() => {})
} finally {
  relay.kill()
}
