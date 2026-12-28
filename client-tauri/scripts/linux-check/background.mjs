// 画面を閉じたまま、裏での同期の 1 回で相手の投稿が届くことを確かめる (change android-sync-engine の tasks 1.3)。
// フォルダ A で作ったワークスペースに、フォルダ B の画面が書き、その間に `nomie --background-run-once` が A を開いて受け取る。
// 中継サーバを止めてから A を開き、B の投稿が A の DB にあることを見る。NOMIE_ENGINE_HOST=1 で流す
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
async function openFolder(s, path) {
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', path)
  await s.clickButton('打ち込んだ場所を開く')
  await waitSel(s, '.home, [data-shell="connected"]', 60000)
  await sleep(1500)
}
async function joinWorkspace(s, workspace, handle, text) {
  await fill(s, 'form[data-form="open"] input[name="serverUrl"]', relayUrl)
  await fill(s, 'form[data-form="open"] input[name="serverPass"]', 'pass')
  await fill(s, 'form[data-form="open"] input[name="name"]', workspace)
  await fill(
    s,
    'form[data-form="open"] input[name="workspacePass"]',
    'workspace-pass'
  )
  await click(s, 'form[data-form="open"] button[type="submit"]')
  await waitSel(
    s,
    '.workspace-header .connection[data-connection="connected"]',
    60000
  )
  await click(s, '.workspace-header .login')
  await fill(s, '.login-dialog input[name="userHandle"]', handle)
  await fill(s, '.login-dialog input[name="displayName"]', handle)
  await click(s, '.login-dialog button[type="submit"]')
  await waitSel(s, '.post-form textarea')
  await fill(s, '.post-form textarea', text)
  await s.exec(
    `document.querySelector('.post-form textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true`
  )
  await s.waitText(text)
}
function backgroundRun(folder, secs) {
  return new Promise((resolve) => {
    const child = spawn(app, [`--background-run-once=${secs}`, folder], {
      env: { ...process.env, NOMIE_ENGINE_HOST: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.on('exit', (code) => resolve({ code, out: out.trim() }))
  })
}

let ok = false
try {
  mkdirSync(dataB, { recursive: true })
  let s = S(await session(app, env))
  await s.waitText('データのフォルダ')
  await createFolder(s, dataA, 'フォルダ A')
  await createWorkspaceAndPost(s, 'e2e-bg', 'posted in folder A')
  log('folder A: workspace e2e-bg and a post; closing the app')
  await s.end()
  await sleep(2000)

  s = S(await session(app, env))
  await s.waitText('データのフォルダ')
  await createFolder(s, dataB, 'フォルダ B')
  await joinWorkspace(
    s,
    'e2e-bg',
    'e2e-b',
    'posted in folder B while A is closed'
  )
  log('folder B joined and posted; folder A has no window')
  const run = await backgroundRun(dataA, 90)
  log('background run of A:', run.out, 'exit', run.code)
  await s.end()
  await sleep(1000)
  relay.kill()
  await sleep(1000)
  log('relay stopped')

  s = S(await session(app, env))
  await openFolder(s, dataA)
  await s.exec(
    `const a=[...document.querySelectorAll('a')].find(a=>a.innerText.includes('e2e-bg')); if(!a) throw new Error('no link: '+document.body.innerText.slice(0,300)); a.click(); return true`
  )
  const text = await s
    .waitText('posted in folder B while A is closed', 20000)
    .catch((e) => String(e))
  ok =
    run.out.startsWith('synced') &&
    text.includes('posted in folder B while A is closed')
  log(
    'A has the post from B without the relay:',
    text.includes('posted in folder B while A is closed')
  )
  await s.end()
} catch (e) {
  log('FAILED', e)
} finally {
  relay.kill()
}
log(ok ? 'OK' : 'NG')
process.exit(ok ? 0 : 1)
