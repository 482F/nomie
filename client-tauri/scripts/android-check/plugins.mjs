// 実機 (またはエミュレーター) で、ユーザーのプラグインの写しを取り込んで使う (change tauri-user-plugins の tasks 3.4)。本体は QuickJS で動く。
// 開いているデータのフォルダの置き場所に写し (ビルドした dist) を取り込み、使うに選ぶ → 本体を始め直す → つながないワークスペースを作る →
// 写しの画面で曲を取り込み、評価する → 写しを読んで開き直しても残る → 写しを読まずに開き直す → 戻す。取り込み・始め直しにかかった時間と、CSP の違反を出す。
// データのフォルダに写しとワークスペース (名前 `WORKSPACE`、既定は「プラグインの確かめ」) が残るので、実機に流すのは使う人に了承をもらってから。
// playwright を解決するため client-web/scripts に写して流す (android-check.mjs と同じ)
//
//   SERIAL=<IP:port> E2E_PLUGIN=<写しの dist> E2E_TRACKS=<曲のフォルダ> nix develop .#android -c node client-web/scripts/android-plugins.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { _android } from 'playwright'

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const serial = process.env.SERIAL ?? ''
const plugin = process.env.E2E_PLUGIN ?? ''
const tracks = process.env.E2E_TRACKS ?? ''
if (!serial || !plugin || !tracks)
  throw new Error('SERIAL, E2E_PLUGIN and E2E_TRACKS are required')
const pkg = process.env.PKG ?? 'net.f482.nomie.debug'
const workspace = process.env.WORKSPACE ?? 'プラグインの確かめ'
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args])
    .toString()
    .trim()
let failed = 0
const check = (ok, what) => {
  log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}

function folderFiles(dir, label) {
  return readdirSync(dir).map((name) => ({
    path: `${label}/${name}`,
    data: readFileSync(join(dir, name)).toString('base64'),
  }))
}
/** アプリの中のデータのフォルダにあるワークスペースのフォルダ (UUID の名前) */
function workspaceFolders() {
  const out = adb(
    'shell',
    `run-as ${pkg} sh -c 'ls -d data-folder/* 2>/dev/null; true'`
  )
  return out
    .split(/\s+/)
    .map((p) => p.split('/').pop())
    .filter((n) => /^[0-9a-f-]{36}$/.test(n))
}

const [device] = (await _android.devices({ omitDriverInstall: true })).filter(
  (d) => d.serial() === serial
)
if (!device) throw new Error(`no ${serial}`)

/** 見えているタブの中で (タブが無ければページで) `#/...` に移る。素の link のクリックをタブの router が受ける */
const go = (page, hash) =>
  page.evaluate((h) => {
    const pane =
      document.querySelector('.tab-pane:not(.tab-pane--hidden)') ??
      document.body
    const a = document.createElement('a')
    a.href = h
    a.textContent = 'e2e'
    pane.appendChild(a)
    a.click()
    a.remove()
  }, hash)
const scope = async (page) =>
  (await page.locator('.tab-pane').count()) > 0
    ? '.tab-pane:not(.tab-pane--hidden) '
    : ''
async function pickFolder(page, selector, files) {
  await page.evaluate(
    ([sel, list]) => {
      const input = document.querySelector(sel)
      if (!input) throw new Error('no folder input ' + sel)
      const picked = list.map(({ path, data }) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        const file = new File([bytes], path.split('/').pop())
        Object.defineProperty(file, 'webkitRelativePath', { value: path })
        return file
      })
      Object.defineProperty(input, 'files', {
        configurable: true,
        get: () => picked,
      })
      input.dispatchEvent(new Event('change'))
      delete input.files
    },
    [selector, files]
  )
}
const watchCsp = (page) =>
  page.evaluate(() => {
    window.__csp = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)
    )
  })
const text = (page) => page.evaluate(() => document.body.innerText)
/** 見えているタブ (タブが無ければページ全体)。隠れたタブも描いたままなので、探すのはここに限る */
const root = async (page) =>
  (await page.locator('.tab-pane').count()) > 0
    ? page.locator('.tab-pane:not(.tab-pane--hidden)').first()
    : page.locator('body')
const waitText = async (page, t, timeout = 90000) =>
  await (await root(page)).getByText(t).first().waitFor({ timeout })
/** ページの中から押す (この webview では、playwright のクリックが「見えていない・動いている」と待ち続けることがある) */
const press = (locator) => locator.evaluate((element) => element.click())
const button = async (page, name) =>
  (await root(page)).getByRole('button', { name, exact: true }).first()
/** 開き直した後の画面 (本体を始め直すと画面も読み直す) */
const currentPage = async () =>
  await (await device.webView({ pkg }, { timeout: 60000 })).page()

let page
try {
  adb('logcat', '-c')
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/net.f482.nomie.MainActivity`)
  page = await currentPage()
  // 開いたデータのフォルダの外枠 (合言葉を聞かれたら止める)
  await page
    .locator(
      '.tab-pane:not(.tab-pane--hidden), form[data-form="local"], .workspace-header'
    )
    .first()
    .waitFor({ timeout: 90000 })
  log('home:', (await text(page)).slice(0, 200).replace(/\n/g, ' | '))

  // 使うのは、ここで作るつながないワークスペースだけ (ほかのワークスペースには足さない。足したものは外せない)
  // 流し直すときは、前に作ったワークスペースのフォルダの ID を WORKSPACE_FOLDER に渡す (もう 1 つ作らない)
  let s = await scope(page)
  let folder = process.env.WORKSPACE_FOLDER ?? ''
  if (folder === '') {
    const before = new Set(workspaceFolders())
    await go(page, '#/')
    s = await scope(page)
    const local = page.locator(s + 'form[data-form="local"]')
    await local.waitFor({ timeout: 60000 })
    await local.locator('input[name="name"]').fill(workspace)
    await press(local.locator('button[type="submit"]'))
    await waitText(page, 'ログインして投稿')
    const added = workspaceFolders().filter((f) => !before.has(f))
    check(added.length === 1, `つながないワークスペースを作った (${added})`)
    folder = added[0]
  }
  const segment = `~${folder}`

  await go(page, '#/plugins')
  await waitText(page, '写し')
  await watchCsp(page)
  s = await scope(page)
  let started = Date.now()
  await pickFolder(
    page,
    s + '.ui-folder-picker input[type="file"]',
    folderFiles(plugin, 'dist')
  )
  // 前に取り込んだ同じ写しなら「変わっていません」
  await (
    await root(page)
  )
    .getByText(/f482\.music (を取り込みました|は変わっていません)/)
    .first()
    .waitFor({ timeout: 90000 })
  log(`写しの取り込み ${Date.now() - started} ms`)
  const row = async () =>
    (await root(page))
      .locator('.copy-workspaces li', { hasText: workspace })
      .first()
  await press((await row()).getByRole('button', { name: '使う', exact: true }))
  await (await row()).getByText('次の起動で足す').waitFor({ timeout: 30000 })
  started = Date.now()
  await press(await button(page, '再読み込み'))
  await sleep(1000)
  page = await currentPage()
  await (await row()).locator('text=使用中').waitFor({ timeout: 90000 })
  log(`本体の始め直し (QuickJS) と画面の読み直し ${Date.now() - started} ms`)
  check(
    !(await text(page)).includes('読めませんでした'),
    '本体と画面が写しを読んだ'
  )

  await go(
    page,
    `#/w/${segment}/${encodeURIComponent(workspace)}/f482.music/player`
  )
  await waitText(page, 'すべての曲')
  await watchCsp(page)
  s = await scope(page)
  started = Date.now()
  await pickFolder(
    page,
    s + '.music .ui-folder-picker input[type="file"]',
    folderFiles(tracks, 'album')
  )
  await page
    .locator(s + '.music-tracks__row')
    .nth(2)
    .waitFor({ timeout: 90000 })
  log(`曲 3 つの取り込み ${Date.now() - started} ms`)
  await page.evaluate((sc) => {
    const row = [...document.querySelectorAll(sc + '.music-tracks__row')][1]
    const radio = row.querySelector(
      '[role="radio"][aria-label="4"], input[type="radio"][value="4"]'
    )
    if (!radio) throw new Error('no rating radio')
    radio.click()
  }, s)
  await sleep(1000)
  const csp = await page.evaluate(() => window.__csp ?? [])
  check(csp.length === 0, `写しの画面で CSP の違反が無い (${csp.join(', ')})`)

  await go(page, '#/plugins')
  started = Date.now()
  await press(await button(page, '写しを読んで開き直す'))
  await sleep(1000)
  page = await currentPage()
  await waitText(page, '使用中')
  log(`写しを読んで開き直す ${Date.now() - started} ms`)
  await go(
    page,
    `#/w/${segment}/${encodeURIComponent(workspace)}/f482.music/player`
  )
  s = await scope(page)
  await page
    .locator(s + '.music-tracks__row')
    .nth(2)
    .waitFor({ timeout: 90000 })
  const rated = await page.evaluate((sc) => {
    const row = [...document.querySelectorAll(sc + '.music-tracks__row')][1]
    const r = row.querySelector(
      '[role="radio"][aria-checked="true"], input[type="radio"]:checked'
    )
    return r ? r.getAttribute('aria-label') || r.value : null
  }, s)
  check(rated === '4', `開き直した後も評価が残った (${rated})`)

  await go(page, '#/plugins')
  await press(await button(page, '写しを読まずに開き直す'))
  await sleep(1000)
  page = await currentPage()
  await waitText(page, 'この起動では写しを読んでいません')
  check(true, '写しを読まずに開き直した')
  await press(await button(page, '写しを読んで開き直す'))
  await sleep(1000)
  page = await currentPage()
  await waitText(page, '使用中')
  check(
    !(await text(page)).includes('この起動では写しを読んでいません'),
    '写しを読んで開き直した'
  )
} catch (e) {
  failed++
  log('FAILED', String(e).slice(0, 400))
  try {
    log('page:', (await text(page)).slice(0, 800).replace(/\n/g, ' | '))
  } catch {}
} finally {
  const engine = adb('logcat', '-d', '-s', 'nomie_engine:*', 'nomie_lib:*')
  log(
    'engine log:',
    engine
      .split('\n')
      .filter((l) => /nomie_(engine|lib)/.test(l))
      .slice(-10)
      .map((l) => l.replace(/^.*?nomie_(engine|lib)\s*:\s*/, ''))
      .join(' | ') || '(none)'
  )
  await device.close().catch(() => {})
}
log(failed === 0 ? 'OK' : `${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
