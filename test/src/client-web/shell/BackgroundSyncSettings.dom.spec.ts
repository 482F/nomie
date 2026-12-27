import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import BackgroundSyncSettings from '@nomie/client-web/src/shell/BackgroundSyncSettings.vue'
import {
  backgroundSyncKey,
  type BackgroundSyncApi,
  type BackgroundSyncSettings as Settings,
  type BackgroundSyncState,
} from '@nomie/client-web/src/shell/background-sync.ts'

const initial: BackgroundSyncState = {
  mode: 'periodic',
  unmeteredOnly: false,
  notificationsAllowed: false,
  batteryOptimizationIgnored: false,
  metered: false,
  engine: 'not-connected',
  lastRun: null,
}

/** 設定を覚えるだけの偽のネイティブの側 */
function fakeApi(start: Partial<BackgroundSyncState> = {}) {
  let state: BackgroundSyncState = { ...initial, ...start }
  const api = {
    getState: vi.fn(() => Promise.resolve(state)),
    setSettings: vi.fn((settings: Settings) => {
      state = { ...state, ...settings }
      return Promise.resolve(state)
    }),
    requestNotificationPermission: vi.fn(() => {
      state = { ...state, notificationsAllowed: true }
      return Promise.resolve(state)
    }),
    requestBatteryExemption: vi.fn(() => {
      state = { ...state, batteryOptimizationIgnored: true }
      return Promise.resolve(state)
    }),
  } satisfies BackgroundSyncApi
  return {
    api,
    update: (patch: Partial<BackgroundSyncState>) => {
      state = { ...state, ...patch }
    },
  }
}

let wrapper: VueWrapper | undefined
afterEach(() => wrapper?.unmount())

async function mountWith(api: BackgroundSyncApi | null | undefined) {
  wrapper = mount(BackgroundSyncSettings, {
    global:
      api === undefined
        ? {}
        : { provide: { [backgroundSyncKey]: Promise.resolve(api) } },
  })
  await flushPromises()
  return wrapper
}

const radio = (w: VueWrapper, value: string) =>
  w.find(`input[type="radio"][value="${value}"]`)

describe('裏での同期の設定', () => {
  test('口が無い版 (ブラウザ・Windows) では何も描かない', async () => {
    expect((await mountWith(undefined)).find('section').exists()).toBe(false)
    expect((await mountWith(null)).find('section').exists()).toBe(false)
  })

  test('今の設定を出し、本体が未接続であることを添える', async () => {
    const w = await mountWith(fakeApi({ unmeteredOnly: true }).api)
    expect((radio(w, 'periodic').element as HTMLInputElement).checked).toBe(
      true
    )
    expect(
      (w.find('input[type="checkbox"]').element as HTMLInputElement).checked
    ).toBe(true)
    expect(w.text()).toContain('同期の本体はまだつながっていない')
  })

  test('仕方を選ぶと、従量制の設定を保ったまま送る', async () => {
    const { api } = fakeApi({ unmeteredOnly: true })
    const w = await mountWith(api)
    await radio(w, 'off').setValue(true)
    await flushPromises()
    expect(api.setSettings).toHaveBeenLastCalledWith({
      mode: 'off',
      unmeteredOnly: true,
    })
    expect((radio(w, 'off').element as HTMLInputElement).checked).toBe(true)
  })

  test('従量制の印を変えると、仕方を保ったまま送る', async () => {
    const { api } = fakeApi({ mode: 'always' })
    const w = await mountWith(api)
    await w.find('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(api.setSettings).toHaveBeenLastCalledWith({
      mode: 'always',
      unmeteredOnly: true,
    })
  })

  test('常時のときだけ、電池の最適化と通知の許可を求めるボタンを出し、押すと求める', async () => {
    const { api } = fakeApi()
    const w = await mountWith(api)
    expect(w.findAll('button')).toHaveLength(0)

    await radio(w, 'always').setValue(true)
    await flushPromises()
    const labels = () => w.findAll('button').map((b) => b.text())
    expect(labels()).toEqual(['電池の最適化から外す', '通知を許可する'])

    await w.findAll('button')[0]?.trigger('click')
    await flushPromises()
    expect(api.requestBatteryExemption).toHaveBeenCalledOnce()
    expect(labels()).toEqual(['通知を許可する'])

    await w.findAll('button')[0]?.trigger('click')
    await flushPromises()
    expect(api.requestNotificationPermission).toHaveBeenCalledOnce()
    expect(labels()).toEqual([])
  })

  test('最後に裏で動いた時刻と結果を出す', async () => {
    const at = new Date(2026, 11, 25, 9, 30).getTime()
    const w = await mountWith(
      fakeApi({ lastRun: { at, result: 'not-connected' } }).api
    )
    expect(w.text()).toContain(new Date(at).toLocaleString())
    expect(w.text()).toContain('本体が未接続のため何もしていません')
  })

  test('合言葉が要って裏で開けなかったことを出す', async () => {
    const w = await mountWith(
      fakeApi({
        engine: 'ready',
        lastRun: { at: 1, result: 'needs-passphrase' },
      }).api
    )
    expect(w.text()).toContain(
      '合言葉を入れてアプリを開くと、裏での同期が始まります'
    )
  })

  test('変えられなければ理由を出し、前の設定を残す', async () => {
    const { api } = fakeApi()
    api.setSettings.mockRejectedValueOnce(new Error('知らない同期の仕方'))
    const w = await mountWith(api)
    await radio(w, 'always').setValue(true)
    await flushPromises()
    expect(w.find('[role="alert"]').text()).toContain('知らない同期の仕方')
    expect((radio(w, 'periodic').element as HTMLInputElement).checked).toBe(
      true
    )
  })

  test('ページが見えるようになったら読み直す (OS の設定の画面から戻ったとき)', async () => {
    const fake = fakeApi({ mode: 'always' })
    const w = await mountWith(fake.api)
    expect(w.findAll('button')).toHaveLength(2)

    fake.update({
      batteryOptimizationIgnored: true,
      notificationsAllowed: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(fake.api.getState).toHaveBeenCalledTimes(2)
    expect(w.findAll('button')).toHaveLength(0)
  })
})
