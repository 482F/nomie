/**
 * ブラウザでの確認 (openspec の web-host のシナリオ)。複数のタブを開くか読み込み直す必要があり、vitest の browser mode では書きにくいので、
 * 中継サーバ (pinipi/server を別のプロセスで)、dev サーバと、ビルドしたものの preview を立て、headless の chromium で確認用のページ (scripts/check-page) と画面を開いて確かめる。
 * `pnpm run check` には入らない。サンドボックスの外で走らせる (サンドボックスの中では chromium が起動しない)。
 *
 * 使い方 (nomie のルートで):
 *   node client-web/scripts/browser-check.ts [--only <シナリオの名前の一部>] [--repeat <回数>] [--verbose] [--screenshot <png のパス>]
 *
 * - シナリオと端末ごとに、新しいプロファイル (空の保存場所) でブラウザを起動する
 * - 2 つのタブの競合は `--repeat` 回 (既定 10) 繰り返す
 * - どれかが失敗するか、ページのエラーか console.error が出たら、終了コード 1
 */
import { mdiBookmark as mdiBookmarkPath } from '@mdi/js'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import type { BrowserContext, Dialog, Page } from 'playwright'
import {
  formatMessage,
  launchProfile,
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
    /** timeline の画面の場面で、投稿した後の画面の写真を保存するパス */
    screenshot: { type: 'string' },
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

/** シナリオの中で起動したプロファイル (シナリオが途中で落ちても、終わりにすべて閉じる) */
let openedProfiles: BrowserContext[] = []

/** 新しいプロファイル (別の保存場所、つまり別の端末) でブラウザを起動する */
async function openProfile() {
  const context = await launchProfile()
  openedProfiles.push(context)
  return context
}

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

/** 場面が起こした失敗のコンソールの出力を、エラーから除く。どれかが出ていなければ失敗にする */
function takeExpectedErrors(tab: Tab, expected: string[]) {
  for (const text of expected) {
    if (!tab.errors.some((error) => error.includes(text))) {
      throw new Error(`${tab.label}: no error '${text}'`)
    }
  }
  tab.errors = tab.errors.filter(
    (error) => !expected.some((text) => error.includes(text))
  )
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
 * 別のプロファイル (別の保存場所) の画面で、作るフォームから中継サーバにワークスペースを作る。
 * 作った画面のタブも、シナリオの終わりにエラーが出ていないことを確かめる
 */
async function createOnRelay(
  server: RunningServer,
  serverUrl: string,
  serverPass: string
) {
  const creatorContext = await openProfile()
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
  const name = await createOnRelay(server, serverUrl, relay.pass)
  const tab = await openTab(
    context,
    new URL('/#/', server.url).toString(),
    'app'
  )
  await submitForm(tab, 'open', { serverUrl, serverPass: relay.pass, name })
  await waitConnected(tab, name)
  return { tab, name }
}

/** timeline の一覧の配置。各件の `top` は一覧の要素の上端からの位置 (px) */
type TimelineLayout = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  items: { text: string; top: number }[]
}

/** ページの中で timeline の一覧の配置を JSON の文字列にする式 (一覧が無ければ null) */
const layoutExpression = `(() => {
  const list = document.querySelector('.timeline-list')
  if (!list) return null
  const top = list.getBoundingClientRect().top
  return JSON.stringify({
    scrollTop: list.scrollTop,
    scrollHeight: list.scrollHeight,
    clientHeight: list.clientHeight,
    items: [...list.querySelectorAll('[data-record-key]')].map((item) => ({
      text: item.querySelector('.text')?.textContent ?? '',
      top: item.getBoundingClientRect().top - top,
    })),
  })
})()`

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

async function timelineLayout(tab: Tab): Promise<TimelineLayout> {
  const json = await tab.page.evaluate(layoutExpression)
  const value: unknown = typeof json === 'string' ? JSON.parse(json) : json
  if (
    typeof value !== 'object' ||
    value === null ||
    !('scrollTop' in value) ||
    !isNumber(value.scrollTop) ||
    !('scrollHeight' in value) ||
    !isNumber(value.scrollHeight) ||
    !('clientHeight' in value) ||
    !isNumber(value.clientHeight) ||
    !('items' in value) ||
    !Array.isArray(value.items)
  ) {
    throw new Error(`${tab.label}: unexpected layout ${JSON.stringify(json)}`)
  }
  const items = value.items.map((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('text' in item) ||
      typeof item.text !== 'string' ||
      !('top' in item) ||
      !isNumber(item.top)
    ) {
      throw new Error(`${tab.label}: unexpected layout ${JSON.stringify(json)}`)
    }
    return { text: item.text, top: item.top }
  })
  return {
    scrollTop: value.scrollTop,
    scrollHeight: value.scrollHeight,
    clientHeight: value.clientHeight,
    items,
  }
}

/** 一覧が下端に合っているか (1 px の誤差を許す) */
function atBottom(layout: TimelineLayout) {
  return layout.scrollHeight - layout.scrollTop - layout.clientHeight <= 1
}

/** 本文が `text` の件の位置 (無ければ失敗) */
function topOf(layout: TimelineLayout, text: string) {
  const item = layout.items.find((entry) => entry.text === text)
  if (!item) {
    throw new Error(`no item '${text}' in the timeline`)
  }
  return item.top
}

/** 読んでいる件の位置が `before` から動いていないことを確かめる (1 px の誤差を許す) */
function expectSameTop(
  layout: TimelineLayout,
  text: string,
  before: number,
  what: string
) {
  const after = topOf(layout, text)
  if (Math.abs(after - before) > 1) {
    throw new Error(`${what}: '${text}' moved from ${before} to ${after}`)
  }
}

/** 一覧のスクロールの位置を変える (scroll のイベントが出る) */
async function scrollTimeline(tab: Tab, scrollTop: number) {
  await tab.page.evaluate(
    `document.querySelector('.timeline-list').scrollTop = ${scrollTop}`
  )
}

/** 一覧の配置が `done` になるのを待つ */
function pollLayout(
  tab: Tab,
  what: string,
  done: (layout: TimelineLayout) => boolean
) {
  return poll(what, () => timelineLayout(tab), done)
}

/** 本文の並び */
function texts(layout: TimelineLayout) {
  return layout.items.map((item) => item.text)
}

/** `message ${from}` から `message ${to}` までの本文 (両端を含む) */
function messageTexts(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => `message ${from + i}`)
}

/** 画面の URL (hash の route) の引数 `at` (無ければ null) */
function atOf(url: string) {
  const hash = new URL(url).hash
  const index = hash.indexOf('?')
  return index < 0 ? null : new URLSearchParams(hash.slice(index + 1)).get('at')
}

/** 画面の URL (hash の route) の引数 `at` を `at` にした URL */
function withAt(url: string, at: string) {
  const parsed = new URL(url)
  const index = parsed.hash.indexOf('?')
  const path = index < 0 ? parsed.hash : parsed.hash.slice(0, index)
  const query = new URLSearchParams(
    index < 0 ? '' : parsed.hash.slice(index + 1)
  )
  query.set('at', at)
  parsed.hash = `${path}?${query.toString()}`
  return parsed.toString()
}

/** 画面の URL (hash の route) の UI プラグインと画面を `screen` (`<ui>/<screen>`) に、引数を `query` にした URL */
function withScreen(
  url: string,
  screen: string,
  query: Record<string, string>
) {
  const parsed = new URL(url)
  const path = parsed.hash.split('?')[0]!.split('/')
  parsed.hash = `${[...path.slice(0, -2), screen].join('/')}?${new URLSearchParams(query).toString()}`
  return parsed.toString()
}

/** 位置が `expected` から 1 px 以内であることを確かめる */
function expectNear(actual: number, expected: number, what: string) {
  if (Math.abs(actual - expected) > 1) {
    throw new Error(`${what}: ${actual} is not near ${expected}`)
  }
}

/**
 * 別のプロファイル (別の保存場所、つまり別の端末) の確認用のページで、中継サーバのワークスペースを開く。
 * 画面の外から投稿・編集・削除を届けるのに使う
 */
async function openOtherTerminal(
  server: RunningServer,
  relay: RunningRelay,
  name: string
) {
  const otherContext = await openProfile()
  const tab = await openCheckPage(otherContext, server, 'other')
  expectEqual(await connect(tab), connected, 'other: connect')
  const id = await callString(
    tab,
    'openOnRelay',
    relay.url,
    relay.pass,
    name,
    workspacePass
  )
  return { tab, id, close: () => otherContext.close() }
}

/** client-web が解決した vue・vue-router の版 (写しをビルドした版として、確かめ用の写しの manifest の builtWith に書く) */
const resolvedVersions = Object.fromEntries(
  ['vue', 'vue-router'].map((name) => [
    name,
    (
      createRequire(import.meta.url)(`${name}/package.json`) as {
        version: string
      }
    ).version,
  ])
)

/** 確かめ用のユーザーのプラグインの写し (ビルドしたものの替わりに手で書いた入口。core はテーブルを 1 つ持ち、ui は件数と style の付いた要素を描く) */
const samplePlugin = {
  'nomie-plugin.json': JSON.stringify({
    name: 'f482.sample',
    version: '1',
    apiVersion: 2,
    core: 'core.js',
    ui: 'ui.js',
    style: 'ui.css',
    builtWith: resolvedVersions,
  }),
  'core.js': `
import { definePlugin, createTableDef } from '@nomie/plugin-api'
const items = createTableDef('f482__items', ({ string }) => ({ url: { type: string(), notNull: true } }), { primaryKey: ['url'] })
export const sample = definePlugin()
  .name('f482.sample')
  .table({ items })
  .schema(({ string }) => ({ add: { version: 1, body: { url: string() } } }))
  .repository({
    read: ({ store }) => ({ urls: async () => (await store.table(items).select\`ORDER BY url\`).map((row) => row.url) }),
    write: ({ store }) => ({ save: (url) => store.table(items).saveAll([{ url }]) }),
  })
  .consumer(({ repo }) => ({ add: async (_meta, body) => { await repo.save(body.url) } }))
  .operation(() => ({ add: (url) => [{ url }] }))
  .core(({ repo }) => ({ getUrls: () => repo.urls() }))
  .define()
export const plugins = [sample]
`,
  // ui は core の入口を import できない (入口ごとにビルドする) ので、同じ定義を書く
  'ui.js': `
import { defineUi } from '@nomie/ui-api'
import { definePlugin, createTableDef } from '@nomie/plugin-api'
import { defineComponent, h } from 'vue'
const items = createTableDef('f482__items', ({ string }) => ({ url: { type: string(), notNull: true } }), { primaryKey: ['url'] })
const sample = definePlugin()
  .name('f482.sample')
  .table({ items })
  .schema(({ string }) => ({ add: { version: 1, body: { url: string() } } }))
  .repository({ read: () => ({}), write: () => ({}) })
  .consumer(() => ({ add: async () => {} }))
  .operation(() => ({ add: (url) => [{ url }] }))
  .core(() => ({ getUrls: () => [] }))
  .define()
const ui = defineUi().name('f482.sample').plugins({ sample }).screens({ list: { params: [] } }).define()
const List = defineComponent({
  setup() {
    const state = ui.useWatch(async ({ sample }) => (await sample.core.getUrls()).length)
    return () => h('p', { class: 'f482-sample-count' }, state.value.status === 'ready' ? 'urls: ' + state.value.value : state.value.status)
  },
})
export const uiPlugins = [ui.implement({ list: List })]
`,
  'ui.css': '.f482-sample-count { color: rgb(1, 2, 3); }',
}

/**
 * ユーザーのプラグインの写しを、プラグインの画面でフォルダから取り込み、つながないワークスペースに足して、再読み込みしてから UI プラグインの画面を開く
 * (本体の Worker とページの blob: の module、共有のモジュール、ビルドしたものの CSP を確かめる。change user-plugins の tasks の 0.1・0.2・3.7)
 */
/**
 * nomie の中でビルドする、確かめ用のソース (samplePlugin と同じプラグイン。SFC の scoped の style と、集めない node_modules と、@mdi/js のアイコンを含む)。
 * manifest の builtWith はビルドが nomie の版で書き直す
 */
const sampleSource = {
  'public/nomie-plugin.json': JSON.stringify({
    ...(JSON.parse(samplePlugin['nomie-plugin.json']) as object),
    builtWith: { vue: '0.0.1' },
  }),
  'src/core.ts': samplePlugin['core.js'],
  'src/ui-decl.ts': `
import { defineUi } from '@nomie/ui-api'
import { sample } from './core'
export const ui = defineUi().name('f482.sample').plugins({ sample }).screens({ list: { params: [] } }).define()
`,
  'src/ui.ts': `
import { ui } from './ui-decl'
import List from './List.vue'
export const uiPlugins = [ui.implement({ list: List })]
`,
  'src/List.vue': `<script setup lang="ts">
import { mdiBookmark } from '@mdi/js'
import { UiIcon } from '@nomie/ui-api'
import { ui } from './ui-decl'
const state = ui.useWatch(async ({ sample }) => (await sample.core.getUrls()).length)
</script>

<template>
  <p class="f482-sample-count"><UiIcon :path="mdiBookmark" label="sample" />{{ state.status === 'ready' ? 'urls: ' + state.value : state.status }}</p>
</template>

<style scoped>
.f482-sample-count { color: rgb(1, 2, 3); }
</style>
`,
  'node_modules/vue/index.js': 'throw new Error("must not be read")',
}

/**
 * ユーザーのプラグインの写しを、プラグインの画面でフォルダから取り込み (`source` ならソースを nomie の中でビルドして)、
 * つながないワークスペースに足して、再読み込みしてから UI プラグインの画面を開く
 * (本体の Worker とページの blob: の module、共有のモジュール、ビルドしたものの CSP、esbuild-wasm を確かめる。change user-plugins の tasks の 0.1・0.2・3.7)
 */
async function useUserPlugin(
  context: BrowserContext,
  server: RunningServer,
  from: 'built' | 'source' = 'built'
) {
  const folder = await mkdtemp(join(tmpdir(), 'nomie-plugin-'))
  try {
    const files: Record<string, string> =
      from === 'built' ? samplePlugin : sampleSource
    for (const [name, text] of Object.entries(files)) {
      await mkdir(dirname(join(folder, name)), { recursive: true })
      await writeFile(join(folder, name), text)
    }
    const tab = await openTab(context, `${server.url}#/plugins`, 'plugins')
    const { page } = tab
    await page.getByText('写しはまだありません').waitFor({ timeout: timeoutMs })
    // 0 番目は「フォルダから取り込む」、1 番目は「ソースのフォルダから作る」
    await page
      .locator('.ui-folder-picker input[type="file"]')
      .nth(from === 'built' ? 0 : 1)
      .setInputFiles(folder)
    await page
      .getByText('f482.sample を取り込みました')
      .waitFor({ timeout: timeoutMs })

    await page.goto(`${server.url}#/`)
    const form = page.locator('form[data-form="local"]')
    await form.locator('input[name="name"]').fill('try')
    await form.getByRole('button', { name: '作って開く' }).click()
    await page.waitForURL(/#\/w\/~/, { timeout: timeoutMs })
    const segment = currentHash(tab).split('/')[2]

    await page.goto(`${server.url}#/plugins`)
    await page.getByRole('button', { name: '使う' }).click()
    await page.getByText('次の起動で足す').waitFor({ timeout: timeoutMs })
    await page.getByRole('button', { name: '再読み込み' }).click()
    await page.getByText('使用中').waitFor({ timeout: timeoutMs })

    await page.goto(`${server.url}#/w/${segment}/try/f482.sample/list`)
    const count = page.locator('.f482-sample-count')
    await count.getByText('urls: 0').waitFor({ timeout: timeoutMs })
    expectEqual(
      // 式は文字列で渡す (このファイルは DOM の型を持たない)
      await page.evaluate(
        "getComputedStyle(document.querySelector('.f482-sample-count')).color"
      ),
      'rgb(1, 2, 3)',
      'the style of the copy'
    )
    if (from === 'source') {
      // nomie の持つ @mdi/js から、使うアイコンだけが写しに入る (change plugin-shared-libs。dev の ?raw とビルドしたものの chunk)
      expectEqual(
        await page.evaluate(
          "document.querySelector('.f482-sample-count svg[aria-label=\"sample\"] path').getAttribute('d')"
        ),
        mdiBookmarkPath,
        'the icon of the copy'
      )
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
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
      const prefix = `#/w/${segment}/${name}/chat/timeline?q=`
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
    name: '接続の設定を変える (拒否された後と、別の URL。再読み込みしても残る)',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const tab = await openTab(
        context,
        new URL('/#/', server.url).toString(),
        'app'
      )
      await submitForm(tab, 'open', {
        serverUrl: relay.url,
        serverPass: 'wrong',
        name,
      })
      await tab.page
        .locator('.workspace-header .connection[data-connection="failed"]')
        .waitFor({ timeout: timeoutMs })

      /** 一覧の項目のフォームで変え、フォームが閉じるのを待つ (パスワードは、渡したときだけ入れる) */
      const change = async (serverUrl: string, serverPass?: string) => {
        await tab.page.goto(new URL('/#/', server.url).toString())
        await tab.page.locator('.edit-connection').click()
        const form = tab.page.locator('form.connection-form')
        await form.locator('input[name="serverUrl"]').fill(serverUrl)
        if (serverPass !== undefined) {
          await form.locator('input[name="serverPass"]').fill(serverPass)
        }
        await form.locator('button[type="submit"]').click()
        await form.waitFor({ state: 'detached', timeout: timeoutMs })
        await tab.page
          .locator('.entry-status[data-status="connected"]')
          .waitFor({ timeout: timeoutMs })
      }
      await change(relay.url, relay.pass)
      const moved = `${relay.url}/moved`
      await change(moved)

      await tab.page.reload()
      await tab.page
        .locator('.entry-status[data-status="connected"]')
        .waitFor({ timeout: timeoutMs })
      expectEqual(
        await tab.page.locator('.entry-server').textContent(),
        moved,
        'server URL after reload'
      )
      await tab.page.locator('a.entry-name').click()
      await waitConnected(tab, name)
      expectEqual(
        await header(tab),
        { name, server: moved },
        'header after reload'
      )
    },
  },
  {
    name: 'つながないワークスペースを後からサーバに作ってつなぐ (控えた URL と、別の端末)',
    server: 'dev',
    async run(context, server, relay) {
      const name = `local-${crypto.randomUUID()}`
      // A: 確認用のページでつながないワークスペースを作ってタグを保存する
      const check = await openCheckPage(context, server, 'A-check')
      expectEqual(await connect(check), connected, 'A: connect')
      const id = await callString(check, 'openLocal', name)
      await call(check, 'saveTags', id, ['before-connect'])
      await closeTab(check)
      // A: 画面で、その項目の URL を控えてから、一覧でサーバに作ってつなぐ
      const saved = `#/w/~${id}/${name}/chat/timeline`
      const tab = await openTab(
        context,
        new URL(`/${saved}`, server.url).toString(),
        'A'
      )
      expectEqual(
        await tab.page
          .locator('.workspace-header .workspace-server')
          .textContent(),
        'サーバにつながない',
        'header before connecting'
      )
      await tab.page.goto(new URL('/#/', server.url).toString())
      await tab.page.locator('button.connect-local').click()
      const form = tab.page.locator('form.connect-local-form')
      await form.locator('input[name="serverUrl"]').fill(relay.url)
      await form.locator('input[name="serverPass"]').fill(relay.pass)
      await form.locator('input[name="workspacePass"]').fill(workspacePass)
      await form.locator('button[type="submit"]').click()
      await form.waitFor({ state: 'detached', timeout: timeoutMs })
      await tab.page
        .locator('.entry-status[data-status="connected"]')
        .waitFor({ timeout: timeoutMs })
      // 控えた URL は、今の URL に置き換わる
      await tab.page.goto(new URL(`/${saved}`, server.url).toString())
      await waitConnected(tab, name)
      const segment = relay.url.replace(/^ws:\/\//, '')
      expectEqual(
        currentHash(tab).startsWith(`#/w/${segment}/${name}/chat/timeline`),
        true,
        `URL after connecting: ${currentHash(tab)}`
      )
      expectEqual(
        await header(tab),
        { name, server: relay.url },
        'header after connecting'
      )
      // B: 別の端末で同じワークスペースを開くと、つなぐ前のタグが届く
      const b = await openCheckPage(await openProfile(), server, 'B')
      expectEqual(await connect(b), connected, 'B: connect')
      const idOfB = await callString(
        b,
        'openOnRelay',
        relay.url,
        relay.pass,
        name,
        workspacePass
      )
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const tags = await call(b, 'readTags', idOfB, ['before-connect'])
        if (JSON.stringify(tags) === JSON.stringify(['before-connect'])) {
          break
        }
        if (Date.now() > deadline) {
          throw new Error(`B: the tag did not arrive: ${JSON.stringify(tags)}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    },
  },
  {
    name: '再読み込みしても残る',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['before-reload'])
      await tab.page.reload()
      await tab.page.waitForFunction('window.nomieCheck !== undefined')
      expectEqual(await connect(tab), connected, 'connect after reload')
      expectEqual(
        (await state(tab)).list,
        [{ id, status: 'opened' }],
        'list after reload'
      )
      expectEqual(
        await call(tab, 'readTags', id, ['before-reload']),
        ['before-reload'],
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
      const id = await openSampleWithTags(tab, ['before-remove'])
      // フォルダの名前は一覧の識別子。見本のワークスペースの 1 つだけがある
      expectEqual(
        await call(tab, 'workspaceDirectories'),
        [id],
        'directories before remove'
      )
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
    name: '中身を入れる・別の端末が番号で取り寄せる・再読み込みして読む・外すと消える',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const open = async (tab: Tab) => {
        expectEqual(await connect(tab), connected, `${tab.label}: connect`)
        return callString(
          tab,
          'openOnRelay',
          relay.url,
          relay.pass,
          name,
          workspacePass
        )
      }
      const a = await openCheckPage(context, server, 'A')
      const id = await open(a)
      const size = 3 * 1024 ** 2 + 5
      const blob = await callString(a, 'importContent', id, size, 1)
      const b = await openCheckPage(await openProfile(), server, 'B')
      const idOfB = await open(b)
      expectEqual(
        await call(b, 'opensContent', idOfB, blob, size, 1),
        true,
        'B: the content fetched from A'
      )
      // B は、A が閉じていても、再読み込みしても、手元の分を読める
      await closeTab(a)
      await b.page.reload()
      await b.page.waitForFunction('window.nomieCheck !== undefined')
      expectEqual(await connect(b), connected, 'B: connect after reload')
      expectEqual(
        await call(b, 'opensContent', idOfB, blob, size, 1),
        true,
        'B: the content after reload'
      )
      await call(b, 'remove', idOfB)
      expectEqual(
        await call(b, 'workspaceDirectories'),
        [],
        'B: directories after remove'
      )
    },
  },
  {
    name: '外す途中で残った中身の DB は、次の用意で消える',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['kept'])
      const before = await call(tab, 'workspaceDirectories')
      await closeTab(tab)
      const leaver = await openCheckPage(context, server, 'leaver')
      await call(leaver, 'leaveOrphanBlobs', 'orphan')
      await closeTab(leaver)
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'connect')
      expectEqual(
        await call(reopened, 'workspaceDirectories'),
        before,
        'directories after the next setup'
      )
      expectEqual(
        await call(reopened, 'readTags', id, ['kept']),
        ['kept'],
        'tags of the remaining workspace'
      )
    },
  },
  {
    name: '中身の DB を捨てている間に引き継がれても、端末固有の DB が残る',
    server: 'dev',
    async run(context, server) {
      const first = await openCheckPage(context, server, 'first')
      const id = await openSampleWithTags(first, [])
      // 中身の DB が作られるのを待つ
      await call(first, 'importContent', id, 4, 1)
      await closeTab(first)
      const writer = await openCheckPage(context, server, 'writer')
      const registration = await call(writer, 'readRegistration')
      await closeTab(writer)
      const a = await openCheckPage(context, server, 'A')
      expectEqual(await connect(a), connected, 'A: connect')
      await call(a, 'startDiscarding', id)
      await poll(
        'A discarded',
        () => call(a, 'discarded'),
        (count) => 3 <= Number(count)
      )
      const b = await openCheckPage(context, server, 'B')
      expectEqual(await connect(b), connected, 'B: connect')
      await closeTab(a)
      await closeTab(b)
      const reader = await openCheckPage(context, server, 'reader')
      // 開くときに足すビルトインの名前 (user) で、開くプラグインの名前の一覧は伸びる。actorId と端末の印が変わらないことを見る
      const actorOf = (rows: unknown) =>
        (rows as { actorId: string; deviceMark: string }[]).map(
          ({ actorId, deviceMark }) => ({ actorId, deviceMark })
        )
      expectEqual(
        actorOf(await call(reader, 'readRegistration')),
        actorOf(registration),
        'registration after the takeover'
      )
    },
  },
  {
    name: '保存領域が尽きても投稿できる',
    server: 'dev',
    async run(context, server) {
      const mib = 1024 ** 2
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['before-full'])
      const kept = await callString(tab, 'importContent', id, 2 * mib, 1)
      const cdp = await context.newCDPSession(tab.page)
      const setQuota = async (extra: number) => {
        const usage = Number(await call(tab, 'storageUsage'))
        await cdp.send('Storage.overrideQuotaForOrigin', {
          origin: new URL(server.url).origin,
          quotaSize: usage + extra,
        })
      }
      // 空きより大きいものは、書き始める前に断る
      await setQuota(10 * mib)
      await call(tab, 'startImport', id, 20 * mib, 2)
      expectEqual(
        await call(tab, 'importOutcome'),
        'StorageFullError',
        'import larger than the free space'
      )
      // 入れている途中で、保存領域が尽きる
      await setQuota(500 * mib)
      await call(tab, 'startImport', id, 300 * mib, 3)
      await tab.page.waitForFunction('8e6 < window.nomieCheck.importedBytes()')
      await setQuota(0)
      const outcome = await call(tab, 'importOutcome')
      if (outcome === null) {
        throw new Error('the import succeeded without the space')
      }
      // 予備の場所を放し、書きかけを消したので、投稿も、残っている中身を読むこともできる
      await call(tab, 'postMessages', id, 0, 20)
      expectEqual(
        await call(tab, 'opensContent', id, kept, 2 * mib, 1),
        true,
        'the content imported before'
      )
      const children = await call(tab, 'nomieDirectory')
      expectEqual(children, ['workspaces'], 'the reserve file is released')
      takeExpectedErrors(tab, ['failed to write a blob', 'QuotaExceededError'])
    },
  },
  {
    name: '形式の記録が違うワークスペース DB を開き直す',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['before-rewrite'])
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
      const id = await openSampleWithTags(tab, ['before-rewrite'])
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
        await call(reopened, 'readTags', id, ['before-rewrite']),
        ['before-rewrite'],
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
    name: '形式の記録が違う端末固有の DB のフォルダは、登録を読めない項目になる',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['before-rewrite'])
      await closeTab(tab)
      const rewriter = await openCheckPage(context, server, 'rewriter')
      await call(rewriter, 'rewriteFormat', 'local', 'local', 'registration')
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
              owner: { kind: 'local', name: 'registration' },
            },
          },
        ],
        'list after rewrite'
      )
    },
  },
  {
    name: 'ブラウザ版の端末の印は unknown で、再読み込みしても actorId は変わらない',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['device-mark'])
      await closeTab(tab)
      const reader = await openCheckPage(context, server, 'reader')
      const [before] = (await call(reader, 'readRegistration')) as {
        actorId: string
        deviceMark: string
      }[]
      await closeTab(reader)
      expectEqual(before?.deviceMark, 'unknown', 'device mark')
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'connect after reload')
      expectEqual(
        (await state(reopened)).list.map(({ status }) => status),
        ['opened'],
        'list after reload'
      )
      expectEqual(
        (await state(reopened)).list.map((entry) => entry.id),
        [id],
        'id after reload'
      )
      await closeTab(reopened)
      const rereader = await openCheckPage(context, server, 'rereader')
      const [after] = (await call(rereader, 'readRegistration')) as {
        actorId: string
        deviceMark: string
      }[]
      expectEqual(
        { actorId: after?.actorId, deviceMark: after?.deviceMark },
        { actorId: before?.actorId, deviceMark: before?.deviceMark },
        'registration after reload'
      )
    },
  },
  {
    name: 'message を読み込んでいない登録に、ビルトインのプラグインを足して開く',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      expectEqual(await connect(tab), connected, 'A: connect')
      const id = await callString(tab, 'openSampleTagOnly')
      await closeTab(tab)
      const reader = await openCheckPage(context, server, 'reader')
      const [before] = (await call(reader, 'readRegistration')) as {
        plugins: string[]
      }[]
      await closeTab(reader)
      expectEqual(before?.plugins, ['tag'], 'plugins before reload')
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'B: connect')
      expectEqual(
        (await state(reopened)).list.map(({ status }) => status),
        ['opened'],
        'list after reload'
      )
      await call(reopened, 'postMessages', id, 0, 1)
      const read = (await call(reopened, 'timeTimeline', id, 10)) as {
        count: number
      }
      expectEqual(read.count, 1, 'messages after adding')
      await closeTab(reopened)
      const rereader = await openCheckPage(context, server, 'rereader')
      const [after] = (await call(rereader, 'readRegistration')) as {
        plugins: string[]
      }[]
      expectEqual(
        [...(after?.plugins ?? [])].sort(),
        ['message', 'tag', 'user'],
        'plugins after reload'
      )
    },
  },
  {
    name: '前の版のフォルダ (端末固有の DB が無い) は、名前の無い項目になって外せる',
    server: 'dev',
    async run(context, server) {
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, ['legacy'])
      await closeTab(tab)
      const deleter = await openCheckPage(context, server, 'deleter')
      await call(deleter, 'deleteLocalDb')
      await closeTab(deleter)
      const reopened = await openCheckPage(context, server, 'B')
      expectEqual(await connect(reopened), connected, 'connect')
      expectEqual(
        (await state(reopened)).list,
        [{ id, status: 'failed', reason: { kind: 'localMissing' } }],
        'list with the legacy folder'
      )
      await call(reopened, 'remove', id)
      expectEqual(
        await call(reopened, 'workspaceDirectories'),
        [],
        'directories after remove'
      )
    },
  },
  {
    name: '後から開いたタブが引き継ぐ',
    server: 'dev',
    async run(context, server) {
      const a = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(a, ['from-a'])
      const b = await openCheckPage(context, server, 'B')
      expectEqual(await connect(b), connected, 'B: connect')
      expectEqual((await state(b)).list, [{ id, status: 'opened' }], 'B: list')
      expectEqual(
        await call(b, 'readTags', id, ['from-a']),
        ['from-a'],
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
      const id = await openSampleWithTags(a, ['before-race'])
      const winner = await race(context, server)
      expectEqual(
        (await state(winner)).list,
        [{ id, status: 'opened' }],
        `${winner.label}: list`
      )
      expectEqual(
        await call(winner, 'readTags', id, ['before-race']),
        ['before-race'],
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
    name: 'timeline の画面 (スクロール・新着・投稿)',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const other = await openOtherTerminal(server, relay, name)
      try {
        await call(other.tab, 'postMessages', other.id, 0, 60)

        // 60 件のワークスペースを開くと、最新の 50 件を描いて下端に合う
        const tab = await openTab(
          context,
          new URL('/#/', server.url).toString(),
          'app'
        )
        await submitForm(tab, 'open', {
          serverUrl: relay.url,
          serverPass: relay.pass,
          name,
        })
        await waitConnected(tab, name)
        const opened = await pollLayout(
          tab,
          'the latest 50 at the bottom',
          (layout) =>
            texts(layout).join() === messageTexts(10, 59).join() &&
            atBottom(layout)
        )
        if (opened.scrollHeight <= opened.clientHeight) {
          throw new Error('the list does not overflow; the scenes need it')
        }

        // 上端まで戻ると古い件を読み足し、上端にあった件は同じ位置に残る
        await scrollTimeline(tab, 0)
        const topBefore = topOf(await timelineLayout(tab), 'message 10')
        const older = await pollLayout(
          tab,
          'older messages',
          (layout) => layout.items.length === 60
        )
        expectEqual(texts(older), messageTexts(0, 59), 'texts after older')
        await tab.page.locator('.loading-older').waitFor({ state: 'detached' })
        const settled = await timelineLayout(tab)
        expectSameTop(settled, 'message 10', topBefore, 'load older')

        // 途中を読んでいる間の新着は末尾に足さずに数え、読んでいる件は動かない
        await scrollTimeline(
          tab,
          topOf(settled, 'message 30') + settled.scrollTop
        )
        const reading = await timelineLayout(tab)
        const readingTop = topOf(reading, 'message 30')
        await call(other.tab, 'postMessages', other.id, 60, 3)
        await tab.page
          .locator('.new-messages', { hasText: '新着 3 件' })
          .waitFor({ timeout: timeoutMs })
        const afterNew = await timelineLayout(tab)
        expectEqual(texts(afterNew), messageTexts(0, 59), 'texts after new')
        expectSameTop(afterNew, 'message 30', readingTop, 'new messages')

        // 読んでいる件より上の編集 (高さが変わる) と削除が届いても、読んでいる件は動かない
        const longText = Array.from(
          { length: 8 },
          (_, i) => `edited line ${i}`
        ).join('\n')
        await call(other.tab, 'editMessage', other.id, 'message 25', longText)
        await call(other.tab, 'deleteMessage', other.id, 'message 20')
        const changed = await pollLayout(
          tab,
          'the edit and the delete',
          (layout) =>
            texts(layout).includes(longText) &&
            !texts(layout).includes('message 20')
        )
        expectSameTop(changed, 'message 30', readingTop, 'edit and delete')

        // 新着の表示を押すと最新に戻り、下端に合う
        await tab.page.locator('.new-messages').click()
        await pollLayout(
          tab,
          'back to the latest',
          (layout) =>
            texts(layout).at(-1) === 'message 62' &&
            layout.items.length === 50 &&
            atBottom(layout)
        )
        await tab.page.locator('.new-messages').waitFor({ state: 'detached' })

        // ログインすると投稿欄が出る
        await tab.page.locator('.workspace-header .login').click()
        const dialog = tab.page.locator('.login-dialog')
        await dialog.locator('input[name="userHandle"]').fill('alice')
        await dialog.locator('input[name="displayName"]').fill('Alice')
        await dialog.locator('button[type="submit"]').click()
        const textarea = tab.page.locator('.post-form textarea')
        await textarea.waitFor({ timeout: timeoutMs })

        // 変換中の Ctrl+Enter (isComposing) では送らない。IME は headless で動かせないので、変換中のキーの出来事を作って送る
        await textarea.fill('typed in the browser')
        await textarea.dispatchEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          isComposing: true,
        })
        await new Promise((resolve) => setTimeout(resolve, 500))
        expectEqual(
          texts(await timelineLayout(tab)).at(-1),
          'message 62',
          'no post while composing'
        )
        expectEqual(
          await textarea.inputValue(),
          'typed in the browser',
          'text while composing'
        )

        // タグの欄の Enter で確定すると、表示名のチップが並ぶ (空白は名前ではハイフン、表示名ではそのまま)
        const tagInput = tab.page.locator('.post-form input[name="tag"]')
        await tagInput.fill('#Browser Tag')
        await tagInput.press('Enter')
        await tab.page
          .locator('.post-form .post-tag', { hasText: '#Browser Tag' })
          .waitFor({ timeout: timeoutMs })
        expectEqual(await tagInput.inputValue(), '', 'tag input after commit')
        // 変換中の Enter (isComposing) では確定しない
        await tagInput.fill('later')
        await tagInput.dispatchEvent('keydown', {
          key: 'Enter',
          isComposing: true,
        })
        await new Promise((resolve) => setTimeout(resolve, 300))
        expectEqual(
          await tab.page.locator('.post-form .post-tag-name').allTextContents(),
          ['#Browser Tag'],
          'tags while composing'
        )

        // Ctrl+Enter で送ると、打ちかけのタグも付けて、投稿が末尾に出て下端に合い、投稿欄が空になる
        await textarea.press('Control+Enter')
        await pollLayout(
          tab,
          'the post at the bottom',
          (layout) =>
            texts(layout).at(-1) === 'typed in the browser' && atBottom(layout)
        )
        expectEqual(await textarea.inputValue(), '', 'text after post')
        expectEqual(await tagInput.inputValue(), '', 'tag input after post')
        expectEqual(
          await tab.page.locator('.post-form .post-tag').count(),
          0,
          'tags after post'
        )
        // 件のタグは名前の順に #表示名 で出る
        const posted = tab.page
          .locator('.timeline-list [data-record-key]')
          .filter({ hasText: 'typed in the browser' })
        await posted
          .locator('.tag', { hasText: '#later' })
          .waitFor({ timeout: timeoutMs })
        expectEqual(
          await posted
            .locator('.tag')
            .evaluateAll((items) =>
              items.map((item) => [
                item.getAttribute('data-tag-name'),
                item.textContent?.trim(),
              ])
            ),
          [
            ['browser-tag', '#Browser Tag'],
            ['later', '#later'],
          ],
          'tags of the post'
        )

        // タグの欄に打つと、手元のタグの候補が欄の上に出て、↓ と Enter で選ぶと表示名で並ぶ。form は送らない (change tag-completion)
        await tagInput.fill('brow')
        const postOptions = tab.page.locator('.post-form [role="option"]')
        await postOptions
          .filter({ hasText: '#Browser Tag' })
          .waitFor({ timeout: timeoutMs })
        const inputBox = await tagInput.boundingBox()
        const listBox = await tab.page
          .locator('.post-form [role="listbox"]')
          .boundingBox()
        if (!inputBox || !listBox || inputBox.y < listBox.y + listBox.height) {
          throw new Error('the tag suggestions are not above the tag input')
        }
        await tagInput.press('ArrowDown')
        await tagInput.press('Enter')
        await tab.page
          .locator('.post-form .post-tag', { hasText: '#Browser Tag' })
          .waitFor({ timeout: timeoutMs })
        expectEqual(await tagInput.inputValue(), '', 'tag input after choosing')
        expectEqual(await textarea.inputValue(), '', 'no post by choosing')
        await tab.page
          .locator(
            '.post-form .post-tag button[aria-label="#Browser Tag を外す"]'
          )
          .click()
        if (values.screenshot) {
          await tab.page.screenshot({ path: values.screenshot })
        }

        // 50 件では一覧が埋まらない高さで開き直すと、50 件ずつ増やして (ここでは 100 件に増やして尽きる) 下端に合う
        await tab.page.setViewportSize({ width: 1280, height: 8000 })
        await tab.page.reload()
        await waitConnected(tab, name)
        const all = [
          ...messageTexts(0, 19),
          ...messageTexts(21, 24),
          longText,
          ...messageTexts(26, 62),
          'typed in the browser',
        ]
        await pollLayout(
          tab,
          'grown to all messages at the bottom',
          (layout) => texts(layout).join() === all.join() && atBottom(layout)
        )
      } finally {
        await other.close()
      }
    },
  },
  {
    name: '検索 (検索欄・タグを押す・戻る・再読み込み・語)',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const other = await openOtherTerminal(server, relay, name)
      try {
        // 60 件にタグ a、続く 5 件にはタグなし
        await call(other.tab, 'postMessages', other.id, 0, 60, ['a'])
        await call(other.tab, 'postMessages', other.id, 60, 5)
        const tab = await openTab(
          context,
          new URL('/#/', server.url).toString(),
          'app'
        )
        await submitForm(tab, 'open', {
          serverUrl: relay.url,
          serverPass: relay.pass,
          name,
        })
        await waitConnected(tab, name)
        const isMessageList = (layout: TimelineLayout) =>
          texts(layout).join() === messageTexts(15, 64).join() &&
          atBottom(layout)
        const isTagged = (layout: TimelineLayout) =>
          texts(layout).join() === messageTexts(10, 59).join() &&
          atBottom(layout)
        await pollLayout(tab, 'the message list', isMessageList)

        // 検索欄に打って Enter を押すと、タグの付いた件だけの最新の 50 件を描く
        const box = tab.page.locator('.search-box input')
        expectEqual(await box.inputValue(), '@type:messages', 'initial query')
        await box.fill('＃a')
        await box.press('Enter')
        await pollLayout(tab, 'searched by the box', isTagged)

        // 上端で読み足し (上端にあった message 10 は動かない)、離れている間は一致する新着だけを数える
        await scrollTimeline(tab, 0)
        await pollLayout(
          tab,
          'older results',
          (layout) => texts(layout).join() === messageTexts(0, 59).join()
        )
        await call(other.tab, 'postMessages', other.id, 65, 1)
        await call(other.tab, 'postMessages', other.id, 66, 2, ['a'])
        await tab.page
          .locator('.new-messages', { hasText: '新着 2 件' })
          .waitFor({ timeout: timeoutMs })

        // 再読み込みしても同じ検索と読んでいる位置で開く
        await poll(
          'the reading position in the url',
          () => Promise.resolve(tab.page.url()),
          (url) => url.includes('at=messages/')
        )
        await tab.page.reload()
        await waitConnected(tab, name)
        const reopened = await pollLayout(
          tab,
          'the same position',
          (layout) =>
            texts(layout)[0] === 'message 0' &&
            Math.abs(topOf(layout, 'message 10')) <= 1
        )
        if (texts(reopened).includes('message 60')) {
          throw new Error('a message without the tag is shown')
        }
        expectEqual(await box.inputValue(), '＃a', 'query after reload')

        // 検索欄の caret の語が # で始まると候補が出て、選ぶと語を置き換える。検索はしない (change tag-completion)
        const urlBeforeCompletion = tab.page.url()
        await box.fill('＃a #')
        const searchOption = tab.page.locator('.search-box [role="option"]', {
          hasText: '#a',
        })
        await searchOption.waitFor({ timeout: timeoutMs })
        // 一覧が開いているときの Esc は一覧を閉じるだけで、search の欄を空にしない
        await box.press('Escape')
        await searchOption.waitFor({ state: 'hidden', timeout: timeoutMs })
        expectEqual(await box.inputValue(), '＃a #', 'query after escape')
        // ↓ で開き直して選ぶ
        await box.press('ArrowDown')
        await box.press('Enter')
        await poll(
          'the completed query',
          () => box.inputValue(),
          (value) => value === '＃a #a '
        )
        expectEqual(tab.page.url(), urlBeforeCompletion, 'url after completion')
        await box.fill('＃a')

        // 戻ると message の一覧に戻る (読んでいる位置は履歴を増やさない)
        await tab.page.goBack()
        await pollLayout(
          tab,
          'back to the message list',
          (layout) => texts(layout).at(-1) === 'message 67' && atBottom(layout)
        )
        expectEqual(
          await box.inputValue(),
          '@type:messages',
          'query after back'
        )

        // 件のタグを押すと、そのタグの検索を開く
        await tab.page.locator('.timeline-list .tag-link').last().click()
        await pollLayout(
          tab,
          'searched by the tag',
          (layout) =>
            texts(layout).at(-1) === 'message 67' &&
            !texts(layout).includes('message 65')
        )
        expectEqual(await box.inputValue(), '#a', 'query of the tag')

        // 語で本文を引く (3 文字以上は全文索引で、囲んだ語は空白を含む並び)
        await box.fill('"message 6"')
        await box.press('Enter')
        await pollLayout(
          tab,
          'searched by a word',
          (layout) =>
            texts(layout).join() ===
            ['message 6', ...messageTexts(60, 67)].join()
        )
        // 3 文字に満たない語が 3 つ以上なら時間がかかりうることを知らせ、結果は描く (短い語は区切って集める)
        await box.fill('m s 7')
        await box.press('Enter')
        await pollLayout(
          tab,
          'searched by short words',
          (layout) =>
            texts(layout).join() ===
            [7, 17, 27, 37, 47, 57, 67].map((i) => `message ${i}`).join()
        )
        expectEqual(
          await tab.page.locator('.query-slow').textContent(),
          '短い言葉が多いので、検索に時間がかかることがあります',
          'the warning of short words'
        )

        // 読めない文字列は理由を出し、一覧を描かない
        await box.fill('#a (')
        await box.press('Enter')
        await tab.page.locator('.query-error').waitFor({ timeout: timeoutMs })
        expectEqual(
          await tab.page.locator('.timeline-list').count(),
          0,
          'lists while the query cannot be read'
        )
      } finally {
        await other.close()
      }
    },
  },
  {
    name: 'timeline の at (その件の位置で開く・読んでいる位置を URL に書く)',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const other = await openOtherTerminal(server, relay, name)
      try {
        await call(other.tab, 'postMessages', other.id, 0, 200)
        const idOf = (text: string) =>
          callString(other.tab, 'messageId', other.id, text)
        const tab = await openTab(
          context,
          new URL('/#/', server.url).toString(),
          'app'
        )
        await submitForm(tab, 'open', {
          serverUrl: relay.url,
          serverPass: relay.pass,
          name,
        })
        await waitConnected(tab, name)
        await pollLayout(
          tab,
          'the latest 50',
          (layout) => texts(layout).join() === messageTexts(150, 199).join()
        )
        const latestUrl = tab.page.url()
        expectEqual(atOf(latestUrl), null, 'at while following')

        // 100 件目を at にすると、その前後の 25 件を描き、その件を一覧の上端に置いて印を付ける (下端には合わさない)
        const id100 = await idOf('message 100')
        await tab.page.goto(withAt(latestUrl, `messages/${id100}`))
        const around = await pollLayout(
          tab,
          'around message 100',
          (layout) => texts(layout).join() === messageTexts(75, 125).join()
        )
        expectNear(topOf(around, 'message 100'), 0, 'top of message 100')
        if (atBottom(around)) {
          throw new Error('at: the list is at the bottom')
        }
        expectEqual(
          await tab.page
            .locator('.timeline-list [data-highlighted] .text')
            .textContent(),
          'message 100',
          'highlighted'
        )
        await tab.page
          .locator('.new-messages', { hasText: '新着 74 件' })
          .waitFor({ timeout: timeoutMs })
        // 置いた直後の scroll の知らせで、読み足しも追従も起きず、at も替わらない
        await new Promise((resolve) => setTimeout(resolve, 800))
        const still = await timelineLayout(tab)
        expectEqual(texts(still), messageTexts(75, 125), 'texts after placing')
        expectNear(topOf(still, 'message 100'), 0, 'message 100 after placing')
        expectEqual(atOf(tab.page.url()), `messages/${id100}`, 'at placed')

        // 下へ少しスクロールして止めると、上端の件を at に書く (履歴は増やさない)
        const historyLength = await tab.page.evaluate('history.length')
        await scrollTimeline(
          tab,
          still.scrollTop + topOf(still, 'message 110') + 5
        )
        const id110 = await idOf('message 110')
        await poll(
          'at of message 110',
          () => Promise.resolve(atOf(tab.page.url())),
          (at) => at === `messages/${id110}`
        )
        expectEqual(
          await tab.page.evaluate('history.length'),
          historyLength,
          'history length after writing at'
        )

        // 読み込み直すと、書いた at の件が上端に来る (開き直すたびにずれない)
        await tab.page.reload()
        await waitConnected(tab, name)
        const reloaded = await pollLayout(
          tab,
          'reopened at message 110',
          (layout) => texts(layout).join() === messageTexts(85, 135).join()
        )
        expectNear(topOf(reloaded, 'message 110'), 0, 'message 110 reloaded')
        await new Promise((resolve) => setTimeout(resolve, 800))
        expectEqual(atOf(tab.page.url()), `messages/${id110}`, 'at reloaded')

        // 作成時刻を押して note の画面に移り、戻ると移る前の位置で開く
        await tab.page
          .locator('.timeline-list [data-record-key]')
          .filter({ hasText: 'message 112' })
          .locator('.record-link')
          .click()
        await tab.page.locator('.note').waitFor({ timeout: timeoutMs })
        await tab.page.goBack()
        const back = await pollLayout(
          tab,
          'back at message 110',
          (layout) => texts(layout).join() === messageTexts(85, 135).join()
        )
        expectNear(topOf(back, 'message 110'), 0, 'message 110 after back')

        // 削除した件の at では、その位置で開いて知らせを出す
        await call(other.tab, 'deleteMessage', other.id, 'message 110')
        // 削除が届いてから開く (届く前に開くと、その件があるので知らせは出ない)
        await pollLayout(
          tab,
          'the delete arrived',
          (layout) => !texts(layout).includes('message 110')
        )
        // 読み込み直しでは、画面が書いた at に頼ることになる。戻ったときのスクロールが止まったとみなされる前に削除が届くと、
        // at は上端に来た次の件に替わる (仕様どおり) ので、削除した件の at の URL を渡して開く
        await tab.page.goto('about:blank')
        await tab.page.goto(withAt(latestUrl, `messages/${id110}`))
        await waitConnected(tab, name)
        const deleted = await pollLayout(
          tab,
          'around deleted 110',
          (layout) =>
            texts(layout).join() ===
            [...messageTexts(85, 109), ...messageTexts(111, 135)].join()
        )
        expectNear(topOf(deleted, 'message 111'), 0, 'message 111 at the top')
        await tab.page
          .locator('.anchor-missing')
          .waitFor({ timeout: timeoutMs })

        // 下端まで行くと、後の件が 50 件以上なら読み足し、50 件未満なら追従に戻って at を外す
        for (let i = 0; i < 10 && atOf(tab.page.url()) !== null; i++) {
          const layout = await timelineLayout(tab)
          await scrollTimeline(tab, layout.scrollHeight)
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
        const followed = await pollLayout(
          tab,
          'following again',
          (layout) => texts(layout).at(-1) === 'message 199' && atBottom(layout)
        )
        expectEqual(texts(followed).length, 50, 'items when following again')
        expectEqual(atOf(tab.page.url()), null, 'at after following')

        // 一覧が埋まらない高さで後の件の少ない件を開くと、追従に戻る
        await tab.page.setViewportSize({ width: 1280, height: 8000 })
        const id190 = await idOf('message 190')
        await tab.page.goto(withAt(tab.page.url(), `messages/${id190}`))
        await pollLayout(
          tab,
          'following from a short list',
          (layout) => texts(layout).at(-1) === 'message 199' && atBottom(layout)
        )
        await poll(
          'at removed',
          () => Promise.resolve(atOf(tab.page.url())),
          (at) => at === null
        )
      } finally {
        await other.close()
      }
    },
  },
  {
    name: 'note の画面 (編集・競合をまとめる・未保存で離れる・タグの付け外し)',
    server: 'dev',
    async run(context, server, relay) {
      const name = await createOnRelay(server, relay.url, relay.pass)
      const other = await openOtherTerminal(server, relay, name)
      try {
        await call(other.tab, 'postMessages', other.id, 0, 3)
        const idOf = (text: string) =>
          callString(other.tab, 'messageId', other.id, text)
        const tab = await openTab(
          context,
          new URL('/#/', server.url).toString(),
          'app'
        )
        await submitForm(tab, 'open', {
          serverUrl: relay.url,
          serverPass: relay.pass,
          name,
        })
        await waitConnected(tab, name)
        await pollLayout(
          tab,
          'the timeline',
          (layout) => layout.items.length === 3
        )
        const timelineUrl = tab.page.url()
        const noteUrl = (id: string) =>
          withScreen(timelineUrl, 'note/view', { id })
        const shown = tab.page.locator('.note-message > .text')
        const editor = tab.page.locator('.note-editor textarea')

        // 編集して保存する
        const idA = await idOf('message 0')
        await tab.page.goto(noteUrl(idA))
        await tab.page.locator('.note .edit').click()
        await editor.fill('edited in the browser')
        await tab.page.locator('.note .save').click()
        await shown
          .filter({ hasText: 'edited in the browser' })
          .waitFor({ timeout: timeoutMs })
        await tab.page.locator('.note .edited').waitFor({ timeout: timeoutMs })

        // 同じ bases の 2 つの edit で作った競合を、印を消してまとめる
        await call(
          other.tab,
          'conflictMessage',
          other.id,
          'message 1',
          'left',
          'right'
        )
        const idB = await idOf('left').catch(() => idOf('right'))
        await tab.page.goto(noteUrl(idB))
        await tab.page.locator('.note .merge').click({ timeout: timeoutMs })
        expectEqual(
          (await editor.inputValue()).split('\n').length,
          5,
          'lines of the proposal'
        )
        await tab.page.locator('.markers-left').waitFor({ timeout: timeoutMs })
        expectEqual(
          await tab.page.locator('.note .save').isDisabled(),
          true,
          'save with markers'
        )
        await editor.fill('right')
        await tab.page.locator('.note .save').click()
        await tab.page
          .locator('.note .conflicted')
          .waitFor({ state: 'detached', timeout: timeoutMs })
        expectEqual(await shown.textContent(), 'right', 'merged text')

        // 変えたまま別の画面に移ろうとすると確かめ、やめれば編集欄が残る
        await tab.page.locator('.note .edit').click()
        await editor.fill('unsaved')
        const dismissed: string[] = []
        const dismiss = (dialog: Dialog) => {
          dismissed.push(dialog.type())
          void dialog.dismiss()
        }
        tab.page.on('dialog', dismiss)
        // dialog の知らせは click が返った後に届くことがあるので、数を待つ
        const dialogsReach = (count: number) =>
          poll(
            `${count} dialogs`,
            () => Promise.resolve(dismissed.length),
            (length) => length >= count
          )
        await tab.page.locator('.in-conversation').click()
        await dialogsReach(1)
        await tab.page
          .locator('.shell-nav a', { hasText: 'ワークスペースの一覧' })
          .click()
        await dialogsReach(2)
        expectEqual(dismissed, ['confirm', 'confirm'], 'dialogs on leaving')
        expectEqual(tab.page.url(), noteUrl(idB), 'url after staying')
        expectEqual(await editor.inputValue(), 'unsaved', 'text after staying')

        // URL を件 A に直し、確かめでやめると、URL は件 B に戻る
        await tab.page.evaluate(
          `location.hash = ${JSON.stringify(new URL(noteUrl(idA)).hash)}`
        )
        await poll(
          'url back to B',
          () => Promise.resolve(tab.page.url()),
          (url) => url === noteUrl(idB)
        )
        await dialogsReach(3)
        expectEqual(
          await editor.inputValue(),
          'unsaved',
          'text after the address bar'
        )
        tab.page.off('dialog', dismiss)

        // ログインすると、本文の編集の途中でもタグを付け外しできる (保存を待たない)
        await tab.page.locator('.workspace-header .login').click()
        const login = tab.page.locator('.login-dialog')
        await login.locator('input[name="userHandle"]').fill('alice')
        await login.locator('input[name="displayName"]').fill('Alice')
        await login.locator('button[type="submit"]').click()
        const tagInput = tab.page.locator('.note .tag-adder input')
        await tagInput.fill('Later')
        await tagInput.press('Enter')
        const later = tab.page.locator('.note .tag[data-tag-name="later"]')
        await later.waitFor({ timeout: timeoutMs })
        expectEqual(
          await later.locator('.tag-link').textContent(),
          '#Later',
          'added tag'
        )
        await later.getByRole('button', { name: '#Later を外す' }).click()
        await later.waitFor({ state: 'detached', timeout: timeoutMs })
        expectEqual(await editor.inputValue(), 'unsaved', 'text after tagging')

        // ページを閉じようとすると、beforeunload の確かめが出る
        const beforeUnload = new Promise<string>((resolve) =>
          tab.page.once('dialog', (dialog) => {
            resolve(dialog.type())
            void dialog.dismiss()
          })
        )
        await tab.page.close({ runBeforeUnload: true })
        expectEqual(
          await Promise.race([
            beforeUnload,
            new Promise((resolve) => setTimeout(resolve, timeoutMs, 'none')),
          ]),
          'beforeunload',
          'dialog on closing'
        )
        // やめたのでページは開いたまま。もう一度 close すると playwright が返らないので、コンテキストを閉じるときに閉じる
      } finally {
        await other.close()
      }
    },
  },
  {
    name: '1000 件の message の timeline の読み直しの時間',
    server: 'dev',
    async run(context, server) {
      const count = 1000
      const rounds = 5
      const tab = await openCheckPage(context, server, 'A')
      const id = await openSampleWithTags(tab, [])
      // どの件にもタグを 2 つ付ける (読み直しはタグの組も読む)
      const tagNames = ['todo', 'work']
      for (let from = 0; from < count; from += 100) {
        await call(tab, 'postMessages', id, from, 100, tagNames)
      }
      // message の一覧と、すべての件に付いたタグの検索
      for (const q of ['@type:messages', '#todo']) {
        const result = (await callWithin(
          120_000,
          tab,
          'timeTimelineReads',
          id,
          q,
          rounds
        )) as {
          latest: { count: number; tags: number; ms: number[] }
          range: { count: number; tags: number; ms: number[] }
        }
        expectEqual(result.latest.count, 51, 'latest count')
        expectEqual(result.range.count, 500, 'range count')
        expectEqual(result.latest.tags, 51 * tagNames.length, 'latest tags')
        expectEqual(result.range.tags, 500 * tagNames.length, 'range tags')
        console.log(
          `    message ${count} 件 (タグ ${tagNames.length} つずつ、本文とタグも読む) の ${q}: 最新の 51 件 ${result.latest.ms.join(', ')} ms、` +
            `500 件の範囲 ${result.range.ms.join(', ')} ms (${rounds} 回)`
        )
      }
    },
  },
  {
    name: 'ユーザーのプラグイン (dev)',
    server: 'dev',
    async run(context, server) {
      await useUserPlugin(context, server)
    },
  },
  {
    name: 'ユーザーのプラグインを nomie の中でビルドする (dev)',
    server: 'dev',
    async run(context, server) {
      await useUserPlugin(context, server, 'source')
    },
  },
  {
    name: 'ビルドした画面',
    server: 'preview',
    async run(context, server, relay) {
      await openFromForm(context, server, relay)
    },
  },
  {
    name: 'ユーザーのプラグイン (ビルドした画面と CSP)',
    server: 'preview',
    async run(context, server) {
      await useUserPlugin(context, server)
    },
  },
  {
    name: 'ユーザーのプラグインを nomie の中でビルドする (ビルドした画面と CSP)',
    server: 'preview',
    async run(context, server) {
      await useUserPlugin(context, server, 'source')
    },
  },
]

/** 何回も繰り返すシナリオ (2 つのタブの競合) */
const repeated = new Set([
  '2 つのタブをほぼ同時に開く',
  '空の origin で 2 つのタブをほぼ同時に開く',
])

async function runScenario(
  server: RunningServer,
  relay: RunningRelay,
  scenario: Scenario,
  label: string
) {
  openedTabs = []
  openedProfiles = []
  const context = await openProfile()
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
    await Promise.all(openedProfiles.map((profile) => profile.close()))
  }
}

const selected = scenarios.filter(
  (scenario) => !values.only || scenario.name.includes(values.only)
)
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
          if (!(await runScenario(server, relay, scenario, label))) {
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
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exitCode = failures ? 1 : 0
