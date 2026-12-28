import type { DropIntakeEvents } from '../drop-intake.ts'
import type {
  BlobFilter,
  BlobRecords,
  BlobState,
  BlobTarget,
} from '../blob/type.ts'
import type { FormatOwner } from '../db-format.ts'
import type { LocalConnectInput } from '../local-workspace.ts'
import type { Failure } from '../errors.ts'
import type { PluginFormat } from '../plugin-format.ts'
import type { FiringScope } from '../firing/type.ts'
import type { Firing, JsonValue, StampedOperation } from '../plugin/type.ts'
import type { SearchPage, SearchTree } from '../search.ts'
import type {
  ConnectionChange,
  ConnectionSettings,
  ConnectionState,
  LoadedPluginInfo,
} from '../workspace.ts'

export type { ConnectionChange, ConnectionSettings, ConnectionState }
export type {
  BlobAmount,
  BlobFilter,
  BlobListItem,
  BlobProgress,
  BlobRecords,
  BlobState,
  BlobTarget,
} from '../blob/type.ts'

/** 失敗を、境を越える形 (名前と message) にしたもの */
export type ErrorSummary = { name: string; message: string }

/*
 * 画面と本体の間の通り道と、そこを通るメッセージの型。メッセージは JSON の値で、通り道には JSON のテキストにして送る。
 * 中身 (blob) のかたまりを運ぶ要求と応答だけは、JSON のテキストにバイト列を 1 つ添えて送る (`message.ts`)
 */

/**
 * 通り道。ブラウザの MessagePort・Worker と、グローバルの `MessageChannel` の port をそのまま渡せる。
 * 受け取りは `onmessage` への代入で始める (`start()` の要否がブラウザと Node で違うため、要らない入口だけを使う)
 */
export type TerminalPort = {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
}

/** 開けなかった理由。JSON の値 */
export type OpenFailure =
  /** DB の形式の記録が今の形式と違う (違った持ち主。違った持ち主のうち、種類と名前の順で最初のもの) */
  | { kind: 'formatChanged'; owner: FormatOwner }
  /** ワークスペース DB が無い */
  | { kind: 'missing' }
  /** フォルダに端末固有の DB が無い (空の DB を含む。ワークスペース DB はある) */
  | { kind: 'localMissing' }
  /** 開くプラグインの名前の一覧に、開けるプラグインの一覧に無い名前がある (ユーザーのプラグインの写しを消した、など) */
  | { kind: 'missingPlugins'; names: string[] }
  /** その他の失敗 */
  | { kind: 'error'; error: ErrorSummary }

/** 登録のパスワードの保管庫の状態 (本体の端末の層の用意の後は変わらない)。使えなければ理由を持つ */
export type SecretStoreState =
  | { status: 'available' }
  | { status: 'unavailable'; error: ErrorSummary }

/** 画面の側に写す、開いた項目のハンドルの状態 */
export type HandleState = {
  id: string
  /** つながない項目 (change user-plugins) は null */
  serverUrl: string | null
  workspaceName: string
  /** サーバにつながない項目か */
  local: boolean
  /** 読み込んだプラグイン (開いた後は変わらない) */
  plugins: LoadedPluginInfo[]
  user: string | null
  connection: ConnectionState
}

/** 画面の側に写す、一覧の項目の状態。開いた項目はハンドルの状態を、開けなかった項目は理由を持つ (接続の設定のパスワードは含まない) */
export type EntryState =
  | ({ status: 'opened' } & HandleState)
  | {
      status: 'failed'
      id: string
      /** 登録を読めない項目 (フォルダの端末固有の DB が無い・読めない) は null */
      serverUrl: string | null
      /** 登録を読めない項目は null */
      workspaceName: string | null
      local: boolean
      reason: OpenFailure
    }

/** 画面の側からの要求 */
export type Request =
  | {
      type: 'open'
      connection: ConnectionSettings
      plugins: { name: string; format: PluginFormat }[]
    }
  | {
      type: 'openLocal'
      name: string
      plugins: { name: string; format: PluginFormat }[]
    }
  | { type: 'createWorkspaceOnServer'; connection: ConnectionSettings }
  /** 端末の層の connectLocal (change connect-local-workspace) */
  | {
      type: 'connectLocal'
      workspace: string
      connection: LocalConnectInput
    }
  /** 端末の層の changeConnection */
  | {
      type: 'changeConnection'
      workspace: string
      change: ConnectionChange
    }
  /** 端末の層の remove */
  | { type: 'remove'; workspace: string }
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
  /** 検索。`searchId` を付けた検索は、同じ ID の `cancelSearch` で打ち切れる */
  | {
      type: 'search'
      workspace: string
      tree: SearchTree
      page: SearchPage
      searchId?: string
    }
  /** `searchId` の検索を打ち切る (検索は中止の理由で失敗する)。終わった検索と知らない ID には何もしない */
  | { type: 'cancelSearch'; workspace: string; searchId: string }
  /** プラグインの端末の部分の関数を呼ぶ。`read` が真なら読むだけの関数 (`reads`)、偽なら書く関数 (`actions`) */
  | {
      type: 'device'
      workspace: string
      plugin: string
      fn: string
      read: boolean
      args: JsonValue[]
    }
  /** 端末固有の設定の一覧 (「この端末だけの設定」の画面)。応答は `DeviceLocalEntry` の配列 */
  | { type: 'describeDeviceLocal'; workspace: string }
  /** 端末固有の設定の鍵の値を消す */
  | {
      type: 'clearDeviceLocal'
      workspace: string
      plugin: string
      key: string
    }
  | BlobRequest
  /** この端末の回線が従量制かを知らせる */
  | { type: 'setMetered'; metered: boolean }
  | {
      type: 'login'
      workspace: string
      handle: string
      displayName: string
    }
  | { type: 'logout'; workspace: string }
  /** 送り手を登録する (change sender)。応答は送り手に渡す資格の文字列 */
  | {
      type: 'registerSender'
      workspace: string
      handle: string
      displayName: string
      allowed: { plugin: string; type: string }[]
    }
  /** 送り手を取り消す (change sender) */
  | { type: 'revokeSender'; workspace: string; senderId: string }
  /** 送り手の一覧 (change sender)。応答は `SenderListing` */
  | { type: 'listSenders'; workspace: string }
  /** 投函を取り込めるか (change sender)。応答は `unknown`・`supported`・`unsupported` */
  | { type: 'dropIntakeState'; workspace: string }
  /** 鳴っている予約を止める (鳴る前なら、通知から止めたことにする) */
  | { type: 'stopFiring'; scope: FiringScope; id: string; at: number }

/** 中身 (blob) の口の要求 */
export type BlobRequest =
  /** 入れ始める。応答は入れる口の ID */
  | { type: 'beginBlobImport'; workspace: string; size: number }
  /** 次のかたまりを入れる。かたまりは、メッセージに添えたバイト列 */
  | { type: 'appendBlobImport'; workspace: string; importId: string }
  /** 入れ終える。応答は番号と大きさ */
  | { type: 'finishBlobImport'; workspace: string; importId: string }
  | { type: 'abortBlobImport'; workspace: string; importId: string }
  /** 手元にそろうまで待つ。応答は大きさ。同じ `openId` の `cancelOpenBlob` でやめられる */
  | { type: 'openBlob'; workspace: string; blob: string; openId: string }
  | { type: 'cancelOpenBlob'; workspace: string; openId: string }
  /** 手元にそろっている中身のかたまりを読む。かたまりは、応答に添えたバイト列 */
  | { type: 'readBlob'; workspace: string; blob: string; index: number }
  | { type: 'blobStates'; workspace: string; blobs: string[] }
  | {
      type: 'listBlobs'
      workspace: string
      target: BlobRecords
      filter: BlobFilter
    }
  | {
      type: 'blobProgress'
      workspace: string
      target: BlobTarget
      filter: BlobFilter
    }
  | { type: 'discardBlobs'; workspace: string }

/** 要求の結果。値を返さない要求の成功は `value` を持たない */
export type Result =
  | { succeeded: true; value?: JsonValue }
  | { succeeded: false; failure: Failure }

/** 本体からの知らせ。本体で起きた順に届く */
export type Notification =
  /** 本体の端末の層を用意できたときの、今の状態の全体 (一覧の項目。登録した順)。用意の後につないだ通り道には、つないだときに送る */
  | { type: 'state'; workspaces: EntryState[]; secretStore: SecretStoreState }
  /**
   * 本体の端末の層の用意に失敗した (状態の代わりに送る。失敗の後につないだ通り道にも送る)。
   * 理由は、開けなかった登録の理由と同じ規則で決める (用意では `missing` は起きない)
   */
  | { type: 'setupFailed'; reason: OpenFailure }
  /**
   * 本体の端末の層が閉じた (一覧の項目をすべて除いた後)。用意が閉じたことで終わったときは、状態の代わりに送る。
   * 閉じた後につないだ通り道には、状態と同じメッセージで、状態の後に送る
   */
  | { type: 'terminalClosed' }
  /** 鳴っている予約 (鳴らす土台の帳面を持つ版だけ。web)。つないだときと、変わるたびに送る */
  | { type: 'ringing'; ringing: RingingItem[] }
  /** 境の本体の側を終えた (最後の知らせ。これより後に、この通り道に応答も知らせも届かない) */
  | { type: 'terminalEnded' }
  /** 開いた項目を一覧に加えた */
  | { type: 'added'; workspace: HandleState }
  /**
   * 項目を一覧から除いた (`remove` と、本体の端末の層の `close`。開いた項目と開けなかった項目の両方)。
   * 画面の側は、開いた項目のハンドルを閉じたにし、watch を止め、一覧から除く
   */
  | { type: 'removed'; workspace: string }
  /**
   * 開いた項目の接続の設定を変えた (パスワードは知らせない)。サーバの URL とつながないかは同じ事実を 2 つの値で持つので、
   * 組で運び、画面の側は両方を一緒に替える (つながない項目をつなぐと両方が変わる。change connect-local-workspace)
   */
  | {
      type: 'updated'
      workspace: string
      address: Pick<HandleState, 'serverUrl' | 'local'>
    }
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
  /** 投函口から取り出した投函を捨てた (change sender) */
  | ({
      type: 'dropRejected'
      workspace: string
    } & DropIntakeEvents['dropRejected'])
  /** この端末が読めなかった投函がある (change sender) */
  | {
      type: 'dropsMissed'
      workspace: string
      missed: DropIntakeEvents['dropsMissed']
    }
  /** プラグインの端末固有の設定が変わった */
  | { type: 'deviceLocalChanged'; workspace: string; plugin: string }
  /** この端末での状態が変わった中身 */
  | {
      type: 'blobsChanged'
      workspace: string
      blobs: { blob: string; state: BlobState }[]
    }

/** 鳴っている予約 1 件 */
export type RingingItem = { scope: FiringScope; firing: Firing }

/** 鳴っている予約を持つもの (web 版の本体の帳面) */
export type Ringer = {
  ringing(): RingingItem[]
  /** 止める。鳴っていなければ (鳴る前なら通知から止めたことにして) false を返すことがある */
  stop(scope: FiringScope, id: string, at: number): boolean
  /** 鳴っている予約が変わったことを知らせるリスナを足し、外す関数を返す */
  subscribe(listener: () => void): () => void
}

/** JSON の値に限る型 (メッセージの型に JSON の値でない型を足すと、型エラーになる) */
type JsonOnly<T extends JsonValue> = T

/** 画面の側から本体へのメッセージ。`id` は通り道ごとの連番 */
export type RequestMessage = JsonOnly<{
  kind: 'request'
  id: number
  request: Request
}>

/**
 * 本体から画面の側へのメッセージ。知らせは、本体が同じ処理の中で続けて出したもの (同じマイクロタスクの区切りまでに出たもの) を、
 * 出た順の配列にして 1 つのメッセージで送る (画面の側は、すべて写してから event を出す)
 */
export type HostMessage = JsonOnly<
  | { kind: 'response'; id: number; result: Result }
  | { kind: 'notifications'; notifications: Notification[] }
>
