// 前の台本のデータのフォルダを開き直し (保管庫が新しいので合言葉で開き、すべて振り直す)、
// 画面のウィンドウから本体のコマンドを呼べないこと、画面のページを読み直しても使えること、
// 最後のウィンドウを閉じて (トレイに残る)、トレイの「終了」で DB を閉じて -wal が残らないことを確かめる
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { session, S, sleep, trayMenu, wd } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const data = process.env.E2E_DATA
const pass = 'e2e-passphrase-123'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const short = (t) => t.slice(0, 300).replace(/\n/g, ' | ')

const sid = await session(app, {})
const s = S(sid)
await s.waitText('データのフォルダ')
await s.setField('data-folder-path', data)
await s.clickButton('打ち込んだ場所を開く')
await s.waitText('合言葉を入れてください', 30000)
log('a new keyring asks the passphrase')
await s.setField('passphrase', pass)
await s.clickButton('開く')
await sleep(4000)
await s.exec(
  `const a=[...document.querySelectorAll('a')].find(a=>a.innerText.includes('e2e')); if(!a) throw new Error('no link: '+document.body.innerText.slice(0,300)); a.click(); return true`
)
await s.waitText('posted from the first window', 30000)
log('opened with the passphrase; the post remains')

for (const [cmd, args] of [
  [
    'db_all',
    {
      generation: 1,
      conn: 1,
      sql: 'SELECT 1',
      values: [],
      requireTransaction: false,
    },
  ],
  ['relay_send_host', { generation: 1, to: 'ui-1', text: 'jx' }],
  ['host_hello', {}],
  ['folder_list', { generation: 1 }],
]) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(v=>done('allowed: '+JSON.stringify(v)), e=>done('refused: '+(e&&e.message||JSON.stringify(e))))`,
    [cmd, args]
  )
  log('ui window calls', cmd, '->', String(r).slice(0, 160))
}

await s.exec('location.reload(); return true')
await sleep(4000)
log('after reload:', short(await s.text()))
await s.exec(
  `const a=[...document.querySelectorAll('a')].find(a=>a.innerText.includes('e2e')); if(a) a.click(); return true`
)
await s.waitText('posted from the first window', 30000)
log('the reloaded window works')

// 最後の画面のウィンドウを閉じる
import { execFileSync } from 'node:child_process'
log(
  'windows:',
  execFileSync('wmctrl', ['-l']).toString().trim().replace(/\n/g, ' / ')
)
execFileSync('wmctrl', ['-c', 'E2E のフォルダ - nomie'])
await sleep(2000)
// 最後のウィンドウは隠れるだけなので (change tauri-tray)、トレイの「終了」で終える
trayMenu('終了')
await sleep(5000)
const left = []
const walk = (d) => {
  for (const n of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, n.name)
    if (n.isDirectory()) walk(p)
    else left.push(p.replace(data, '<data>'))
  }
}
walk(data)
log('files after closing:', left.join(', '))
log('wal left:', left.filter((f) => f.endsWith('-wal')).length)
await wd('DELETE', `/session/${sid}`).catch(() => {})
