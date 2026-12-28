/*
 * サーバにつながないワークスペース (change user-plugins の design の Decision 6)。
 * サーバの URL が `local://<フォルダの ID>` の登録を、つながない登録とする (端末固有の DB の形式を変えないため)。
 * 文字列で見分けるのは、登録の行と接続の設定の変換 (terminal.ts) と、入口で `local://` を断る検査だけ。その先は型
 * (接続の設定の `LocalConnection`、一覧のサーバの URL の null) で分ける
 */

const localScheme = 'local://'

/** つながない登録のサーバの URL か */
export function isLocalServerUrl(url: string): boolean {
  return url.startsWith(localScheme)
}

/** フォルダの、つながない登録のサーバの URL */
export function localServerUrlOf(folder: string): string {
  return `${localScheme}${folder}`
}

/** つながないワークスペースの接続の設定 (サーバの設定を持たない) */
export type LocalConnection = { local: { name: string } }

/** 接続の設定がつながないものか */
export function isLocalConnection(
  connection: object
): connection is LocalConnection {
  return 'local' in connection
}

/**
 * つながないワークスペースをサーバに作ってつなぐときの設定 (change connect-local-workspace)。名前は項目の名前のままにするので持たない
 */
export type LocalConnectInput = {
  serverUrl: string
  serverPass: string
  workspacePass: string
}
