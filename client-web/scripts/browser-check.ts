/**
 * ブラウザでの確認 (openspec の web-host のシナリオ)。複数のタブを開くか読み込み直す必要があり、vitest の browser mode では書きにくいので、
 * 中継サーバ (pinipi/server を別のプロセスで)、dev サーバと、ビルドしたものの preview を立て、headless の chromium で確認用のページ (scripts/check-page) と画面を開いて確かめる。
 * `pnpm run check` には入らない。サンドボックスの外で走らせる (サンドボックスの中では chromium が起動しない)。
 *
 * 使い方 (nomie のルートで):
 *   node client-web/scripts/browser-check.ts [--only <シナリオの名前の一部>] [--repeat <回数>] [--verbose]
 *
 * - シナリオごとに新しいブラウザのコンテキスト (空の保存場所) を使う
 * - 2 つのタブの競合は `--repeat` 回 (既定 10) 繰り返す
 * - どれかが失敗するか、ページのエラーか console.error が出たら、終了コード 1
 */
import { parseArgs } from 'node:util'
import type { Browser, BrowserContext, Page } from 'playwright'
import {
  formatMessage,
  launchBrowser,
  startDevServer,
  startPreview,
  startRelay,
  type RunningRelay,
  type RunningServer,
} from './browser.ts'

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    repeat: { type: 'string', default: '10' },
    verbose: { type: 'boolean', default: false },
  },
})
const repeat = Number(values.repeat)

/** 1 つの待ちの上限 (決着しないことを失敗にする) */
const timeoutMs = 30_000
const checkPagePath = '/scripts/check-page/index.html'

/** 開いたタブ。コンソールの出力と、ページのエラー・console.error を集める */
type Tab = { label: string; page: Page; lines: string[]; errors: string[] }

/** シナリオの中で開いたタブ (終わりにエラーが出ていないことを確かめる) */
let openedTabs: Tab[] = []

async function openTab(
  context: BrowserContext,
  url: string,
  label: string
): Promise<Tab> {
  const page = await context.newPage()
  const tab: Tab = { label, page, lines: [], errors: [] }
  page.on('console', (message) => {
    void formatMessage(message).then((line) => {
      tab.lines.push(line)
      if (message.type() === 'error') {
        tab.errors.push(line)
      }
      if (values.verbose) {
        console.log(`    [${label}] ${line}`)
      }
    })
  })
  page.on('pageerror', (error) => {
    tab.errors.push(`[pageerror] ${error.stack ?? error.message}`)
  })
  openedTabs.push(tab)
  await page.goto(url)
  return tab
}

/** 確認用のページを開く (`connect` なら、読み込んだらすぐに本体の Worker を作ってつなぎ始める) */
async function openCheckPage(
  context: BrowserContext,
  server: RunningServer,
  label: string,
  { connect = false } = {}
) {
  const url = new URL(checkPagePath, server.url)
  if (connect) {
    url.searchParams.set('connect', '')
  }
  const tab = await openTab(context, url.toString(), label)
  await tab.page.waitForFunction('window.nomieCheck !== undefined')
  return tab
}

function withTimeout<T>(
  promise: Promise<T>,
  what: string,
  ms = timeoutMs
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${what} did not settle in ${ms} ms`)),
      ms
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/** 確認用のページの `window.nomieCheck` の関数を呼ぶ (結果は JSON の値) */
function call(tab: Tab, name: string, ...args: unknown[]): Promise<unknown> {
  return callWithin(timeoutMs, tab, name, ...args)
}

/** `call` の待ちの上限を `ms` にしたもの (時間のかかる処理を測る) */
function callWithin(
  ms: number,
  tab: Tab,
  name: string,
  ...args: unknown[]
): Promise<unknown> {
  return withTimeout(
    tab.page.evaluate(
      `window.nomieCheck[${JSON.stringify(name)}](...${JSON.stringify(args)})`
    ),
    `${tab.label}: ${name}`,
    ms
  )
}

async function callString(tab: Tab, name: string, ...args: unknown[]) {
  const value = await call(tab, name, ...args)
  if (typeof value !== 'string') {
    throw new Error(`${tab.label}: ${name} returned ${JSON.stringify(value)}`)
  }
  return value
}

/** 確認用のページの `state` の結果 */
type CheckState = {
  closed: boolean
  list: { id: string; status: string; reason?: unknown }[]
}

async function state(tab: Tab): Promise<CheckState> {
  const value = await call(tab, 'state')
  const json = JSON.stringify(value)
  if (
    typeof value !== 'object' ||
    value === null ||
    !('closed' in value) ||
    typeof value.closed !== 'boolean' ||
    !('list' in value) ||
    !Array.isArray(value.list)
  ) {
    throw new Error(`${tab.label}: unexpected state ${json}`)
  }
  const list = value.list.map((entry: unknown) => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('id' in entry) ||
      typeof entry.id !== 'string' ||
      !('status' in entry) ||
      typeof entry.status !== 'string'
    ) {
      throw new Error(`${tab.label}: unexpected state ${json}`)
    }
    return {
      id: entry.id,
      status: entry.status,
      ...('reason' in entry ? { reason: entry.reason } : {}),
    }
  })
  return { closed: value.closed, list }
}

/** つなぐ処理の結果を JSON の文字列で返す (`{"ok":true}`、または失敗の名前と原因) */
async function connect(tab: Tab) {
  return JSON.stringify(await call(tab, 'connect'))
}

function expectEqual(actual: unknown, expected: unknown, what: string) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) {
    throw new Error(`${what}: expected ${e}, got ${a}`)
  }
}

async function poll<T>(
  what: string,
  read: () => Promise<T>,
  done: (value: T) => boolean
): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (done(value)) {
      return value
    }
    if (Date.now() > end) {
      throw new Error(`${what}: still ${JSON.stringify(value)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** タブを閉じる (本体の Worker と、入れ子の DB の Worker も終わる) */
async function closeTab(tab: Tab) {
  await tab.page.close()
}

const connected = JSON.stringify({ ok: true })

/** 確認用のページでつなぎ、見本のワークスペースを開いてタグを保存する。識別子を返す */
async function openSampleWithTags(tab: Tab, tags: string[]) {
  expectEqual(await connect(tab), connected, `${tab.label}: connect`)
  const id = await callString(tab, 'openSample')
  await call(tab, 'saveTags', id, tags)
  return id
}

/**
 * 2 つのタブを待たずに続けて開き、どちらのつなぐ処理も決着して、一方だけが開いた端末の層を持ち、他方が閉じたことを確かめる。
 * 残ったタブを返す
 */
async function race(context: BrowserContext, server: RunningServer) {
  const tabs = await Promise.all(
    ['B', 'C'].map((label) =>
      openCheckPage(context, server, label, { connect: true })
    )
  )
  const outcomes = await Promise.all(tabs.map((tab) => connect(tab)))
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome !== connected && !outcome.includes('"TerminalClosedError"')) {
      throw new Error(`${tabs[index]!.label}: connect failed: ${outcome}`)
    }
  }
  const statuses = await poll(
    'one tab keeps the host and the other is closed',
    () =>
      Promise.all(
        tabs.map(async (tab, index) =>
          outcomes[index] === connected && !(await state(tab)).closed
            ? 'alive'
            : 'closed'
        )
      ),
    (statuses) => statuses.filter((s) => s === 'alive').length === 1
  )
  return tabs[statuses.indexOf('alive')]!
}

type Scenario = {
  name: string
  server: 'dev' | 'preview'
  run(
    context: BrowserContext,
    server: RunningServer,
    relay: RunningRelay
  ): Promise<void>
}

/** 中継サーバに作るワークスペースの名前 (1 回の実行の中で重ならない) */
let workspaceCount = 0
function newWorkspaceName() {
  workspaceCount++
  return `check${workspaceCount}`
}

/** ワークスペースのパスワード (確認ではどのワークスペースも同じにする) */
const workspacePass = 'workspace-pass'

/** 外枠の開くフォームか作るフォームに入れて送る */
async function submitForm(
  tab: Tab,
  mode: 'open' | 'create',
  values: { serverUrl: string; serverPass: string; name: string }
) {
  const form = tab.page.locator(`form[data-form="${mode}"]`)
  await form.locator('input[name="serverUrl"]').fill(values.serverUrl)
  await form.locator('input[name="serverPass"]').fill(values.serverPass)
  await form.locator('input[name="name"]').fill(values.name)
  await form.locator('input[name="workspacePass"]').fill(workspacePass)
  await form.locator('button[type="submit"]').click()
}

/** 外枠のワークスペースの見出しが、その名前で、接続の状態が接続済みになるのを待つ */
async function waitConnected(tab: Tab, name: string) {
  await tab.page
    .locator('.workspace-header .connection[data-connection="connected"]')
    .waitFor({ timeout: timeoutMs })
  expectEqual(
    await tab.page.locator('.workspace-header .workspace-name').textContent(),
    name,
    `${tab.label}: workspace name`
  )
}

/** 外枠の見出しの名前とサーバの URL */
async function header(tab: Tab) {
  const header = tab.page.locator('.workspace-header')
  return {
    name: await header.locator('.workspace-name').textContent(),
    server: await header.locator('.workspace-server').textContent(),
  }
}

/** 今の URL の `#` から後 (符号化されたまま) */
function currentHash(tab: Tab) {
  return new URL(tab.page.url()).hash
}

/**
 * 別のコンテキスト (別の保存場所) の画面で、作るフォームから中継サーバにワークスペースを作る。
 * 作った画面のタブも、シナリオの終わりにエラーが出ていないことを確かめる
 */
async function createOnRelay(
  context: BrowserContext,
  server: RunningServer,
  serverUrl: string,
  serverPass: string
) {
  const browser = context.browser()
  if (!browser) {
    throw new Error('the context has no browser')
  }
  const creatorContext = await browser.newContext()
  try {
    const tab = await openTab(creatorContext, server.url, 'creator')
    const name = newWorkspaceName()
    await submitForm(tab, 'create', { serverUrl, serverPass, name })
    await waitConnected(tab, name)
    return name
  } finally {
    await creatorContext.close()
  }
}

/** 中継サーバにワークスペースを作り、新しいタブの `#/` の開くフォームから開いて、接続済みになるのを待つ */
async function openFromForm(
  context: BrowserContext,
  server: RunningServer,
  relay: RunningRelay,
  serverUrl = relay.url
) {
  const name = await createOnRelay(context, server, serverUrl, relay.pass)
  const tab = await openTab(
    context,
    new URL('/#/', server.url).toString(),
    'app'
  )
  await submitForm(tab, 'open', { serverUrl, serverPass: relay.pass, name })
  await waitConnected(tab, name)
  return { tab, name }
}

const scenarios: Scenario[] = [
  {
    name: '画面の側から使う (起動時に持続化を求める)',
    server: 'dev',
    async run(context, server, relay) {
      const { tab } = await openFromForm(context, server, relay)
      if (!tab.lines.some((line) => line.includes('persistent storage'))) {
        throw new Error('the result of persist() is not logged')
      }
      const workers = tab.page.workers().map((worker) => worker.url())
      if (!workers.some((url) => url.includes('/src/host.ts'))) {
        throw new Error(`no host worker: ${JSON.stringify(workers)}`)
      }
    },
  },
  {
    name: '画面から開く (再読み込みと、%2F を含むサーバの URL)',
    server: 'dev',
    async run(context, server, relay) {
      // パスを含むサーバの URL は、URL の <server> の中で / が %2F になる (中継サーバはパスによらず受ける)
      const serverUrl = `${relay.url}/relay/path`
      const { tab, name } = await openFromForm(
        context,
        server,
        relay,
        serverUrl
      )
      const hash = currentHash(tab)
      const segment = serverUrl.replace(/^ws:\/\//, '').replaceAll('/', '%2F')
      const prefix = `#/w/${segment}/${name}/message/timeline?q=`
      if (!hash.startsWith(prefix)) {
        throw new Error(
          `the URL after open: expected ${prefix}..., got ${hash}`
        )
      }
      const before = await header(tab)
      expectEqual(before, { name, server: serverUrl }, 'header after open')
      await tab.page.reload()
      await waitConnected(tab, name)
      expectEqual(currentHash(tab), hash, 'URL after reload')
      expectEqual(await header(tab), before, 'header after reload')
    },
  },
  {
    name: '再読み込みしても残る',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['beforeReload'])
      await tab.page.reload()
      await tab.page.waitForFunction('window.nomieCheck !== undefined')
      expectEqual(await connect(tab), connected, 'connect after reload')
      expectEqual(
        (await state(tab)).list,
        [{ id, status: 'opened' }],
        'list after reload'
      )
      expectEqual(
        await call(tab, 'readTags', id, ['beforeReload']),
        ['beforeReload'],
        'tags after reload'
      )
    },
  },
  {
    name: '並べて呼んだ operator',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const tags = Array.from({ length: 10 }, (_, i) => `parallel${i}`)
      const id = await openSampleWithTags(tab, tags)
      await tab.page.reload()
      await tab.page.waitForFunction('window.nomieCheck !== undefined')
      expectEqual(await connect(tab), connected, 'connect after reload')
      expectEqual(
        await call(tab, 'readTags', id, tags),
        tags,
        'tags after reload'
      )
    },
  },
  {
    name: '外すと OPFS から消える',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['beforeRemove'])
      // ディレクトリの名前は actorId (一覧の識別子とは別)。見本のワークスペースの 1 つだけがある
      const before = await call(tab, 'workspaceDirectories')
      if (!Array.isArray(before) || before.length !== 1) {
        throw new Error(`directories before remove: ${JSON.stringify(before)}`)
      }
      await call(tab, 'remove', id)
      expectEqual(
        await call(tab, 'workspaceDirectories'),
        [],
        'directories after remove'
      )
      await tab.page.reload()
      await tab.page.waitForFunction('window.nomieCheck !== undefined')
      expectEqual(await connect(tab), connected, 'connect after reload')
      expectEqual((await state(tab)).list, [], 'list after reload')
    },
  },
  {
    name: '形式の記録が違うワークスペース DB を開き直す',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['beforeRewrite'])
      await closeTab(tab)
      const rewriter = await openCheckPage(context, server, 'rewriter')
      await call(rewriter, 'rewriteFormat', 'workspace', 'log', 'operations')
      await closeTab(rewriter)
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'connect after rewrite')
      expectEqual(
        (await state(reopened)).list,
        [
          {
            id,
            status: 'failed',
            reason: {
              kind: 'formatChanged',
              owner: { kind: 'log', name: 'operations' },
            },
          },
        ],
        'list after rewrite'
      )
    },
  },
  {
    name: 'プラグインの形式の記録が違うワークスペース DB を開き直す',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['beforeRewrite'])
      await closeTab(tab)
      const rewriter = await openCheckPage(context, server, 'rewriter')
      await call(rewriter, 'rewriteFormat', 'workspace', 'plugin', 'tag')
      await closeTab(rewriter)
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'connect after rewrite')
      expectEqual(
        (await state(reopened)).list,
        [{ id, status: 'opened' }],
        'list after rewrite'
      )
      expectEqual(
        await call(reopened, 'readTags', id, ['beforeRewrite']),
        ['beforeRewrite'],
        'tags after rebuild'
      )
    },
  },
  {
    name: '1000 件の message を持つワークスペースの作り直しの時間',
    server: 'dev',
    async run(context, server) {
      const count = 1000
      const measureMs = 600_000
      /** つなぐ処理 (ワークスペースを開いて未適用のものを再試行し、作り直しもここで行う) の時間を測る */
      const timeConnect = async (tab: Tab) => {
        const start = Date.now()
        expectEqual(
          JSON.stringify(await callWithin(measureMs, tab, 'connect')),
          connected,
          `${tab.label}: connect`
        )
        return Date.now() - start
      }
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, [])
      const postStart = Date.now()
      // 1 回の呼び出しの待ちの上限に収まるように、100 件ずつ投稿する
      for (let from = 0; from < count; from += 100) {
        await call(tab, 'postMessages', id, from, 100)
      }
      const postMs = Date.now() - postStart
      await closeTab(tab)

      const plain = await openCheckPage(context, server, 'B')
      const plainMs = await timeConnect(plain)
      await closeTab(plain)

      const rewriter = await openCheckPage(context, server, 'rewriter')
      await call(rewriter, 'rewriteFormat', 'workspace', 'plugin', 'message')
      await closeTab(rewriter)
      const rebuilt = await openCheckPage(context, server, 'C')
      const rebuiltMs = await timeConnect(rebuilt)
      expectEqual(
        (await state(rebuilt)).list,
        [{ id, status: 'opened' }],
        'list after rewrite'
      )
      const read = (await call(rebuilt, 'timeTimeline', id, count)) as {
        count: number
        ms: number
      }
      expectEqual(read.count, count, 'messages after rebuild')
      console.log(
        `    message ${count} 件: 投稿 ${postMs} ms、作り直しの無いつなぐ処理 ${plainMs} ms、` +
          `作り直しを含むつなぐ処理 ${rebuiltMs} ms、その後の一覧の読み取り ${read.ms} ms`
      )
    },
  },
  {
    name: '形式の記録が違う端末 DB を開き直す',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      expectEqual(await connect(tab), connected, 'connect')
      await closeTab(tab)
      const rewriter = await openCheckPage(context, server, 'rewriter')
      await call(
        rewriter,
        'rewriteFormat',
        'terminal',
        'terminal',
        'registrations'
      )
      await closeTab(rewriter)
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(
        await call(reopened, 'connect'),
        {
          ok: false,
          name: 'TerminalSetupFailedError',
          message:
            "failed to set up the terminal: the format of terminal 'registrations' has changed",
          reason: {
            kind: 'formatChanged',
            owner: { kind: 'terminal', name: 'registrations' },
          },
        },
        'connect after rewrite'
      )
    },
  },
  {
    name: '後から開いたタブが引き継ぐ',
    server: 'dev',
    async run(context, server) {
      const a = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(a, ['fromA'])
      const b = await openCheckPage(context, server, 'B')
      expectEqual(await connect(b), connected, 'B: connect')
      expectEqual((await state(b)).list, [{ id, status: 'opened' }], 'B: list')
      expectEqual(
        await call(b, 'readTags', id, ['fromA']),
        ['fromA'],
        'B: tags'
      )
      await poll(
        'A is closed',
        async () => (await state(a)).closed,
        (closed) => closed
      )
      expectEqual(await call(a, 'handleClosed', id), true, 'A: handle closed')
    },
  },
  {
    name: '引き継がれたタブの要求',
    server: 'dev',
    async run(context, server) {
      const a = await openCheckPage(context, server, 'A')
      expectEqual(await connect(a), connected, 'A: connect')
      const b = await openCheckPage(context, server, 'B')
      expectEqual(await connect(b), connected, 'B: connect')
      await poll(
        'A is closed',
        async () => (await state(a)).closed,
        (closed) => closed
      )
      const before = await state(b)
      expectEqual(
        await call(a, 'tryOpenSample'),
        'TerminalClosedError',
        'A: open'
      )
      expectEqual(await state(b), before, 'B: state after A opened')
    },
  },
  {
    name: '2 つのタブをほぼ同時に開く',
    server: 'dev',
    async run(context, server) {
      const a = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(a, ['beforeRace'])
      const winner = await race(context, server)
      expectEqual(
        (await state(winner)).list,
        [{ id, status: 'opened' }],
        `${winner.label}: list`
      )
      expectEqual(
        await call(winner, 'readTags', id, ['beforeRace']),
        ['beforeRace'],
        `${winner.label}: tags`
      )
    },
  },
  {
    name: '空の origin で 2 つのタブをほぼ同時に開く',
    server: 'dev',
    async run(context, server) {
      const winner = await race(context, server)
      expectEqual((await state(winner)).list, [], `${winner.label}: list`)
    },
  },
  {
    name: 'ビルドした画面',
    server: 'preview',
    async run(context, server, relay) {
      await openFromForm(context, server, relay)
    },
  },
]

/** 何回も繰り返すシナリオ (2 つのタブの競合) */
const repeated = new Set([
  '2 つのタブをほぼ同時に開く',
  '空の origin で 2 つのタブをほぼ同時に開く',
])

async function runScenario(
  browser: Browser,
  server: RunningServer,
  relay: RunningRelay,
  scenario: Scenario,
  label: string
) {
  const context = await browser.newContext()
  openedTabs = []
  try {
    await scenario.run(context, server, relay)
    const errors = openedTabs.flatMap((tab) =>
      tab.errors.map((error) => `[${tab.label}] ${error}`)
    )
    if (errors.length) {
      throw new Error(`errors on the pages:\n${errors.join('\n')}`)
    }
    console.log(`ok   ${label}`)
    return true
  } catch (e) {
    console.log(`FAIL ${label}\n  ${e instanceof Error ? e.message : e}`)
    return false
  } finally {
    await context.close()
  }
}

const selected = scenarios.filter(
  (scenario) => !values.only || scenario.name.includes(values.only)
)
const browser = await launchBrowser()
const relay = await startRelay()
let failures = 0
try {
  for (const kind of ['dev', 'preview'] as const) {
    const targets = selected.filter((scenario) => scenario.server === kind)
    if (!targets.length) {
      continue
    }
    const server = await (kind === 'dev' ? startDevServer() : startPreview())
    try {
      for (const scenario of targets) {
        const times = repeated.has(scenario.name) ? repeat : 1
        for (let i = 1; i <= times; i++) {
          const label =
            times > 1 ? `${scenario.name} (${i}/${times})` : scenario.name
          if (!(await runScenario(browser, server, relay, scenario, label))) {
            failures++
          }
        }
      }
    } finally {
      await server.close()
    }
  }
} finally {
  await relay.close()
  await browser.close()
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exitCode = failures ? 1 : 0
