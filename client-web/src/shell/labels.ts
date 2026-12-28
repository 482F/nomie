import {
  PasswordRequiredError,
  SecretStoreUnavailableError,
} from '@nomie/client-core/errors.ts'
import type {
  ConnectionState,
  ErrorSummary,
  OpenFailure,
} from '@nomie/client-core/terminal-channel/type.ts'
import type {
  BackgroundSyncMode,
  BackgroundSyncState,
} from './background-sync.ts'

/* 外枠が出す文言のうち、状態から決まるもの */

/** 接続の状態の文言 (失敗は段階ごと。接続し直す予定があれば、そう添える) */
export function connectionLabel(state: ConnectionState): string {
  switch (state.status) {
    case 'connecting':
      return '接続しています'
    case 'connected':
      return '接続しました'
    case 'disconnected':
      return `接続が切れました${retryingSuffix}`
    case 'local':
      // 一覧と外枠は、つながない項目の接続の状態を出さない (サーバの欄に「サーバにつながない」と出す)
      return 'つながない'
    case 'closed':
      return '閉じました'
    case 'failed':
      return `${failedStageLabel(state.stage)}${state.retrying ? retryingSuffix : ''}`
  }
}

const retryingSuffix = '。自動で接続し直します'

function failedStageLabel(
  stage: Extract<ConnectionState, { status: 'failed' }>['stage']
): string {
  switch (stage) {
    case 'password':
      return '保存したパスワードを読めません。接続の設定で入れ直してください'
    case 'connect':
      return 'サーバに接続できません'
    case 'serverLogin':
      return 'サーバのログインに失敗しました'
    case 'workspaceLogin':
      return 'ワークスペースのログインに失敗しました (パスワードが違うか、サーバにこのワークスペースがありません)'
    case 'workspaceId':
      return 'サーバのワークスペースが、この端末で開いたものと違います'
  }
}

/** 失敗の名前と message (保管庫と、読めないパスワードの失敗は、その意味) */
export function errorLabel(error: ErrorSummary | unknown): string {
  if (error instanceof PasswordRequiredError) {
    return '保存したパスワードを読めないので、サーバとワークスペースの両方のパスワードを入れてください'
  }
  if (error instanceof SecretStoreUnavailableError) {
    return 'パスワードの保管庫を読めないので、ワークスペースを登録できません'
  }
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    'message' in error
  ) {
    return `${String(error.name)}: ${String(error.message)}`
  }
  return String(error)
}

/** 開けなかった理由の文言 */
export function openFailureLabel(reason: OpenFailure): string {
  switch (reason.kind) {
    case 'formatChanged':
      return `データの形式が変わったので開けません (${reason.owner.kind} ${reason.owner.name})`
    case 'missing':
      return 'ワークスペースのデータが見つからないので開けません'
    case 'localMissing':
      return 'この端末の登録のデータが見つからないので開けません'
    case 'missingPlugins':
      return `この端末に入っていないプラグインを使うので開けません (${reason.names.join(', ')})`
    case 'error':
      return `開けません (${errorLabel(reason.error)})`
  }
}

/** 裏での同期の仕方の選択肢 (Android 版の設定) */
export const backgroundSyncModeOptions = [
  {
    value: 'periodic',
    label: '定期 (15 分ごと)',
    description:
      'そのとき相手の端末がつながっていれば届きます。省電力の間は間隔が延びます',
  },
  {
    value: 'always',
    label: '常時',
    description: '数秒で届きます。通知が常に出て、電池を多めに使います',
  },
  {
    value: 'off',
    label: 'しない',
    description: 'アプリを開いている間だけ同期します',
  },
] as const satisfies readonly {
  value: BackgroundSyncMode
  label: string
  description: string
}[]

/** 最後の裏での同期の結果の文言 */
export const backgroundSyncRunLabel: Record<
  NonNullable<BackgroundSyncState['lastRun']>['result'],
  string
> = {
  'not-connected': '本体が未接続のため何もしていません',
  'synced': '同期しました',
  'time-limit': '3 分で切り上げました。続きは次の回に同期します',
  'no-folder': 'データのフォルダがまだありません',
  'needs-passphrase': '合言葉を入れてアプリを開くと、裏での同期が始まります',
  'failed': '失敗しました',
}
