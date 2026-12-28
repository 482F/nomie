import { execFileSync, spawnSync } from 'node:child_process'
// 小さな WebDriver の client (tauri-driver 用)
const base = 'http://127.0.0.1:4444'
export async function wd(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json()
  if (json.value && json.value.error) {
    throw new Error(
      `${method} ${path}: ${json.value.error}: ${json.value.message}`
    )
  }
  return json.value
}
export async function session(app, env = {}) {
  const v = await wd('POST', '/session', {
    capabilities: {
      alwaysMatch: { 'tauri:options': { application: app, env } },
    },
  })
  return v.sessionId
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export function S(sid) {
  const p = (x) => `/session/${sid}${x}`
  const api = {
    exec: (script, args = []) =>
      wd('POST', p('/execute/sync'), { script, args }),
    execAsync: (script, args = []) =>
      wd('POST', p('/execute/async'), { script, args }),
    handles: () => wd('GET', p('/window/handles')),
    switchTo: (handle) => wd('POST', p('/window'), { handle }),
    find: (css) =>
      wd('POST', p('/element'), { using: 'css selector', value: css }),
    click: async (css) =>
      wd(
        'POST',
        p(`/element/${Object.values(await api.find(css))[0]}/click`),
        {}
      ),
    type: async (css, text) =>
      wd('POST', p(`/element/${Object.values(await api.find(css))[0]}/value`), {
        text,
      }),
    text: () =>
      wd('POST', p('/execute/sync'), {
        script: 'return document.body.innerText',
        args: [],
      }),
    title: () => wd('GET', p('/title')),
    async waitText(t, ms = 20000) {
      const end = Date.now() + ms
      let last = ''
      while (Date.now() < end) {
        last = await api.text().catch((e) => String(e))
        if (last.includes(t)) return last
        await sleep(300)
      }
      throw new Error(`text "${t}" did not appear; page: ${last.slice(0, 500)}`)
    },
    clickButton: (label) =>
      api.exec(
        `const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===arguments[0]); if(!b) throw new Error('no button '+arguments[0]); b.click(); return true`,
        [label]
      ),
    setField: (name, value) =>
      api.exec(
        `const i=document.querySelector('input[name="'+arguments[0]+'"]'); if(!i) throw new Error('no field '+arguments[0]); i.value=arguments[1]; i.dispatchEvent(new Event('input',{bubbles:true})); return true`,
        [name, value]
      ),
    end: () => wd('DELETE', p('')),
  }
  return api
}

// トレイのメニューの項目を押す (2: nomie を表示、3: 終了。GetLayout の順)
const menuPath = '/org/ayatana/NotificationItem/tray_icon_tray_app_main/Menu'
export function trayMenu(label) {
  const names = execFileSync('gdbus', [
    'call',
    '--session',
    '--dest',
    'org.freedesktop.DBus',
    '--object-path',
    '/org/freedesktop/DBus',
    '--method',
    'org.freedesktop.DBus.ListNames',
  ])
    .toString()
    .match(/:1\.\d+/g)
  for (const n of names) {
    const r = spawnSync('gdbus', [
      'call',
      '--session',
      '--timeout',
      '2',
      '--dest',
      n,
      '--object-path',
      menuPath,
      '--method',
      'com.canonical.dbusmenu.GetLayout',
      '--',
      '0',
      '-1',
      '@as []',
    ])
    if (r.status !== 0) continue
    const layout = r.stdout.toString()
    const m = layout.match(new RegExp(`\\((\\d+), \\{'label': <'${label}'>`))
    if (!m) throw new Error(`no menu item ${label}: ${layout}`)
    execFileSync('gdbus', [
      'call',
      '--session',
      '--dest',
      n,
      '--object-path',
      menuPath,
      '--method',
      'com.canonical.dbusmenu.Event',
      '--',
      m[1],
      'clicked',
      '<int32 0>',
      '0',
    ])
    return
  }
  throw new Error('the tray menu is not on D-Bus')
}
