import type { InjectionKey } from 'vue'

/*
 * Android 版 (Tauri) の裏での同期の設定と状態を、ネイティブの側 (client-tauri の plugins/background-sync の Kotlin) と受け渡す口。
 * ブラウザ版と Windows 版には無い (`connectBackgroundSync` が null を返し、画面は設定を出さない)。
 * 同期の本体はまだつながっていない (ネイティブの側は予定と通知と権限だけを扱う。本体を WebView の外のどこで動かすかが決まってから足す)
 */

/** off: アプリを開いている間だけ。periodic: 15 分ごと (既定)。always: 常時の通知を出してつなぎ続ける */
export type BackgroundSyncMode = 'off' | 'periodic' | 'always'

export type BackgroundSyncSettings = {
  mode: BackgroundSyncMode
  /** 従量制の回線 (モバイル回線や、OS で従量制にした Wi-Fi) では同期しない */
  unmeteredOnly: boolean
}

/** 裏での同期の 1 回の結果 (Kotlin の `RunResult`、Rust の `RunOutcome::code`) */
export type BackgroundSyncRunResult =
  | 'not-connected'
  | 'synced'
  | 'time-limit'
  | 'no-folder'
  | 'needs-passphrase'
  | 'failed'

export type BackgroundSyncState = BackgroundSyncSettings & {
  /** 通知を出せるか (常時の通知が見えるか。許可が無くても常時の同期は動く) */
  notificationsAllowed: boolean
  /** 電池の最適化から外れているか (外れていないと、常時の同期も省電力の間は通信できない) */
  batteryOptimizationIgnored: boolean
  /** 今の回線が従量制か */
  metered: boolean
  /** 同期の本体がつながっているか (アプリの Rust のライブラリを読めたか。change android-sync-engine) */
  engine: 'not-connected' | 'ready'
  /** 最後に裏で同期した時刻 (ミリ秒) と結果。まだ無ければ null */
  lastRun: { at: number; result: BackgroundSyncRunResult } | null
}

export type BackgroundSyncApi = {
  getState(): Promise<BackgroundSyncState>
  setSettings(settings: BackgroundSyncSettings): Promise<BackgroundSyncState>
  /** 通知の許可を OS に求める (Android 13 以降。それより前は何もしない) */
  requestNotificationPermission(): Promise<BackgroundSyncState>
  /** 電池の最適化から外すかを聞く OS の画面を開き、閉じたら状態を返す */
  requestBatteryExemption(): Promise<BackgroundSyncState>
}

/** 画面の部品が口を受け取る鍵。値は口の Promise (つながるまで待つ。null なら設定を出さない) */
export const backgroundSyncKey: InjectionKey<
  Promise<BackgroundSyncApi | null>
> = Symbol('backgroundSync')

type Invoke = (
  command: string,
  args?: Record<string, unknown>
) => Promise<unknown>

/**
 * ネイティブの側の口につなぐ。Tauri の中でなければ、またはプラグインが無ければ (Windows 版) null。
 * `@tauri-apps/api` を足さず、Tauri がページに置く `__TAURI_INTERNALS__.invoke` を直接使う (使うのはコマンドの呼び出しだけのため)
 */
export async function connectBackgroundSync(
  target: object = globalThis
): Promise<BackgroundSyncApi | null> {
  const internals = (target as { __TAURI_INTERNALS__?: { invoke?: unknown } })
    .__TAURI_INTERNALS__
  if (typeof internals?.invoke !== 'function') return null
  const invoke = internals.invoke.bind(internals) as Invoke
  const call = async (command: string, args?: Record<string, unknown>) =>
    parseState(await invoke(`plugin:background-sync|${command}`, args))
  try {
    await call('get_state')
  } catch {
    // プラグインを登録しない版 (Windows) では、コマンドが無いと失敗する
    return null
  }
  return {
    getState: () => call('get_state'),
    setSettings: (settings) => call('set_settings', { ...settings }),
    requestNotificationPermission: () =>
      call('request_notification_permission'),
    requestBatteryExemption: () => call('request_battery_exemption'),
  }
}

const modes: readonly string[] = ['off', 'periodic', 'always']
const runResults: readonly string[] = [
  'not-connected',
  'synced',
  'time-limit',
  'no-folder',
  'needs-passphrase',
  'failed',
] satisfies readonly BackgroundSyncRunResult[]

/** ネイティブの側の答えを検査する。形が違えば例外 (版の違うネイティブの側を黙って読まない) */
export function parseState(value: unknown): BackgroundSyncState {
  const fail = (): never => {
    throw new TypeError(`裏での同期の状態の形が違う: ${JSON.stringify(value)}`)
  }
  if (typeof value !== 'object' || value === null) return fail()
  const v = value as Record<string, unknown>
  const bool = (key: string) => (typeof v[key] === 'boolean' ? v[key] : fail())
  if (typeof v['mode'] !== 'string' || !modes.includes(v['mode'])) fail()
  if (v['engine'] !== 'not-connected' && v['engine'] !== 'ready') fail()
  const last = v['lastRun']
  let lastRun: BackgroundSyncState['lastRun'] = null
  if (last !== null) {
    if (typeof last !== 'object' || last === undefined) return fail()
    const l = last as Record<string, unknown>
    if (typeof l['at'] !== 'number') fail()
    if (typeof l['result'] !== 'string' || !runResults.includes(l['result']))
      fail()
    lastRun = {
      at: l['at'] as number,
      result: l['result'] as NonNullable<
        BackgroundSyncState['lastRun']
      >['result'],
    }
  }
  return {
    mode: v['mode'] as BackgroundSyncMode,
    unmeteredOnly: bool('unmeteredOnly'),
    notificationsAllowed: bool('notificationsAllowed'),
    batteryOptimizationIgnored: bool('batteryOptimizationIgnored'),
    metered: bool('metered'),
    engine: v['engine'] as BackgroundSyncState['engine'],
    lastRun,
  }
}
