// 既定のデータのフォルダを決めると、次の起動でそのフォルダを開き、外すと選ぶ画面に戻る (change tauri-data-folder の tasks 3.1)
import { S, session, sleep } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const data = `${process.env.E2E_DATA}-default`
const env = { XDG_DATA_HOME: process.env.E2E_XDG }
const pass = 'e2e-passphrase-123'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

let s = S(await session(app, env))
await s.waitText('データのフォルダ')
await s.setField('data-folder-path', data)
await s.clickButton('打ち込んだ場所に作る')
await s.waitText('新しいデータのフォルダ')
await s.setField('name', '既定のフォルダ')
await s.setField('new-passphrase', pass)
await s.setField('new-passphrase-again', pass)
await s.clickButton('作る')
await s.waitText('ワークスペースの一覧', 60000)
await s.clickButton('この PC の既定にする')
await s.waitText('既定のデータのフォルダにしました')
log('made the folder the default')
await s.end()
await sleep(2000)

s = S(await session(app, env))
await s.waitText('ワークスペースの一覧', 60000)
log(
  'the next launch opened the default folder:',
  (await s.text()).includes('既定のフォルダ')
)
await s.clickButton('既定を外す')
await s.waitText('既定のデータのフォルダを外しました')
await s.end()
await sleep(2000)

s = S(await session(app, env))
await s.waitText('開くフォルダか、新しく作る場所を選んでください', 30000)
log(
  'after clearing, the launch shows the choose screen; clear button shown:',
  (await s.text()).includes('既定を外す')
)
await s.end()
