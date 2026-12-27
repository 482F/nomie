// 2 つのデータのフォルダを同時に開いて混ざらないことを確かめる (change tauri-data-folder の tasks 4.2 のうち、Linux で見られるもの)。
// 1 つ目のフォルダを開いたまま、2 回目の起動で 2 つ目のフォルダの窓を足し、それぞれにワークスペースを作って投稿し、
// 一覧と投稿がそれぞれのフォルダの分だけ見えること、本体のウィンドウが 2 つあることを見る
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { session, S, sleep } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const dataA = `${process.env.E2E_DATA}-a`
const dataB = `${process.env.E2E_DATA}-b`
const xdg = process.env.E2E_XDG
const env = { XDG_DATA_HOME: xdg }
const pass = 'e2e-passphrase-123'
const newPass = 'e2e-new-passphrase-456'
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

async function createFolder(s, path, name) {
  await s.setField('data-folder-path', path)
  await s.clickButton('打ち込んだ場所に作る')
  await s.waitText('新しいデータのフォルダ')
  await s.setField('name', name)
  await s.setField('new-passphrase', pass)
  await s.setField('new-passphrase-again', pass)
  await s.clickButton('作る')
  await waitSel(s, 'form[data-form="create"]', 60000)
}
async function createWorkspaceAndPost(s, workspace, text) {
  await fill(s, 'form[data-form="create"] input[name="serverUrl"]', relayUrl)
  await fill(s, 'form[data-form="create"] input[name="serverPass"]', 'pass')
  await fill(s, 'form[data-form="create"] input[name="name"]', workspace)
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
  await fill(s, '.post-form textarea', text)
  await s.exec(
    `document.querySelector('.post-form textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true`
  )
  await s.waitText(text)
}
/** 新しいタブ (一覧の画面で始まる) を足し、出ているワークスペースの名前を返す */
async function listed(s) {
  await s.exec(
    `document.querySelector('button[aria-label="タブを足す"]').click(); return true`
  )
  await s.waitText('ワークスペースの一覧')
  await sleep(1000)
  return s.exec(
    `return [...document.querySelectorAll('.tab-pane:not(.tab-pane--hidden) a')].map(a=>a.innerText.trim()).filter(t=>/^e2e-/.test(t))`
  )
}

try {
  mkdirSync(dataB, { recursive: true })
  const s = S(await session(app, env))
  await s.waitText('データのフォルダ')
  await createFolder(s, dataA, 'フォルダ A')
  await createWorkspaceAndPost(s, 'e2e-a', 'posted in folder A')
  log('folder A: workspace e2e-a and a post')
  const first = await s.handles()
  // 2 回目の起動で、2 つ目のフォルダの窓を足す (単一インスタンスの callback)
  const second = spawn(app, [dataB], {
    env: { ...process.env, ...env },
    stdio: 'ignore',
  })
  await new Promise((r) => second.once('exit', r))
  let uiB = null
  for (let i = 0; i < 40 && !uiB; i++) {
    await sleep(500)
    for (const h of await s.handles()) {
      if (first.includes(h)) continue
      await s.switchTo(h)
      if ((await s.title()) !== 'nomie host') uiB = h
    }
  }
  if (!uiB) throw new Error('no window for the second folder')
  await s.switchTo(uiB)
  await s.waitText('データのフォルダ')
  log('second launch opened a window:', short(await s.text()))
  await createFolder(s, dataB, 'フォルダ B')
  await createWorkspaceAndPost(s, 'e2e-b', 'posted in folder B')
  log('folder B: workspace e2e-b and a post')
  const titles = []
  for (const h of await s.handles()) {
    await s.switchTo(h)
    titles.push(await s.title())
  }
  log('windows:', titles.join(' / '))
  log('host windows:', titles.filter((t) => t === 'nomie host').length)
  for (const h of await s.handles()) {
    await s.switchTo(h)
    const title = await s.title()
    if (title === 'nomie host') continue
    log(`${title}: workspaces`, JSON.stringify(await listed(s)))
  }
  // フォルダ A の合言葉を変える (確かめは passphrase.mjs: 別の保管庫で開くと、新しい合言葉で開け、前の合言葉は退ける)
  for (const h of await s.handles()) {
    await s.switchTo(h)
    if ((await s.title()) === 'nomie host') continue
    if (!(await s.text()).includes('フォルダ A')) continue
    await s.clickButton('合言葉を変える')
    await waitSel(s, 'form[data-form="change-passphrase"]')
    await s.setField('changed-passphrase', newPass)
    await s.setField('changed-passphrase-again', newPass)
    await s.clickButton('変える')
    await s.waitText('合言葉を変えました', 30000)
    log('changed the passphrase of folder A')
  }
  await s.end()
} finally {
  relay.kill()
}
