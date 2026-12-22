/**
 * ブラウザでの確認用のページ (scripts/browser-check.ts が開き、`window.nomieCheck` の関数を呼ぶ)。
 * 画面の側の端末の層を操作する関数と、本体を通さずに DB と OPFS を直接見る・書き換える関数を持つ。
 * 本体の Worker は、`connect` を呼ぶか `?connect` で開いたときにだけ作る (DB を直接書き換えるときに、本体に DB を開かせない)。
 * 画面ではないので、eslint の例外で sql-store と本体の側の一部 (DB を store にする関数と形式の記録の表) を import する
 */
import { openSqliteWasm } from '@my/util/sql-store/sqlite-wasm.ts'
import { tableFormatsTableDef } from '@nomie/client-core/internal-tables.ts'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { parseQuery, toSearchTree } from '@nomie/client-core/query-language.ts'
import type {
  ConnectedTerminal,
  SearchRecord,
  WorkspaceHandle,
} from '@nomie/client-core/terminal-channel/connect.ts'
import { openSqlStore } from '@nomie/client-core/workspace.ts'

const sample = {
  server: { url: 'ws://localhost:25891', pass: 'asdf' },
  workspace: { name: 'browser-check', pass: 'browser-check' },
}
const sampleDefs = { tag: tagPluginDef, message: messagePluginDef }

/** つなぐ処理の結果 (JSON の値にして返す) */
type ConnectOutcome =
  | { ok: true }
  | { ok: false; name: string; message: string; reason?: unknown }

let connecting: Promise<ConnectOutcome> | undefined
let terminal: ConnectedTerminal | undefined
/** 開いたハンドル (端末の層が閉じて一覧から除いた後も、閉じたかを見るために覚えておく) */
const openedHandles = new Map<string, WorkspaceHandle>()

/** 画面の側の端末の層につなぐ (本体の Worker を作る)。2 回目からは 1 回目の結果を返す */
function connect(): Promise<ConnectOutcome> {
  connecting ??= import('../../src/terminal.ts')
    .then((module) => module.terminal)
    .then(
      (connected): ConnectOutcome => {
        terminal = connected
        return { ok: true }
      },
      (e: unknown): ConnectOutcome => {
        const error = e instanceof Error ? e : new Error(String(e))
        return {
          ok: false,
          name: error.name,
          message: error.message,
          ...('reason' in error ? { reason: error.reason } : {}),
        }
      }
    )
  return connecting
}

function connected() {
  if (!terminal) {
    throw new Error('not connected')
  }
  return terminal
}

/** このページの `openSample`・`openOnRelay` が開いたハンドル */
function openedHandle(id: string) {
  const handle = openedHandles.get(id)
  if (!handle) {
    throw new Error(`the workspace ${id} was not opened on this page`)
  }
  return handle
}

/** 画面の側の端末の層の状態 */
function state() {
  return {
    closed: connected().isClosed(),
    list: connected()
      .list()
      .map((entry) =>
        entry.status === 'opened'
          ? { id: entry.id, status: entry.status }
          : { id: entry.id, status: entry.status, reason: entry.reason }
      ),
  }
}

/** 見本のワークスペースの公開面 (開いた項目のハンドルから引く) */
function samplePlugins(id: string) {
  const selected = connected().get(id)?.select(sampleDefs)
  if (!selected) {
    throw new Error(`the workspace ${id} is not opened`)
  }
  return selected.plugins
}

function sampleTag(id: string) {
  return samplePlugins(id).tag
}

/** 本文が `text` の削除されていない message (無ければ失敗) */
async function findMessage(id: string, text: string) {
  const { message } = samplePlugins(id)
  const all = await message.core.getTimeline({ limit: 100_000 })
  const view = all.find((row) => row.text === text)
  if (!view) {
    throw new Error(`no message '${text}' in ${id}`)
  }
  return view
}

/** 失敗の名前を返す (成功なら null) */
async function errorName(run: () => Promise<unknown>) {
  try {
    await run()
    return null
  } catch (e) {
    return e instanceof Error ? e.name : String(e)
  }
}

/** OPFS のディレクトリの子の名前 (無ければ null) */
async function listOpfs(path: readonly string[]) {
  let directory = await navigator.storage.getDirectory()
  for (const name of path) {
    try {
      directory = await directory.getDirectoryHandle(name)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') {
        return null
      }
      throw e
    }
  }
  const names: string[] = []
  for await (const name of directory.keys()) {
    names.push(name)
  }
  return names.sort()
}

/** 形式の記録に、今の形式に無い項目を足す (違う値にする) */
function markChanged<Format extends {}>(format: Format) {
  return { ...format, changedByBrowserCheck: true }
}

const nomieCheck = {
  connect,
  state,
  /** 見本のワークスペースを開き、識別子を返す */
  async openSample() {
    const { handle } = await connected().open(sample, sampleDefs)
    openedHandles.set(handle.id, handle)
    return handle.id
  },
  /** 見本のワークスペースを開き、失敗の名前を返す (開ければ null) */
  tryOpenSample: () => errorName(() => connected().open(sample, sampleDefs)),
  /** タグを、それぞれの結果を待たずに続けて保存してから、すべてを待つ */
  async saveTags(id: string, names: string[]) {
    const tag = sampleTag(id)
    await Promise.all(names.map((name) => tag.operator.saveTag(name, 'gray')))
  },
  /** message を `from` 番から `count` 件、1 件ずつ結果を待って投稿する。`tagNames` のタグを (名前を表示名にして) どの件にも付ける */
  async postMessages(
    id: string,
    from: number,
    count: number,
    tagNames: string[] = []
  ) {
    const { message } = samplePlugins(id)
    const tags = tagNames.map((name) => ({ name, displayName: name }))
    for (let i = from; i < from + count; i++) {
      await message.operator.post(`message ${i}`, tags)
    }
  },
  /** 中継サーバのワークスペースを、見本と同じプラグインで開き、識別子を返す (画面とは別の端末から投稿するのに使う) */
  async openOnRelay(
    serverUrl: string,
    serverPass: string,
    name: string,
    workspacePass: string
  ) {
    const { handle } = await connected().open(
      {
        server: { url: serverUrl, pass: serverPass },
        workspace: { name, pass: workspacePass },
      },
      sampleDefs
    )
    openedHandles.set(handle.id, handle)
    return handle.id
  },
  /** 本文が `text` の message を、表示している版を元にして `newText` に編集する */
  async editMessage(id: string, text: string, newText: string) {
    const { message } = samplePlugins(id)
    const view = await findMessage(id, text)
    await message.operator.edit(view.id, view.heads, newText)
  },
  /** 本文が `text` の削除されていない message の ID */
  async messageId(id: string, text: string) {
    return (await findMessage(id, text)).id
  },
  /** 本文が `text` の message を、表示している版を元にして `first` と `second` に 1 回ずつ編集する (同じ bases の 2 つの版で競合させる) */
  async conflictMessage(
    id: string,
    text: string,
    first: string,
    second: string
  ) {
    const { message } = samplePlugins(id)
    const view = await findMessage(id, text)
    await message.operator.edit(view.id, view.heads, first)
    await message.operator.edit(view.id, view.heads, second)
  },
  /** 本文が `text` の message を削除する */
  async deleteMessage(id: string, text: string) {
    const { message } = samplePlugins(id)
    const view = await findMessage(id, text)
    await message.operator.delete(view.id)
  },
  /**
   * timeline の画面が、`q` の検索で読み直すのと同じ読み方の時間 (ミリ秒) を `rounds` 回ずつ測る:
   * 最新の 51 件 (追従の 50 件と、より古い件があるかの 1 件) と、読み足しで広げた 500 件の範囲
   * (上限を超えたかを見るための 1 件を足して 501 件までと、古い件の有無と、新着の数)。
   * 画面と同じく、読んだ件の本文とタグもまとめて読む (`tags` はそのタグの組の数)
   */
  async timeTimelineReads(id: string, q: string, rounds: number) {
    const { message, tag } = samplePlugins(id)
    const { search } = openedHandle(id)
    const parsed = parseQuery(q)
    if (!parsed.succeeded) {
      throw new Error(`cannot parse ${q}`)
    }
    const { tree } = toSearchTree(parsed.query)
    const { records: all } = await search(tree, { limit: 100_000 })
    // 新しい順に並んでいる
    const to = all.at(-750)
    const from = all.at(-251)
    if (!from || !to) {
      throw new Error(`too few messages: ${all.length}`)
    }
    const measure = async (read: () => Promise<SearchRecord[]>) => {
      const ms: number[] = []
      let count = 0
      let tags = 0
      for (let i = 0; i < rounds; i++) {
        const start = performance.now()
        const ids = (await read()).map((record) => record.id)
        const [views, found] = await Promise.all([
          message.core.getMessages(
            ids.map((recordId) => messages.columns.id.as(recordId))
          ),
          tag.core.getTagsByRecordIds(ids),
        ])
        ms.push(Math.round(performance.now() - start))
        count = views.length
        tags = found.length
      }
      return { count, tags, ms }
    }
    return {
      latest: await measure(
        async () => (await search(tree, { limit: 51 })).records
      ),
      range: await measure(async () => {
        const [{ records }] = await Promise.all([
          search(tree, { from, to, limit: 501, take: 'oldest' }),
          search(tree, { before: from, limit: 1 }),
          search(tree, { after: to, limit: 100, take: 'oldest' }),
        ])
        return records
      }),
    }
  },
  /** 公開面の core で message の一覧を `limit` 件まで読み、件数と、呼んでから返るまでの時間 (ミリ秒) を返す */
  async timeTimeline(id: string, limit: number) {
    const { message } = samplePlugins(id)
    const start = performance.now()
    const timeline = await message.core.getTimeline({ limit })
    return { count: timeline.length, ms: Math.round(performance.now() - start) }
  },
  /** core で読めたタグの名前 */
  async readTags(id: string, names: string[]) {
    const tag = sampleTag(id)
    const found = await Promise.all(
      names.map((name) => tag.core.getTagByName(name))
    )
    return found.flatMap((row) => (row ? [row.name] : []))
  },
  /** このページの `openSample` が開いたハンドルが閉じたか */
  handleClosed(id: string) {
    return openedHandle(id).getConnection().status === 'closed'
  },
  remove: (id: string) => connected().remove(id),
  /** OPFS の `/nomie/workspaces` の子の名前 (無ければ null) */
  workspaceDirectories: () => listOpfs(['nomie', 'workspaces']),
  /**
   * 本体を通さずに DB を開き (閉じられるまで待つ)、持ち主の形式の記録を今の形式と違う値に書き換える。
   * ワークスペース DB は、OPFS にただ 1 つあるものを使う
   */
  async rewriteFormat(
    db: 'terminal' | 'workspace',
    kind: string,
    name: string
  ) {
    let directory = '/nomie/terminal'
    if (db === 'workspace') {
      const ids = (await listOpfs(['nomie', 'workspaces'])) ?? []
      if (ids.length !== 1) {
        throw new Error(`expected one workspace DB, found ${ids.length}`)
      }
      directory = `/nomie/workspaces/${ids[0]}`
    }
    const store = await openSqlStore(
      await openSqliteWasm(
        { type: 'opfs', directory, mode: 'open' },
        { ifOpen: 'wait' }
      )
    )
    try {
      const table = store.table(tableFormatsTableDef)
      const [record] =
        await table.select`WHERE kind = ${kind} AND name = ${name}`
      if (!record) {
        throw new Error(`no format record of ${kind} '${name}'`)
      }
      await table.saveAll([
        {
          ...record,
          format: markChanged(record.format),
        },
      ])
    } finally {
      await store.close()
    }
  },
}

declare global {
  interface Window {
    nomieCheck: typeof nomieCheck
  }
}
window.nomieCheck = nomieCheck
if (new URLSearchParams(location.search).has('connect')) {
  void connect()
}
