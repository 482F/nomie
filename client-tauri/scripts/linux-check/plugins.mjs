// ユーザーのプラグインの写しを、データのフォルダの置き場所に取り込んで使う (change tauri-user-plugins)。
// データのフォルダを作る → プラグインの画面で写し (ビルドした dist) を取り込む → つながないワークスペースを作って使うに選ぶ →
// 本体を始め直す → 写しの画面で曲を取り込み、評価する → 始め直しても残る → 写しを読まずに開き直す → 置き場所が暗号化されている。
// 本体を QuickJS で動かす確かめ (Android と同じ形) は、tauri-driver を NOMIE_ENGINE_HOST=1 で立てて流す (run.sh の環境がアプリに渡る)。
//
//   E2E_PLUGIN=<写しの dist> E2E_TRACKS=<曲のフォルダ> E2E_DATA=<新しい場所> ./run.sh plugins.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { session, S, sleep, trayMenu } from './wd.mjs'

const app = new URL('../../src-tauri/target/debug/nomie', import.meta.url)
  .pathname
const data = process.env.E2E_DATA
const plugin = process.env.E2E_PLUGIN
const tracks = process.env.E2E_TRACKS
const pass = 'e2e-passphrase-123'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const short = (t) => t.slice(0, 400).replace(/\n/g, ' | ')

/** フォルダのファイル (`webkitRelativePath` は `<フォルダの名前>/<ファイル名>`) */
function folderFiles(dir, label) {
  return readdirSync(dir).map((name) => ({
    path: `${label}/${name}`,
    data: readFileSync(join(dir, name)).toString('base64'),
  }))
}

/**
 * `selector` の n 番目のフォルダを選ぶ入力に、フォルダのファイルを選んだことにする
 * (WebKitWebDriver はフォルダを選べないので、入力の `files` を差し替えて change を送る)
 */
async function pickFolder(s, selector, index, files) {
  await s.exec(
    `const inputs = document.querySelectorAll(arguments[0]);
     const input = inputs[arguments[1]];
     if (!input) throw new Error('no folder input ' + arguments[0] + ' ' + arguments[1]);
     const list = arguments[2].map(({ path, data }) => {
       const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
       const file = new File([bytes], path.split('/').pop());
       Object.defineProperty(file, 'webkitRelativePath', { value: path });
       return file;
     });
     Object.defineProperty(input, 'files', { configurable: true, get: () => list });
     input.dispatchEvent(new Event('change'));
     delete input.files;
     return true`,
    [selector, index, files]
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

async function waitCount(s, selector, count, ms = 30000) {
  const end = Date.now() + ms
  let last = -1
  while (Date.now() < end) {
    last = await s.exec(
      'return document.querySelectorAll(arguments[0]).length',
      [selector]
    )
    if (last === count) return
    await sleep(300)
  }
  throw new Error(`${selector}: ${last} elements, not ${count}`)
}

/** CSP の違反を、ページを読み直すまで window に集める */
async function watchCsp(s) {
  await s.exec(
    `window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); return true`
  )
}
async function checkCsp(s, what) {
  const violations = await s.exec('return window.__csp || []')
  if (violations.length > 0) {
    throw new Error(`CSP violations ${what}: ${violations.join(', ')}`)
  }
}

/** 見えているタブの中で `#/...` に移る (タブの画面は location を使わない。素の link のクリックをタブの router が受ける) */
async function go(s, hash) {
  await s.exec(
    `const pane = document.querySelector('.tab-pane:not(.tab-pane--hidden)');
     if (!pane) throw new Error('no visible tab');
     const a = document.createElement('a'); a.href = arguments[0]; a.textContent = 'e2e';
     pane.appendChild(a); a.click(); a.remove(); return true`,
    [hash]
  )
}

const alive = () => {
  try {
    execFileSync('pgrep', ['-f', 'src-tauri/target/debug/nomie'])
    return true
  } catch {
    return false
  }
}

function check(ok, what) {
  if (!ok) throw new Error(`failed: ${what}`)
  log(`ok: ${what}`)
}

// 画面は TAURI_ENV_PLATFORM を付けてビルドしておく (付けないと web 版の CSP の meta が入り、IPC が止まる)
const s = S(await session(app, {}))
try {
  await s.waitText('データのフォルダ')
  await s.setField('data-folder-path', data)
  await s.clickButton('打ち込んだ場所に作る')
  await s.waitText('新しいデータのフォルダ')
  await s.setField('name', 'E2E プラグイン')
  await s.setField('new-passphrase', pass)
  await s.setField('new-passphrase-again', pass)
  await s.clickButton('作る')
  await waitSel(s, 'form[data-form="local"]', 60000)
  check(true, 'データのフォルダを作って開いた')
  log('home first:', short(await s.text()))

  // つながないワークスペース
  await s.setField('name', 'try')
  await s.exec(
    `document.querySelector('form[data-form="local"] input[name="name"]').value = 'try';
     document.querySelector('form[data-form="local"] input[name="name"]').dispatchEvent(new Event('input', { bubbles: true }));
     document.querySelector('form[data-form="local"] button[type="submit"]').click(); return true`
  )
  // タブの画面は location を使わないので、つながない項目の区間 (`~<フォルダの ID>`) はデータのフォルダの中のフォルダから読む
  const end = Date.now() + 30000
  let folders = []
  while (Date.now() < end && folders.length === 0) {
    folders = readdirSync(data, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[0-9a-f-]{36}$/.test(e.name))
      .map((e) => e.name)
    await sleep(300)
  }
  await s.waitText('ログインして投稿')
  check(folders.length === 1, `つながないワークスペースを作った (${folders})`)
  const segment = `~${folders[0]}`

  // 写しを取り込む
  await go(s, '#/plugins')
  await s.waitText('写しはまだありません')
  await watchCsp(s)
  await pickFolder(
    s,
    '.ui-folder-picker input[type="file"]',
    0,
    folderFiles(plugin, 'dist')
  )
  await s.waitText('f482.music を取り込みました', 60000)
  check(true, 'データのフォルダの置き場所に写しを取り込んだ')
  await s.clickButton('使う')
  await s.waitText('次の起動で足す')
  await checkCsp(s, 'in importing')
  await s.clickButton('再読み込み')
  await s.waitText('使用中', 60000)
  await go(s, '#/')
  await sleep(1500)
  log('home after restart:', short(await s.text()))
  await go(s, '#/plugins')
  await s.waitText('使用中', 60000)
  let text = await s.text()
  check(
    !text.includes('読めませんでした'),
    `本体と画面が写しを読んだ (${short(text)})`
  )

  // 写しの画面
  await go(s, `#/w/${segment}/try/f482.music/player`)
  await s.waitText('すべての曲', 60000)
  await watchCsp(s)
  await pickFolder(
    s,
    '.music .ui-folder-picker input[type="file"]',
    0,
    folderFiles(tracks, 'album')
  )
  await waitCount(s, '.music-tracks__row', 3, 60000)
  const titles = await s.exec(
    `return [...document.querySelectorAll('.music-tracks__title')].map((e) => e.innerText)`
  )
  log('titles', JSON.stringify(titles))
  check(
    titles.length === 3,
    '写しの画面で 3 曲を取り込んだ (file プラグインと music の DB)'
  )
  await s.exec(
    `const radio = [...document.querySelectorAll('.music-tracks__row')][1].querySelector('[role="radio"][aria-label="4"], input[type="radio"][value="4"]');
     if (!radio) throw new Error('no rating radio'); radio.click(); return true`
  )
  await sleep(1000)
  await checkCsp(s, 'on the plugin screen')

  // 再生する (中身を Blob URL にして <audio> に渡す。CSP の media-src が blob: を許していないと読めない)
  await s.exec(
    `const row = document.querySelector('.tab-pane:not(.tab-pane--hidden) .music-tracks__row');
     row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true`
  )
  await sleep(3000)
  const playback = await s.exec(
    `return { csp: window.__csp || [], text: document.querySelector('.tab-pane:not(.tab-pane--hidden)').innerText.includes('曲を読めませんでした') }`
  )
  log('playback', JSON.stringify(playback))
  check(
    playback.csp.length === 0 && !playback.text,
    `曲を再生しても CSP の違反も「曲を読めませんでした」も出ない (${playback.csp.join(', ')})`
  )

  // 始め直しても残る (本体が写しの DB を開き直す)
  await go(s, '#/plugins')
  await s.waitText('写しを読んで開き直す')
  await s.clickButton('写しを読んで開き直す')
  await sleep(3000)
  await s.waitText('使用中', 60000)
  await go(s, `#/w/${segment}/try/f482.music/player`)
  await waitCount(s, '.music-tracks__row', 3, 60000)
  const rated = await s.exec(
    `const row = [...document.querySelectorAll('.music-tracks__row')][1];
     const r = row.querySelector('[role="radio"][aria-checked="true"], input[type="radio"]:checked');
     return r ? (r.getAttribute('aria-label') || r.value) : null`
  )
  check(rated === '4', `始め直した後も評価が残った (${rated})`)

  // 写しを読まずに開き直す
  await go(s, '#/plugins')
  await s.waitText('写しを読まずに開き直す')
  await s.clickButton('写しを読まずに開き直す')
  await sleep(3000)
  await s.waitText('この起動では写しを読んでいません', 60000)
  check(true, '写しを読まずに開き直した')
  text = await s.text()
  // 使うワークスペースは、写しが無いので開けない (ほかは開ける)
  await go(s, '#/')
  await sleep(2000)
  log('home in safe mode:', short(await s.text()))
  await go(s, '#/plugins')
  await s.clickButton('写しを読んで開き直す')
  await sleep(3000)
  await s.waitText('使用中', 60000)
  check(
    !(await s.text()).includes('この起動では写しを読んでいません'),
    '写しを読んで開き直した'
  )

  // 置き場所は暗号化した DB で、写しの中身が平文で残らない
  const files = readdirSync(data)
  check(
    files.includes('plugins.db'),
    `データのフォルダに plugins.db がある (${files.join(', ')})`
  )
  const raw = readFileSync(join(data, 'plugins.db'))
  check(
    !raw.includes(Buffer.from('f482.music')),
    'plugins.db に写しの名前が平文で無い'
  )

  // トレイの「終了」で終えると、置き場所の DB も閉じて -wal が残らない (最後のウィンドウを閉じても、トレイに残る)
  trayMenu('終了')
  for (let i = 0; i < 30 && alive(); i++) await sleep(500)
  check(!alive(), 'トレイの「終了」でアプリが終わった')
  let left = []
  for (let i = 0; i < 30; i++) {
    await sleep(500)
    left = readdirSync(data).filter((f) => f.endsWith('-wal'))
    if (left.length === 0) break
  }
  check(left.length === 0, `閉じた後に -wal が残らない (${left.join(', ')})`)
  log('done')
} catch (e) {
  console.error('FAILED', e)
  try {
    console.error('page:', short(await s.text()))
  } catch {}
  process.exitCode = 1
} finally {
  await s.end().catch(() => {})
}
