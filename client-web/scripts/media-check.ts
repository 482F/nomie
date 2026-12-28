/**
 * 裏で鳴らす音の試作 (client-tauri/plugins/media) を、Android の端末 (エミュレータか実機) で確かめる。
 * 画面のページから `plugin:media|<コマンド>` を呼び、adb で端末の状態 (サービス・音・メディアのセッション・画面) を読む。
 *
 * 確かめること:
 * - alarm: アラームを予約し、アプリを裏に回してプロセスを終わらせ、画面を消す。時刻にプロセスが起き、
 *   アラームの用途の音が鳴り、ロック画面の上に止める画面が出て、止めるボタンで止まる
 * - playback: 2 曲を裏で再生し、Activity を終わらせ (開発者の設定の「アクティビティを保持しない」)、画面を消しても鳴り続け、
 *   メディアのボタン (一時停止・再生・次の曲) が効く。ロック画面の写真を残す
 *
 * 使い方 (WSL で、端末を adb でつないで):
 *   nix develop .#android -c node client-web/scripts/media-check.ts --serial <serial> --sound alarm.mp3 --track a.mp3 --track b.mp3 [--only alarm|playback] [--out <dir>]
 * アプリのデータは消さない (`pm clear` しない)。アラームと再生は終わりに止める
 */
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { _android, type AndroidDevice, type Page } from 'playwright'

const execFileAsync = promisify(execFile)

const { values } = parseArgs({
  options: {
    serial: { type: 'string' },
    package: { type: 'string', default: 'net.f482.nomie.debug' },
    sound: { type: 'string' },
    track: { type: 'string', multiple: true, default: [] },
    only: { type: 'string' },
    out: { type: 'string', default: 'media-check-out' },
    'alarm-delay': { type: 'string', default: '45' },
  },
})

const pkg = values.package
const out = values.out

function log(text: string) {
  console.log(text)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let serial = ''

async function adb(...args: string[]) {
  const { stdout } = await execFileAsync('adb', ['-s', serial, ...args], {
    maxBuffer: 64 * 1024 * 1024,
  })
  return stdout.trim()
}

async function screenshot(name: string) {
  const { stdout } = await execFileAsync(
    'adb',
    ['-s', serial, 'exec-out', 'screencap', '-p'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
  )
  const path = join(out, `${name}.png`)
  await writeFile(path, stdout)
  log(`    screenshot: ${path}`)
}

async function poll(what: string, timeoutMs: number, check: () => Promise<boolean>) {
  const end = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await sleep(500)
  }
}

type State = {
  sdk: number
  exactAlarmAllowed: boolean
  fullScreenAllowed: boolean
  notificationsAllowed: boolean
  alarm: { at: number; sound: string | null } | null
  lastFired: {
    at: number
    sound: string
    focus: string
    started: boolean
    error: string | null
  } | null
  sounds: string[]
  playing: boolean
}

async function invoke(page: Page, command: string, args: Record<string, unknown> = {}) {
  return (await page.evaluate(
    ([command, args]) =>
      (
        globalThis as unknown as {
          __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> }
        }
      ).__TAURI_INTERNALS__.invoke(`plugin:media|${command}`, args),
    [command, args] as const
  )) as State
}

async function openApp(device: AndroidDevice): Promise<Page> {
  await adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
  await adb('shell', 'wm', 'dismiss-keyguard').catch(() => '')
  await adb('shell', 'am', 'start', '-W', '-n', `${pkg}/net.f482.nomie.MainActivity`)
  const webView = await device.webView({ pkg }, { timeout: 60000 })
  const page = await webView.page()
  await page.waitForFunction(() => '__TAURI_INTERNALS__' in globalThis, null, {
    timeout: 60000,
  })
  return page
}

async function pid() {
  return adb('shell', 'pidof', pkg).catch(() => '')
}

async function saveSound(page: Page, path: string) {
  const name = basename(path)
  const base64 = (await readFile(path)).toString('base64')
  await invoke(page, 'save_sound', { name, base64 })
  return name
}

async function audioPlayers() {
  // 端末の音の出口ごとの再生器の一覧 (usage と state)
  const dump = await adb('shell', 'dumpsys', 'audio')
  const start = dump.indexOf('players:')
  return start < 0 ? dump : dump.slice(start, start + 4000)
}

async function hardeningLog() {
  return adb('logcat', '-d', '-s', 'AudioHardening:*', 'NomieMedia:*', 'MediaSessionService:*')
}

async function checkAlarm(device: AndroidDevice) {
  log('alarm:')
  let page = await openApp(device)
  await invoke(page, 'request_notification_permission').catch((e) => log(`    notification permission: ${e}`))
  let state = await invoke(page, 'get_state')
  log(`    state: ${JSON.stringify(state)}`)
  const sound = values.sound ? await saveSound(page, values.sound) : null
  const at = Date.now() + Number(values['alarm-delay']) * 1000
  state = await invoke(page, 'alarm_set', { at, sound })
  log(`    set at ${new Date(at).toISOString()} sound=${sound}`)
  const next = await adb('shell', 'dumpsys', 'alarm')
  log(`    next alarm clock: ${/nextAlarmClock[^\n]*|mNextAlarmClockForUser[^\n]*/.exec(next)?.[0] ?? '(not found)'}`)
  // 裏に回し、プロセスを終わらせ (予約は消えない。force-stop は予約も消すので使わない)、画面を消す
  await adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
  await sleep(2000)
  await adb('shell', 'am', 'kill', pkg)
  await poll('the process to end', 15000, async () => (await pid()) === '')
  log('    process ended')
  await adb('logcat', '-c')
  await adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP')
  await poll('the alarm to fire', at - Date.now() + 60000, async () =>
    (await adb('shell', 'dumpsys', 'activity', 'services', pkg)).includes('AlarmService')
  )
  log(`    fired; process ${await pid()}`)
  await sleep(4000)
  const services = await adb('shell', 'dumpsys', 'activity', 'services', pkg)
  log(`    alarm service foreground: ${/isForeground=true[^\n]*/.exec(services)?.[0] ?? 'no'}`)
  log(`    players:\n${(await audioPlayers()).split('\n').filter((l) => /usage|state|AudioPlaybackConfiguration/i.test(l)).slice(0, 12).join('\n')}`)
  const activities = await adb('shell', 'dumpsys', 'activity', 'activities')
  log(`    alarm screen: ${/topResumedActivity[^\n]*|mResumedActivity[^\n]*/.exec(activities)?.[0] ?? '?'}`)
  await screenshot('alarm-ringing')
  log(`    log:\n${await hardeningLog()}`)
  // 止める画面のボタンを押す
  const ui = await adb('shell', 'uiautomator', 'dump', '/sdcard/media-check.xml').then(() =>
    adb('shell', 'cat', '/sdcard/media-check.xml')
  )
  const button = /content-desc="alarm-stop"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(ui)
  if (button) {
    const [x1, y1, x2, y2] = button.slice(1).map(Number) as [number, number, number, number]
    await adb('shell', 'input', 'tap', String((x1 + x2) / 2), String((y1 + y2) / 2))
    log('    tapped the stop button')
  } else {
    log('    the stop button is not on the screen; stopping from the app')
  }
  await sleep(3000)
  page = await openApp(device)
  if (!button) await invoke(page, 'alarm_cancel')
  state = await invoke(page, 'get_state')
  log(`    after: ${JSON.stringify(state.lastFired)} alarm=${JSON.stringify(state.alarm)}`)
  const after = await adb('shell', 'dumpsys', 'activity', 'services', pkg)
  log(`    alarm service after stop: ${after.includes('AlarmService') ? 'still running' : 'gone'}`)
}

async function mediaSession() {
  const dump = await adb('shell', 'dumpsys', 'media_session')
  const at = dump.indexOf(pkg)
  const part = at < 0 ? '' : dump.slice(at, at + 3000)
  const state = /state=PlaybackState \{state=(\w+)/.exec(part)?.[1] ?? '?'
  const metadata = /metadata:[^\n]*/.exec(part)?.[0] ?? '?'
  return { state, metadata }
}

async function checkPlayback(device: AndroidDevice) {
  log('playback:')
  if (values.track.length === 0) throw new Error('give --track at least once')
  const page = await openApp(device)
  await invoke(page, 'request_notification_permission').catch((e) => log(`    notification permission: ${e}`))
  const tracks = []
  for (const [i, path] of values.track.entries()) {
    tracks.push({ name: await saveSound(page, path), title: `試作の曲 ${i + 1}`, artist: 'nomie' })
  }
  await invoke(page, 'player_play', { tracks })
  await poll('playback to start', 20000, async () => (await mediaSession()).state === 'PLAYING' || (await mediaSession()).state === '3')
  log(`    session: ${JSON.stringify(await mediaSession())}`)
  // Activity を終わらせる (WebView も消える) ため、離れたら終わらせる設定にしてから裏に回す
  const before = await adb('shell', 'settings', 'get', 'global', 'always_finish_activities')
  await adb('shell', 'settings', 'put', 'global', 'always_finish_activities', '1')
  try {
    await adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
    await sleep(3000)
    const activities = await adb('shell', 'dumpsys', 'activity', 'activities')
    log(`    MainActivity still exists: ${activities.includes(`${pkg}/net.f482.nomie.MainActivity`)}`)
    log(`    webviews: ${JSON.stringify(device.webViews().map((w) => w.pkg()))}`)
    await adb('logcat', '-c')
    await adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP')
    await sleep(20000)
    log(`    after 20 s with the screen off: ${JSON.stringify(await mediaSession())}`)
    log(`    players:\n${(await audioPlayers()).split('\n').filter((l) => /usage|state|AudioPlaybackConfiguration/i.test(l)).slice(0, 12).join('\n')}`)
    // ロック画面を出して写真に残す
    await adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
    await sleep(2000)
    await screenshot('playback-lockscreen')
    for (const key of ['KEYCODE_MEDIA_PAUSE', 'KEYCODE_MEDIA_PLAY', 'KEYCODE_MEDIA_NEXT']) {
      await adb('shell', 'input', 'keyevent', key)
      await sleep(2000)
      log(`    after ${key}: ${JSON.stringify(await mediaSession())}`)
    }
    log(`    log:\n${await hardeningLog()}`)
  } finally {
    await adb('shell', 'settings', 'put', 'global', 'always_finish_activities', before === 'null' ? '0' : before)
    const again = await openApp(device)
    await invoke(again, 'player_stop')
    log(`    stopped: ${JSON.stringify(await mediaSession())}`)
  }
}

async function startPlaying(device: AndroidDevice) {
  const page = await openApp(device)
  const tracks = []
  for (const [i, path] of values.track.entries()) {
    tracks.push({ name: await saveSound(page, path), title: `試作の曲 ${i + 1}`, artist: 'nomie' })
  }
  await invoke(page, 'player_play', { tracks })
  await sleep(3000)
  log(`play: ${JSON.stringify(await mediaSession())}`)
}

async function main() {
  await mkdir(out, { recursive: true })
  const devices = await _android.devices({ omitDriverInstall: true })
  const device = values.serial
    ? devices.find((candidate) => candidate.serial() === values.serial)
    : devices.length === 1
      ? devices[0]
      : undefined
  if (!device) {
    throw new Error(`pick a device with --serial: ${JSON.stringify(devices.map((d) => d.serial()))}`)
  }
  serial = device.serial()
  log(`device: ${serial} ${await adb('shell', 'getprop', 'ro.product.model')} sdk ${await adb('shell', 'getprop', 'ro.build.version.sdk')}`)
  try {
    if (!values.only || values.only === 'alarm') await checkAlarm(device)
    if (!values.only || values.only === 'playback') await checkPlayback(device)
    // 手で続きを確かめるため、再生を始めたまま終わる
    if (values.only === 'play') await startPlaying(device)
    // 端末の再起動を挟む確かめのため、再生を止め、アラームを予約したまま終わる
    if (values.only === 'set-alarm') {
      const page = await openApp(device)
      await invoke(page, 'player_stop')
      const sound = values.sound ? await saveSound(page, values.sound) : null
      const at = Date.now() + Number(values['alarm-delay']) * 1000
      const state = await invoke(page, 'alarm_set', { at, sound })
      log(`set-alarm: ${new Date(at).toISOString()} ${JSON.stringify(state.alarm)}`)
    }
  } finally {
    await device.close()
  }
}

await main()
