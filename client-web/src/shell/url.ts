import { isSameWorkspaceName } from '@nomie/client-core/workspace-key.ts'
import type { LocationQueryRaw, RouteLocationRaw } from 'vue-router'
import type { RecordType } from './record-types.ts'

/*
 * 画面の URL (architecture.md の「ルーティングと URL」)。部品は URL を文字列で組み立てず、ここの関数が返す route の名前と params を使う
 * (文字列の符号化は vue-router に任せる。eslint が、このファイルと router.ts の外で `/w/` で始まる文字列を禁じる)。
 * `#/w/<server>/<ws>/<UI プラグイン>/<画面>`: `<server>` はサーバの URL から scheme を落とした文字列、`<ws>` はワークスペースの名前
 */

/** route の名前 */
export const routeNames = {
  home: 'home',
  screen: 'screen',
  record: 'record',
  notFound: 'notFound',
} as const

/** ワークスペースの中の画面 (UI プラグインと画面の名前と query) */
export type ScreenTarget = {
  ui: string
  screen: string
  query?: LocationQueryRaw
}

/** 一覧の項目のうち、URL に使うもの。登録を読めない項目は、どちらも null */
type EntryAddress = { serverUrl: string | null; workspaceName: string | null }

/** サーバの URL と名前のある項目 (登録を読めた項目) */
export type Addressed<Entry> = Entry & {
  serverUrl: string
  workspaceName: string
}

/** サーバの URL と名前のある項目か (登録を読めない項目は、URL にも探す対象にもならない) */
export function isAddressed<Entry extends EntryAddress>(
  entry: Entry
): entry is Addressed<Entry> {
  return entry.serverUrl !== null && entry.workspaceName !== null
}

/** サーバの URL から scheme (`^[a-z][a-z0-9+.-]*://`) を落とした区間。scheme が無ければそのまま */
export function serverSegment(serverUrl: string): string {
  return serverUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
}

/** サーバの URL として送れない理由 (scheme の後が空)。送れるなら null。接続の設定を入れるフォームが使う */
export function serverUrlProblem(serverUrl: string): string | null {
  return serverSegment(serverUrl) === ''
    ? 'サーバの URL を入れてください'
    : null
}

/** 区間からサーバの URL を作る (開いていない画面の開くフォームの初期値) */
export function serverUrlOfSegment(segment: string): string {
  return `wss://${segment}`
}

/** 一覧 */
export function homeLocation(): RouteLocationRaw {
  return { name: routeNames.home }
}

/** サーバの区間とワークスペースの名前の、画面の route */
export function screenLocation(
  server: string,
  ws: string,
  target: ScreenTarget
): RouteLocationRaw {
  return {
    name: routeNames.screen,
    params: { server, ws, ui: target.ui, screen: target.screen },
    query: target.query ?? {},
  }
}

/**
 * サーバの区間とワークスペースの名前の、1 件へのリンク `r/<type>/<id>` の route (type は record のテーブル定義の名前)。
 * 外枠の router が、type ごとの画面の表 (shell/ui-plugins.ts の `recordScreens`) の行き先に置き換える
 */
export function recordLocation(
  server: string,
  ws: string,
  type: RecordType,
  id: string
): RouteLocationRaw {
  return { name: routeNames.record, params: { server, ws, type, id } }
}

/** 項目の画面の route (既定の画面は shell/ui-plugins.ts の `defaultScreen`。url.ts は UI プラグインを import しない) */
export function workspaceLocation(
  entry: { serverUrl: string; workspaceName: string },
  target: ScreenTarget
): RouteLocationRaw {
  return screenLocation(
    serverSegment(entry.serverUrl),
    entry.workspaceName,
    target
  )
}

/** 項目に画面への link を置けるか (登録を読めた項目で、サーバの区間と名前がともに空でない。空の区間は URL にできない) */
export function canLink<Entry extends EntryAddress>(
  entry: Entry
): entry is Addressed<Entry> {
  return (
    isAddressed(entry) &&
    serverSegment(entry.serverUrl) !== '' &&
    entry.workspaceName !== ''
  )
}

/** URL から登録を探した結果 */
export type FindResult<Entry> =
  | { kind: 'found'; entry: Entry }
  | { kind: 'choose'; entries: Entry[] }
  | { kind: 'none' }

/**
 * URL の区間と名前から登録を探す。サーバの区間と名前がともに合う項目、無ければ名前だけが合う項目を求め、
 * 1 つなら見つかった、2 つ以上なら選ばせる、0 なら無い。名前は pinipi の正規化 (NFKC) を通して比べる。登録を読めない項目は探さない
 */
export function findWorkspace<Entry extends EntryAddress>(
  entries: readonly Entry[],
  address: { server: string; ws: string }
): FindResult<Addressed<Entry>> {
  const named = entries
    .filter(isAddressed)
    .filter((entry) => isSameWorkspaceName(entry.workspaceName, address.ws))
  const exact = named.filter(
    (entry) => serverSegment(entry.serverUrl) === address.server
  )
  const candidates = exact.length > 0 ? exact : named
  const [first] = candidates
  if (first === undefined) {
    return { kind: 'none' }
  }
  if (candidates.length === 1) {
    return { kind: 'found', entry: first }
  }
  return { kind: 'choose', entries: candidates }
}
