import type { Failure } from '../errors.ts'
import type { PluginFormat } from '../plugin-format.ts'
import type { JsonValue, StampedOperation } from '../plugin/type.ts'
import type {
  ConnectionSettings,
  ConnectionState,
  ErrorSummary,
  LoadedPluginInfo,
} from '../workspace.ts'

export type { ConnectionSettings, ConnectionState, ErrorSummary }

/*
 * 画面と本体の間の通り道と、そこを通るメッセージの型。メッセージは JSON の値で、通り道には JSON のテキストにして送る
 */

/**
 * 通り道。ブラウザの MessagePort・Worker と、グローバルの `MessageChannel` の port をそのまま渡せる。
 * 受け取りは `onmessage` への代入で始める (`start()` の要否がブラウザと Node で違うため、要らない入口だけを使う)
 */
export type TerminalPort = {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
}

/** 画面の側に写す、ハンドルの状態 */
export type HandleState = {
  id: string
  serverUrl: string
  workspaceName: string
  /** 読み込んだプラグイン (開いた後は変わらない) */
  plugins: LoadedPluginInfo[]
  user: string | null
  connection: ConnectionState
}

/** 画面の側からの要求 */
export type Request =
  | {
      type: 'open'
      connection: ConnectionSettings
      plugins: { name: string; format: PluginFormat }[]
    }
  | { type: 'createWorkspaceOnServer'; connection: ConnectionSettings }
  /** 端末の層の close (ハンドルの close も同じ) */
  | { type: 'close'; workspace: string }
  | {
      type: 'core'
      workspace: string
      plugin: string
      fn: string
      args: JsonValue[]
    }
  | {
      type: 'operator' | 'can'
      workspace: string
      plugin: string
      operation: string
      args: JsonValue[]
    }
  | {
      type: 'login'
      workspace: string
      handle: string
      displayName: string
    }
  | { type: 'logout'; workspace: string }

/** 要求の結果。値を返さない要求の成功は `value` を持たない */
export type Result =
  | { succeeded: true; value?: JsonValue }
  | { succeeded: false; failure: Failure }

/** 本体からの知らせ。本体で起きた順に届く */
export type Notification =
  /** 通り道をつないだときの、今の状態の全体 (開いた順) */
  | { type: 'state'; workspaces: HandleState[] }
  /** ハンドルを一覧に加えた */
  | { type: 'added'; workspace: HandleState }
  /** ハンドルが閉じた (閉じ始めた)。画面の側は、閉じたにし、watch を止め、一覧から除く */
  | { type: 'closed'; workspace: string }
  | { type: 'changed'; workspace: string; plugins: string[] }
  | {
      type: 'userChanged'
      workspace: string
      user: string | null
      previous: string | null
    }
  | { type: 'connectionChanged'; workspace: string; state: ConnectionState }
  | {
      type: 'broken'
      workspace: string
      operation: StampedOperation
      error: ErrorSummary
    }
  | {
      type: 'syncFailed'
      workspace: string
      allyId: string
      method: string
      error: ErrorSummary
    }
  | {
      type: 'incompatibleAlly'
      workspace: string
      allyId: string
      version: JsonValue
    }

/** JSON の値に限る型 (メッセージの型に JSON の値でない型を足すと、型エラーになる) */
type JsonOnly<T extends JsonValue> = T

/** 画面の側から本体へのメッセージ。`id` は通り道ごとの連番 */
export type RequestMessage = JsonOnly<{
  kind: 'request'
  id: number
  request: Request
}>

/** 本体から画面の側へのメッセージ */
export type HostMessage = JsonOnly<
  | { kind: 'response'; id: number; result: Result }
  | { kind: 'notification'; notification: Notification }
>
