import { describe, expect, test, vi } from 'vitest'
import {
  connectBackgroundSync,
  parseState,
  type BackgroundSyncState,
} from '@nomie/client-web/src/shell/background-sync.ts'

const state: BackgroundSyncState = {
  mode: 'periodic',
  unmeteredOnly: false,
  notificationsAllowed: true,
  batteryOptimizationIgnored: false,
  metered: true,
  engine: 'not-connected',
  lastRun: { at: 1_700_000_000_000, result: 'not-connected' },
}

describe('parseState', () => {
  test('ネイティブの側の答えをそのまま読む', () => {
    expect(parseState(state)).toEqual(state)
    expect(parseState({ ...state, lastRun: null })).toEqual({
      ...state,
      lastRun: null,
    })
  })

  test.each(['time-limit', 'no-folder', 'needs-passphrase'])(
    '本体の結果 %s を読む',
    (result) => {
      const withResult = { ...state, lastRun: { at: 1, result } }
      expect(parseState(withResult)).toEqual(withResult)
    }
  )

  test.each([
    ['null', null],
    ['知らない仕方', { ...state, mode: 'sometimes' }],
    ['真偽値でない', { ...state, metered: 'yes' }],
    ['欠けた項目', { ...state, notificationsAllowed: undefined }],
    ['知らない本体の状態', { ...state, engine: 'broken' }],
    ['時刻の無い最後の結果', { ...state, lastRun: { result: 'synced' } }],
    ['知らない結果', { ...state, lastRun: { at: 1, result: 'odd' } }],
  ])('形が違えば例外にする (%s)', (_, value) => {
    expect(() => parseState(value)).toThrow(TypeError)
  })
})

describe('connectBackgroundSync', () => {
  test('Tauri の中でなければ null', async () => {
    expect(await connectBackgroundSync({})).toBeNull()
    expect(await connectBackgroundSync({ __TAURI_INTERNALS__: {} })).toBeNull()
  })

  test('プラグインが無い版 (コマンドが失敗する) では null', async () => {
    const invoke = vi.fn(() => Promise.reject(new Error('command not found')))
    expect(
      await connectBackgroundSync({ __TAURI_INTERNALS__: { invoke } })
    ).toBeNull()
  })

  test('プラグインのコマンドを名前と引数を付けて呼び、答えを検査する', async () => {
    const internals = {
      invoke: vi.fn(function (this: unknown) {
        // invoke は __TAURI_INTERNALS__ を this にして呼ぶ
        expect(this).toBe(internals)
        return Promise.resolve(state)
      }),
    }
    const api = await connectBackgroundSync({ __TAURI_INTERNALS__: internals })
    expect(api).not.toBeNull()
    await api?.setSettings({ mode: 'always', unmeteredOnly: true })
    await api?.requestNotificationPermission()
    await api?.requestBatteryExemption()
    expect(await api?.getState()).toEqual(state)
    expect(internals.invoke.mock.calls).toEqual([
      ['plugin:background-sync|get_state', undefined],
      [
        'plugin:background-sync|set_settings',
        { mode: 'always', unmeteredOnly: true },
      ],
      ['plugin:background-sync|request_notification_permission', undefined],
      ['plugin:background-sync|request_battery_exemption', undefined],
      ['plugin:background-sync|get_state', undefined],
    ])
  })

  test('答えの形が違えば reject する', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(state)
      .mockResolvedValueOnce({ mode: 'odd' })
    const api = await connectBackgroundSync({ __TAURI_INTERNALS__: { invoke } })
    await expect(api?.getState()).rejects.toThrow(TypeError)
  })
})
