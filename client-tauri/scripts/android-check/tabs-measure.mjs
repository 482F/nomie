// 試作 tab-ui の Android での確かめ。adb forward した webview の DevTools に CDP でつなぎ、画面を操作して時間を測る
// 使い方: node measure.mjs <devtools port> <relay url> <phase>
//   phase: setup (データのフォルダとワークスペースを作る) / measure (1 枚と 10 枚の投稿の遅れ、読み直し) / nav (タブで一覧から画面へ移る)
const [port, relayUrl, phase] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function connect() {
  const list = await (await fetch(`http://localhost:${port}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id) }
  return async (expr) => {
    const my = ++id
    const res = await new Promise((resolve) => {
      pending.set(my, resolve)
      ws.send(JSON.stringify({ id: my, method: 'Runtime.evaluate', params: {
        expression: `(async () => JSON.stringify(await (async () => { ${expr} })()))()`, awaitPromise: true, returnByValue: true } }))
    })
    if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails).slice(0, 600))
    const v = res.result?.result?.value
    return v === undefined ? undefined : JSON.parse(v)
  }
}
let ev = await connect()
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const vis = '.tab-pane:not(.tab-pane--hidden) '
const helpers = `
  const q = (s) => document.querySelector(s);
  const fill = (s, v) => { const i = q(s); if (!i) throw new Error('no ' + s); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
  const clickBtn = (label) => { const b = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === label); if (!b) throw new Error('no button ' + label); b.click(); };
  const waitFor = async (fn, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout: ' + fn); };
`
async function run(body) { return await ev(helpers + body) }

if (phase === 'setup') {
  await run(`await waitFor(() => document.body.innerText.includes('新しいデータのフォルダ') || q('[role="tab"]'));`)
  if (await run(`return !q('[role="tab"]')`)) {
    await run(`fill('input[name="name"]', '計測'); fill('input[name="new-passphrase"]', 'measure-passphrase-1'); fill('input[name="new-passphrase-again"]', 'measure-passphrase-1'); clickBtn('作る'); await waitFor(() => q('${vis}form[data-form="create"]'), 120000);`)
    log('data folder created')
  }
  await run(`
    fill('${vis}form[data-form="create"] input[name="serverUrl"]', '${relayUrl}');
    fill('${vis}form[data-form="create"] input[name="serverPass"]', 'pass');
    fill('${vis}form[data-form="create"] input[name="name"]', 'tabs-measure');
    fill('${vis}form[data-form="create"] input[name="workspacePass"]', 'workspace-pass');
    q('${vis}form[data-form="create"] button[type="submit"]').click();
    await waitFor(() => q('${vis}.workspace-header .connection[data-connection="connected"]'), 120000);
    q('${vis}.workspace-header .login').click();
    await waitFor(() => q('${vis}.login-dialog'));
    fill('${vis}.login-dialog input[name="userHandle"]', 'm'); fill('${vis}.login-dialog input[name="displayName"]', 'M');
    q('${vis}.login-dialog button[type="submit"]').click();
    await waitFor(() => q('${vis}.post-form textarea'));`)
  log('workspace created and logged in')
}

async function post(text) {
  return await run(`
    const t0 = performance.now();
    fill('${vis}.post-form textarea', ${JSON.stringify(text)});
    q('${vis}.post-form textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await waitFor(() => [...document.querySelectorAll('${vis}[data-record-key]')].some((e) => e.innerText.includes(${JSON.stringify(text)})));
    return performance.now() - t0;`)
}
async function series(label, n) {
  const times = []
  for (let i = 0; i < n; i++) times.push(await post(`${label} ${i} ${Date.now()}`))
  times.sort((a, b) => a - b)
  const med = times[Math.floor(n / 2)], p90 = times[Math.floor(n * 0.9)]
  log(`${label}: post→shown median ${med.toFixed(0)} ms, p90 ${p90.toFixed(0)} ms, max ${times[n - 1].toFixed(0)} ms`)
}
async function burst(label, n) {
  const ms = await run(`
    const t0 = performance.now(); const tag = 'burst-${label}-' + Date.now();
    for (let i = 0; i < ${n}; i++) {
      fill('${vis}.post-form textarea', tag + ' ' + i);
      q('${vis}.post-form textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      await waitFor(() => q('${vis}.post-form textarea').value === '', 30000);
    }
    await waitFor(() => [...document.querySelectorAll('${vis}[data-record-key]')].some((e) => e.innerText.includes(tag + ' ${n - 1}')), 120000);
    return performance.now() - t0;`)
  log(`${label}: ${n} posts in a row until the last is shown ${ms.toFixed(0)} ms`)
}
async function openTabs(count) {
  for (let i = 0; i < count; i++) {
    await run(`
      q('button[aria-label="タブを足す"]').click();
      await waitFor(() => q('${vis}li.entry a'));
      q('${vis}li.entry a').click();
      await waitFor(() => q('${vis}.timeline-list [data-record-key]'), 60000);`)
  }
  log('tabs:', await run(`return document.querySelectorAll('[role="tab"]').length`))
}

if (phase === 'measure') {
  await run(`await waitFor(() => q('${vis}.post-form textarea'), 60000);`)
  const heap = async () => (await run(`return performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null`))
  log('tabs:', await run(`return document.querySelectorAll('[role="tab"]').length`), 'heap MiB', await heap())
  await series('1tab', 15)
  await burst('1tab', 20)
  await openTabs(9)
  log('heap MiB with 10 tabs', await heap())
  // 最初のタブに戻って測る (ほかの 9 枚は隠れて同じワークスペースを見ている)
  await run(`document.querySelector('[role="tab"]').click(); await new Promise((r) => setTimeout(r, 500));`)
  await series('10tabs', 15)
  await burst('10tabs', 20)
  // 読み直して、10 枚のタブが戻り、すべての一覧が描かれるまで
  const t0 = Date.now()
  await run(`location.reload(); return 1`).catch(() => {})
  await sleep(500)
  ev = await connect()
  await run(`await waitFor(() => document.querySelectorAll('[role="tab"]').length === 10 && document.querySelectorAll('.timeline-list [data-record-key]').length > 0 && [...document.querySelectorAll('.tab-pane')].every((p) => p.querySelector('.timeline-list [data-record-key]')), 120000);`)
  log(`reload: 10 tabs back and every timeline drawn in ${Date.now() - t0} ms`)
}

if (phase === 'nav') {
  // 選んでいるタブを一覧に移し、一覧から画面へ (戻れる履歴を 1 つ作る)
  await run(`
    q('${vis}.shell-nav a').click();
    await waitFor(() => q('${vis}li.entry a'));
    q('${vis}li.entry a').click();
    await waitFor(() => q('${vis}.workspace-header'));`)
  log('navigated home → workspace in the selected tab')
}
if (phase === 'where') {
  log(await run(`return { tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => (t.getAttribute('aria-selected') === 'true' ? '*' : '') + t.innerText.trim()), home: !!q('${vis}.home'), workspace: !!q('${vis}.workspace-header'), visibility: document.visibilityState, stale: sessionStorage.getItem('nomie:back-listener') }`))
}
if (phase === 'reload') {
  await run(`location.reload(); return 1`).catch(() => {})
  await sleep(4000)
  log('reloaded')
}
if (phase === 'select-first') {
  await run(`document.querySelector('[role="tab"]').click(); await new Promise((r) => setTimeout(r, 500));`)
  log('selected the first tab')
}
process.exit(0)
