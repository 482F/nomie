// two.mjs の後に、新しい保管庫 (run.sh は毎回作る) で流す: フォルダ A は端末の鍵が合わないので合言葉を聞き、
// 前の合言葉を退け、変えた合言葉で開ける (change tauri-data-folder の tasks 3.1 の合言葉を変える画面)
import { S, session, sleep } from './wd.mjs'
const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const dataA = `${process.env.E2E_DATA}-a`
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

const s = S(await session(app, { XDG_DATA_HOME: process.env.E2E_XDG }))
try {
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', dataA)
  await s.clickButton('打ち込んだ場所を開く')
  await s.waitText('合言葉を入れてください', 30000)
  log('a new keyring asks the passphrase')
  await s.setField('passphrase', 'e2e-passphrase-123')
  await s.clickButton('開く')
  await s.waitText('合言葉が違います', 30000)
  log('the old passphrase is refused')
  await s.setField('passphrase', 'e2e-new-passphrase-456')
  await s.clickButton('開く')
  await s.waitText('e2e-a', 60000)
  await sleep(500)
  log(
    'opened with the new passphrase:',
    (await s.text()).includes('フォルダ A')
  )
} finally {
  await s.end()
}
