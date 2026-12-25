/**
 * client-tauri のビルドしたもの (Windows の exe、Android の debug の APK) を、実際の webview で動かして確かめる。
 * spec の「一覧が出る」「起動し直しても残る」「中継サーバとつながる」(Windows はあわせて「2 回目の起動」) を、
 * webview の DevTools のプロトコル越しに画面を操作して確かめる。
 *
 * - windows: WSL (ミラーモードで、Windows と localhost を共有していること) から Windows の exe を起動する。
 *   データは毎回空の一時フォルダ (WEBVIEW2_USER_DATA_FOLDER) に置き、インストールしたアプリのデータには触れない。
 *   同じ識別子のアプリが動いていると単一のインスタンスに吸い込まれるので、動いていれば始めずに失敗にする
 * - android: adb でつながる端末 (エミュレータか実機) の debug のアプリ (識別子に `.debug` が付く別のアプリ) を動かす。
 *   始める前と終わった後にそのアプリのデータを消す (`pm clear`)。webview の DevTools を開くのは debug のアプリだけなので、
 *   release のアプリはこのスクリプトでは確かめられない (データを消さないように、`.debug` で終わらない識別子は受け付けない)
 *
 * 中継サーバは確かめるたびに WSL の localhost に別のプロセスで立てる (データはメモリだけ)。
 * アプリからは `ws://localhost:<番号>` で見える (Windows はミラーモード、Android は `adb reverse`)。
 * もう 1 つの端末として headless の chromium で web 版を開き、アプリとの間で投稿が届くことを確かめる。
 *
 * 使い方 (nomie のディレクトリで):
 *   nix develop -c node client-web/scripts/native-check.ts windows --exe 'C:\...\nomie.exe'
 *   nix develop .#android -c node client-web/scripts/native-check.ts android [--serial <adb の serial>] [--apk <path>]
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import {
  _android,
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright'
import {
  formatMessage,
  canConnect,
  launchProfile,
  startDevServer,
  startRelay,
  type RunningRelay,
  type RunningServer,
} from './browser.ts'

const execFileAsync = promisify(execFile)

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    exe: { type: 'string' },
    serial: { type: 'string' },
    apk: { type: 'string' },
    package: { type: 'string', default: 'net.f482.nomie.debug' },
    timeout: { type: 'string', default: '60000' },
    verbose: { type: 'boolean', default: false },
  },
})

const timeoutMs = Number(values.timeout)

/** 画面の 1 つの起動。終わりにコンソールのエラーとページのエラーが出ていないことを確かめる (失敗したときは出力の全体を残す) */
type Screen = { label: string; page: Page; lines: string[]; errors: string[] }

/** 確かめるアプリ (Windows か Android) の動かし方 */
type NativeApp = {
  /** 中継サーバ (WSL の localhost:port) を、アプリから見た URL にする */
  relayUrl(port: number): Promise<string>
  /** アプリを起動し、画面のページを返す */
  launch(label: string): Promise<Page>
  /** アプリを終わらせる */
  stop(): Promise<void>
  /** アプリの種類ごとに足す確かめ */
  extraChecks(): Promise<void>
  /** 確かめに使ったものを片付ける (途中で落ちても呼ぶ) */
  dispose(): Promise<void>
}

function log(text: string) {
  console.log(text)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 条件が満たされるまで待つ */
async function poll(what: string, check: () => Promise<boolean>) {
  const end = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > end) {
      throw new Error(`timed out: ${what}`)
    }
    await sleep(300)
  }
}

const screens: Screen[] = []

function watch(label: string, page: Page): Screen {
  const screen: Screen = { label, page, lines: [], errors: [] }
  page.on('console', (message) => {
    void formatMessage(message).then((line) => {
      screen.lines.push(line)
      if (message.type() === 'error') {
        screen.errors.push(line)
      }
      if (values.verbose) {
        console.log(`    [${label}] ${line}`)
      }
    })
  })
  page.on('pageerror', (error) => {
    const line = `[pageerror] ${error.stack ?? error.message}`
    screen.lines.push(line)
    screen.errors.push(line)
  })
  screens.push(screen)
  return screen
}

// ---- 画面の操作 (browser-check.ts と同じ属性で探す) ----

const workspacePass = 'workspace-pass'

async function submitForm(
  page: Page,
  mode: 'open' | 'create',
  form: { serverUrl: string; serverPass: string; name: string }
) {
  const element = page.locator(`form[data-form="${mode}"]`)
  await element.waitFor({ timeout: timeoutMs })
  await element.locator('input[name="serverUrl"]').fill(form.serverUrl)
  await element.locator('input[name="serverPass"]').fill(form.serverPass)
  await element.locator('input[name="name"]').fill(form.name)
  await element.locator('input[name="workspacePass"]').fill(workspacePass)
  await element.locator('button[type="submit"]').click()
}

async function waitConnected(page: Page, name: string) {
  await page
    .locator('.workspace-header .connection[data-connection="connected"]')
    .waitFor({ timeout: timeoutMs })
  const shown = await page
    .locator('.workspace-header .workspace-name')
    .textContent()
  if (shown !== name) {
    throw new Error(`workspace name: expected ${name}, got ${shown}`)
  }
}

async function login(page: Page, handle: string, displayName: string) {
  await page.locator('.workspace-header .login').click()
  const dialog = page.locator('.login-dialog')
  await dialog.locator('input[name="userHandle"]').fill(handle)
  await dialog.locator('input[name="displayName"]').fill(displayName)
  await dialog.locator('button[type="submit"]').click()
  await page.locator('.post-form textarea').waitFor({ timeout: timeoutMs })
}

async function post(page: Page, text: string) {
  const textarea = page.locator('.post-form textarea')
  await textarea.fill(text)
  await textarea.press('Control+Enter')
  await waitPost(page, text)
}

async function waitPost(page: Page, text: string) {
  await page
    .locator('.timeline-list [data-record-key] .text', { hasText: text })
    .first()
    .waitFor({ timeout: timeoutMs })
}

// ---- Windows ----

/** WSL から Windows の PowerShell で式を実行し、標準出力を返す */
async function powershell(script: string) {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`,
    ],
    // WSL の中のディレクトリからは UNC のパスになるので、Windows のドライブから起動する
    { cwd: existsSync('/mnt/c') ? '/mnt/c' : undefined }
  )
  return stdout.replaceAll('\r', '').trim()
}

/**
 * Windows の webview の DevTools に使う番号を選ぶ。WSL の一時ポートの範囲 (ミラーモードでは Windows のプロセスが bind できない) を避け、
 * 固定の帯から、WSL からも Windows からも使われていない (つながらない) 番号を選ぶ
 */
async function debugPort() {
  for (let port = 9300; port < 9400; port++) {
    if (!usedDebugPorts.has(port) && !(await canConnect(port))) {
      usedDebugPorts.add(port)
      return port
    }
  }
  throw new Error('no free port in 9300-9399')
}

const usedDebugPorts = new Set<number>()

/** PowerShell の単一引用符の文字列にする */
function psString(value: string) {
  return `'${value.replaceAll("'", "''")}'`
}

async function windowsApp(exe: string): Promise<NativeApp> {
  const running = await powershell(
    `@(Get-Process -Name ${psString(exeName(exe))} -ErrorAction SilentlyContinue).Count`
  )
  if (running !== '0') {
    throw new Error(
      `${exeName(exe)}.exe is running on Windows. Close it first (a second launch is passed to the running instance)`
    )
  }
  const dataDir = await powershell(
    `$d = Join-Path $env:TEMP ('nomie-native-check-' + [guid]::NewGuid()); New-Item -ItemType Directory $d | Out-Null; $d`
  )
  let current:
    | { pid: string; port: number; browser: Browser; page: Page }
    | undefined

  /** 起動したプロセス (確かめが途中で落ちても、片付けで止める) */
  const started: string[] = []

  async function startProcess(port: number) {
    const pid = await powershell(
      [
        `$env:WEBVIEW2_USER_DATA_FOLDER = ${psString(dataDir)}`,
        `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=${port}'`,
        `(Start-Process -PassThru -FilePath ${psString(exe)}).Id`,
      ].join('; ')
    )
    started.push(pid)
    return pid
  }

  async function alive(pid: string) {
    return (
      (await powershell(
        `@(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Count`
      )) === '1'
    )
  }

  async function pageTargets(port: number) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`)
    const targets = (await response.json()) as { type: string; url: string }[]
    return targets.filter((target) => target.type === 'page')
  }

  async function stop() {
    if (!current) {
      return
    }
    const { pid, browser } = current
    current = undefined
    // WM_CLOSE を送ってウィンドウを閉じさせる (データを書き終えてから終わる)。閉じなければ強制する
    await powershell(`taskkill /PID ${pid} | Out-Null`).catch(() => {})
    try {
      await poll('the app to exit', async () => !(await alive(pid)))
    } catch {
      await powershell(`taskkill /F /PID ${pid} | Out-Null`).catch(() => {})
    }
    await browser.close().catch(() => {})
  }

  return {
    relayUrl: async (port) => `ws://localhost:${port}`,
    async launch(label) {
      const port = await debugPort()
      const pid = await startProcess(port)
      await poll('the DevTools port of the app', async () => {
        try {
          return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
        } catch {
          if (!(await alive(pid))) {
            throw new Error(
              'the app exited before opening the DevTools port (is another instance running?)'
            )
          }
          return false
        }
      })
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      let page: Page | undefined
      await poll('the page of the app', async () => {
        page = browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((candidate) =>
            candidate.url().startsWith('http://tauri.localhost')
          )
        return page !== undefined
      })
      if (!page) {
        throw new Error('no page')
      }
      watch(label, page)
      current = { pid, port, browser, page }
      return page
    },
    stop,
    async extraChecks() {
      if (!current) {
        throw new Error('the app is not running')
      }
      // 2 回目の起動は前のウィンドウに渡して終わり、ウィンドウ (ページ) は 1 つのまま
      const { pid, port } = current
      const second = await startProcess(await debugPort())
      await poll(
        'the second launch to exit',
        async () => !(await alive(second))
      )
      if (!(await alive(pid))) {
        throw new Error('the first instance exited after the second launch')
      }
      const pages = await pageTargets(port)
      if (pages.length !== 1) {
        throw new Error(
          `pages after the second launch: ${JSON.stringify(pages)}`
        )
      }
      log('  ok: a second launch exits and keeps one window')
    },
    async dispose() {
      await stop()
      for (const pid of started) {
        if (await alive(pid)) {
          await powershell(`taskkill /F /T /PID ${pid} | Out-Null`).catch(
            () => {}
          )
        }
      }
      await powershell(
        `Remove-Item -Recurse -Force -ErrorAction SilentlyContinue ${psString(dataDir)}`
      ).catch(() => {})
    },
  }
}

function exeName(exe: string) {
  return (exe.split(/[\\/]/).at(-1) ?? exe).replace(/\.exe$/i, '')
}

// ---- Android ----

async function adb(serial: string, ...args: string[]) {
  const { stdout } = await execFileAsync('adb', ['-s', serial, ...args])
  return stdout.trim()
}

async function androidApp(pkg: string): Promise<NativeApp> {
  if (!pkg.endsWith('.debug')) {
    throw new Error(
      `only a debug app (an identifier ending with .debug) can be checked: ${pkg}`
    )
  }
  const devices = await _android.devices({ omitDriverInstall: true })
  const device = values.serial
    ? devices.find((candidate) => candidate.serial() === values.serial)
    : devices.length === 1
      ? devices[0]
      : undefined
  if (!device) {
    throw new Error(
      `pick a device with --serial: ${JSON.stringify(devices.map((d) => d.serial()))}`
    )
  }
  const serial = device.serial()
  log(
    `  device: ${serial} (${await adb(serial, 'shell', 'getprop', 'ro.product.model')})`
  )
  if (values.apk) {
    log(`  install: ${values.apk}`)
    await adb(serial, 'install', '-r', values.apk)
  }
  const activity = `${pkg}/net.f482.nomie.MainActivity`
  const reversed: number[] = []
  await adb(serial, 'shell', 'pm', 'clear', pkg)

  return {
    async relayUrl(port) {
      await adb(serial, 'reverse', `tcp:${port}`, `tcp:${port}`)
      reversed.push(port)
      return `ws://localhost:${port}`
    },
    async launch(label) {
      await adb(serial, 'shell', 'am', 'start', '-W', '-n', activity)
      const webView = await device.webView({ pkg }, { timeout: timeoutMs })
      const page = await webView.page()
      watch(label, page)
      return page
    },
    async stop() {
      await adb(serial, 'shell', 'am', 'force-stop', pkg)
      await poll('the webview to close', async () =>
        device.webViews().every((webView) => webView.pkg() !== pkg)
      )
    },
    async extraChecks() {},
    async dispose() {
      await adb(serial, 'shell', 'am', 'force-stop', pkg).catch(() => {})
      await adb(serial, 'shell', 'pm', 'clear', pkg).catch(() => {})
      for (const port of reversed) {
        await adb(serial, 'reverse', '--remove', `tcp:${port}`).catch(() => {})
      }
      await device.close().catch(() => {})
    },
  }
}

// ---- 確かめの本体 ----

async function check(app: NativeApp, relay: RunningRelay, web: RunningServer) {
  const port = Number(new URL(relay.url).port)
  const appRelayUrl = await app.relayUrl(port)
  const name = `native${Date.now().toString(36)}`
  const fromApp = `posted in the app ${name}`
  const fromWeb = `posted in the web ${name}`

  log('- the list opens')
  let page = await app.launch('app')
  await page.locator('form[data-form="create"]').waitFor({ timeout: timeoutMs })

  log('- create a workspace on the relay and post')
  await submitForm(page, 'create', {
    serverUrl: appRelayUrl,
    serverPass: relay.pass,
    name,
  })
  await waitConnected(page, name)
  await login(page, 'native', 'Native')
  await post(page, fromApp)

  log('- another terminal (the web version) receives it and replies')
  const profile: BrowserContext = await launchProfile()
  try {
    const webPage = await profile.newPage()
    watch('web', webPage)
    await webPage.goto(new URL('/#/', web.url).toString())
    await submitForm(webPage, 'open', {
      serverUrl: relay.url,
      serverPass: relay.pass,
      name,
    })
    await waitConnected(webPage, name)
    await waitPost(webPage, fromApp)
    await login(webPage, 'web', 'Web')
    await post(webPage, fromWeb)
    await waitPost(page, fromWeb)
  } finally {
    await profile.close()
  }

  log('- restart the app: the workspace and the posts remain')
  await app.stop()
  page = await app.launch('app (restarted)')
  await page
    .locator('a.entry-name', { hasText: name })
    .click({ timeout: timeoutMs })
  await waitConnected(page, name)
  await waitPost(page, fromApp)
  await waitPost(page, fromWeb)

  await app.extraChecks()
}

/** 失敗したときに、各画面のスクリーンショットとコンソールの出力を一時ディレクトリに残し、出力の最後を表示する */
async function report() {
  const directory = await mkdtemp(join(tmpdir(), 'nomie-native-check-'))
  for (const [index, screen] of screens.entries()) {
    const name = `${index}-${screen.label.replaceAll(/[^a-z0-9]+/gi, '-')}`
    await screen.page
      .screenshot({ path: join(directory, `${name}.png`), timeout: 10_000 })
      .catch(() => {})
    await writeFile(join(directory, `${name}.log`), screen.lines.join('\n'))
    console.error(`--- [${screen.label}] the last console lines`)
    for (const line of screen.lines.slice(-15)) {
      console.error(`  ${line}`)
    }
  }
  console.error(`screenshots and console logs: ${directory}`)
}

async function main() {
  const target = positionals[0]
  if (target !== 'windows' && target !== 'android') {
    throw new Error(
      'usage: native-check.ts windows --exe <path> | android [--serial <serial>] [--apk <path>]'
    )
  }
  if (target === 'windows' && !values.exe) {
    throw new Error('--exe is required for windows')
  }
  const relay = await startRelay()
  const web = await startDevServer()
  let app: NativeApp | undefined
  try {
    app =
      target === 'windows'
        ? await windowsApp(values.exe ?? '')
        : await androidApp(values.package)
    await check(app, relay, web)
    const errors = screens.flatMap((screen) =>
      screen.errors.map((error) => `[${screen.label}] ${error}`)
    )
    if (errors.length) {
      throw new Error(`errors in the console:\n${errors.join('\n')}`)
    }
    log(`ok: ${target}`)
  } catch (error) {
    await report()
    throw error
  } finally {
    await app?.dispose().catch((error: unknown) => {
      console.error('failed to clean up:', error)
    })
    await web.close()
    await relay.close()
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  }
)
