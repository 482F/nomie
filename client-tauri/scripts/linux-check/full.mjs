// データのフォルダを作り、ワークスペースを作って投稿し、2 つ目のウィンドウで同じ投稿が見え、
// 終えてから合言葉で開き直しても残ることを確かめる (change tauri-data-folder の tasks 4.1 の一部)
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { session, S, sleep } from './wd.mjs'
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

try {
  let s = S(await session(app, env))
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', data)
  await s.clickButton('打ち込んだ場所に作る')
  await s.waitText('新しいデータのフォルダ')
  await s.setField('name', 'E2E のフォルダ')
  await s.setField('new-passphrase', pass)
  await s.setField('new-passphrase-again', pass)
  await s.clickButton('作る')
  await waitSel(s, 'form[data-form="create"]', 60000)
  log('opened the data folder:', short(await s.text()))

  await fill(s, 'form[data-form="create"] input[name="serverUrl"]', relayUrl)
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
  log('workspace connected')
  await click(s, '.workspace-header .login')
  await fill(s, '.login-dialog input[name="userHandle"]', 'e2e')
  await fill(s, '.login-dialog input[name="displayName"]', 'E2E')
  await click(s, '.login-dialog button[type="submit"]')
  await waitSel(s, '.post-form textarea')
  await fill(s, '.post-form textarea', 'posted from the first window')
  await s.exec(
    `document.querySelector('.post-form textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true`
  )
  await s.waitText('posted from the first window')
  log('posted')

  await s.clickButton('新しいウィンドウ')
  await sleep(3000)
  let found = false
  for (const h of await s.handles()) {
    await s.switchTo(h)
    const t = await s.text()
    log('window', h.slice(0, 13), await s.title(), short(t))
  }
  // 新しいウィンドウ (一覧を出す) でワークスペースを開いて投稿が見える
  for (const h of await s.handles()) {
    await s.switchTo(h)
    if ((await s.title()) === 'nomie host') continue
    const t = await s.text()
    if (
      t.includes('ワークスペースの一覧') &&
      !t.includes('posted from the first window')
    ) {
      await s.exec(
        `const a=[...document.querySelectorAll('a')].find(a=>a.innerText.includes('e2e')); if(!a) throw new Error('no link'); a.click(); return true`
      )
      await s.waitText('posted from the first window', 30000)
      found = true
      log('the second window shows the post')
    }
  }
  log('second window check:', found)
  await s.end()
  await sleep(2000)

  // 開き直す (Secret Service が無いので合言葉を聞かれる)
  s = S(await session(app, env))
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', data)
  await s.clickButton('打ち込んだ場所を開く')
  await sleep(3000)
  const t2 = await s.text()
  log(
    'reopen with the device key:',
    t2.includes('合言葉を入れてください')
      ? 'asked the passphrase'
      : 'opened without the passphrase'
  )
  if (t2.includes('合言葉を入れてください')) {
    await s.setField('passphrase', 'wrong-passphrase-1')
    await s.clickButton('開く')
    await s.waitText('合言葉が違います')
    log('a wrong passphrase is refused')
    await s.setField('passphrase', pass)
    await s.clickButton('開く')
  }
  await waitSel(s, '.home, [data-shell="connected"]', 60000)
  await sleep(2000)
  // 前に開いていたタブが戻る (change tab-shell)。戻らなければ一覧から開く
  await s.exec(
    `if (document.body.innerText.includes('posted from the first window')) return true; const a=[...document.querySelectorAll('a')].find(a=>a.innerText.includes('e2e')); if(!a) throw new Error('no link: '+document.body.innerText.slice(0,300)); a.click(); return true`
  )
  await s.waitText('posted from the first window', 30000)
  log('reopened: the post remains')
  await s.end()
} finally {
  relay.kill()
}

// ファイルを見る
const files = []
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else files.push(p)
  }
}
walk(data)
for (const f of files) {
  const head = readFileSync(f).subarray(0, 16).toString('latin1')
  log(
    'file',
    f.replace(data, '<data>'),
    statSync(f).size,
    f.endsWith('.db')
      ? head.startsWith('SQLite format 3')
        ? 'PLAIN'
        : 'encrypted'
      : ''
  )
}
const app_files = []
const walk2 = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk2(p)
    else app_files.push(p)
  }
}
walk2(xdg)
// tauri-driver は env を渡さないので、既定のアプリのデータも見る
const home = join(process.env.HOME, '.local/share/net.f482.nomie')
try {
  walk2(home)
} catch {}
let leaks = 0
for (const f of app_files) {
  const c = readFileSync(f)
  if (c.includes(Buffer.from('data-marker-XYZ'))) {
    leaks++
    log('LOCATION LEAK in', f)
  }
}
log('app data files:', app_files.map((f) => f.replace(xdg, '<xdg>')).join(', '))
log('location leaks:', leaks)
