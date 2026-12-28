import { afterEach, describe, expect, test, vi } from 'vitest'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { FiringEvent } from '@nomie/client-core/plugin/type.ts'
import { createMemoryFiringPort } from '../../helper/firing.ts'
import {
  createMemoryStorage,
  setupFileTerminal,
  setupTerminal,
  unreachableSettings,
} from '../../helper/terminal.ts'

/*
 * 鳴らす土台 (firing): 端末の部分の鳴らす一覧を、本体が保存先の口の予約に写す
 */

/** 端末の部分が受け取った出来事と、鳴らす一覧を読んだこと */
let calls: string[] = []
/** 真なら settle が失敗する (書き終える前に止まったことの代わり) */
let settleFails = false

/** 端末固有の設定の時刻と id の一覧を、鳴らす一覧にするテスト用のプラグイン */
const alarmPluginDef = definePlugin()
  .name('testAlarm')
  .deviceLocal(({ integer, array, string }) => ({
    at: { schema: integer(), reason: '鳴らす時刻 (テスト用)' },
    ids: { schema: array(string()), reason: '鳴らす id (テスト用)' },
  }))
  .schema(({ string }) => ({ a: { version: 1, body: { id: string() } } }))
  .consumer(() => ({ async a() {} }))
  .operation(() => ({ a: (id: string) => [{ id }] }))
  .device(() => ({
    actions: {
      async setAt(context, at: number) {
        // device-local: テスト用
        await context.deviceLocal.set('at', at)
        return null
      },
      async setIds(context, ids: string[]) {
        // device-local: テスト用
        await context.deviceLocal.set('ids', ids)
        return null
      },
    },
    async firings(context) {
      calls.push('firings')
      // device-local: テスト用
      const at = await context.deviceLocal.get('at')
      // device-local: テスト用
      const ids = (await context.deviceLocal.get('ids')) ?? ['a']
      return at === undefined
        ? []
        : ids.map((id) => ({
            id,
            at,
            title: `alarm ${id}`,
            body: null,
            ring: 'alarm' as const,
            countdown: false,
          }))
    },
    async settle(_, events: readonly FiringEvent[]) {
      calls.push(...events.map(({ kind, id }) => `${kind}:${id}`))
      if (settleFails) {
        throw new Error('settle failed')
      }
    },
  }))
  .define()

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
  calls = []
  settleFails = false
})

async function open(port = createMemoryFiringPort()) {
  const setup = await setupFileTerminal({
    plugins: [alarmPluginDef],
    firing: { port: port.port, dataFolder: 'data' },
  })
  disposes.push(() => setup.dispose())
  const { handle, plugins } = await setup.terminal.open(unreachableSettings(), {
    alarm: alarmPluginDef,
  })
  const scope = {
    dataFolder: 'data',
    workspace: handle.id,
    plugin: 'testAlarm',
  }
  return { setup, handle, device: plugins.alarm.device, port, scope }
}

describe('本体が鳴らす一覧を予約に写す', () => {
  test('設定を変えると、新しい時刻の一覧を 1 回写す', async () => {
    const { device, port, scope } = await open()
    const at = port.now() + 60_000
    await device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)).toEqual({
        scope,
        firings: [
          {
            id: 'a',
            at,
            title: 'alarm a',
            body: null,
            ring: 'alarm',
            countdown: false,
          },
        ],
      })
    )
    const count = port.replaced.length
    await device.setAt(at)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(port.replaced).toHaveLength(count)
  })

  test('保存先の口が通知から止めた予約は、settle が cancelled を受け取り、その後に一覧を読む', async () => {
    const { device, port, scope } = await open()
    const at = port.now() + 60_000
    await device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    calls = []
    expect(port.stop(scope, 'a', at)).toBe(true)
    await vi.waitFor(() => expect(calls).toEqual(['cancelled:a', 'firings']))
    expect(await port.port.peek(scope)).toEqual([])
  })

  test('写しの最中のきっかけは、終わった後の 1 回にまとめ、最後に渡るのは後の値の一覧', async () => {
    const { device, port } = await open()
    await vi.waitFor(() => expect(port.replaced).toHaveLength(1))
    const release = port.stopReplace()
    await device.setAt(port.now() + 1_000)
    await device.setAt(port.now() + 2_000)
    await device.setAt(port.now() + 3_000)
    release()
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings[0]?.at).toBe(port.now() + 3_000)
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(port.replaced.map(({ firings }) => firings[0]?.at)).toEqual([
      undefined,
      port.now() + 1_000,
      port.now() + 3_000,
    ])
  })

  test('settle が書き終える前に止まったら、開き直した後にもう一度同じ出来事を受け取る', async () => {
    const { setup, device, port, scope } = await open()
    const at = port.now() + 60_000
    await device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})
    settleFails = true
    port.stop(scope, 'a', at)
    await vi.waitFor(() => expect(calls).toContain('cancelled:a'))
    settleFails = false
    calls = []
    await setup.restart()
    await vi.waitFor(() => expect(calls).toEqual(['cancelled:a', 'firings']))
    expect(await port.port.peek(scope)).toEqual([])
  })

  test('中身の DB が開けなくても、action で書いた時刻を写す', async () => {
    const port = createMemoryFiringPort()
    const storage = createMemoryStorage()
    const setup = await setupTerminal({
      plugins: [alarmPluginDef],
      storage,
      firing: { port: port.port, dataFolder: 'data' },
    })
    disposes.push(() => setup.dispose())
    const stop = storage.gate.stop({ call: 'openBlobDb' })
    const { plugins } = await setup.terminal.open(unreachableSettings(), {
      alarm: alarmPluginDef,
    })
    const at = port.now() + 60_000
    await plugins.alarm.device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings[0]?.at).toBe(at)
    )
    stop.release()
  })

  test('同じ id を 2 件含む一覧は写さず、前の一覧のままにして理由を出す', async () => {
    const { device, port } = await open()
    await device.setAt(port.now() + 60_000)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const count = port.replaced.length
    await device.setIds(['a', 'a'])
    await vi.waitFor(() =>
      expect(errors).toHaveBeenCalledWith(
        expect.stringContaining('firings has the id a twice')
      )
    )
    expect(port.replaced).toHaveLength(count)
  })

  test('65 件を超える一覧は、時刻の早い 64 件を写して理由を出す', async () => {
    const { device, port } = await open()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await device.setAt(port.now() + 60_000)
    await device.setIds(Array.from({ length: 65 }, (_, i) => `id${i}`))
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(64)
    )
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('only the earliest 64 are mirrored')
    )
  })
})

describe('出来事と二度鳴らさないこと', () => {
  test('鳴らして止めた予約は fired になり、同じ id と時刻の一覧がもう一度届いても鳴らさない', async () => {
    const { device, port, scope } = await open()
    const at = port.now() + 60_000
    await device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    port.advance(60_000)
    expect(port.rang).toHaveLength(1)
    expect(port.ringing()).toHaveLength(1)
    calls = []
    port.stop(scope, 'a', at)
    await vi.waitFor(() => expect(calls).toEqual(['fired:a', 'firings']))
    // 端末の部分が同じ一覧を返し続けても、もう鳴らさない
    await port.port.replace(scope, port.replaced.at(-1)!.firings)
    port.advance(1_000)
    expect(port.rang).toHaveLength(1)
  })

  test('時刻を 60 秒より過ぎてから気づいた予約は鳴らさず、missed になる', async () => {
    const { device, port } = await open()
    const at = port.now() + 60_000
    await device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    calls = []
    port.advance(60_000 + 61_000)
    await vi.waitFor(() => expect(calls).toEqual(['missed:a', 'firings']))
    expect(port.rang).toEqual([])
  })
})

describe('予約の範囲を片付ける', () => {
  test('ほかのデータのフォルダの本体を用意し直しても、予約は残る', async () => {
    const port = createMemoryFiringPort()
    const first = await open(port)
    const at = port.now() + 60_000
    await first.device.setAt(at)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    const second = await setupFileTerminal({
      plugins: [alarmPluginDef],
      firing: { port: port.port, dataFolder: 'other' },
    })
    disposes.push(() => second.dispose())
    await second.restart()
    port.advance(60_000)
    expect(port.rang.map(({ scope }) => scope)).toEqual([first.scope])
  })

  test('登録を外すと、用意し直さなくても、そのワークスペースの予約が消える', async () => {
    const { setup, handle, device, port } = await open()
    await device.setAt(port.now() + 60_000)
    await vi.waitFor(() =>
      expect(port.replaced.at(-1)?.firings).toHaveLength(1)
    )
    await setup.terminal.remove(handle.id)
    port.advance(60_000)
    expect(port.rang).toEqual([])
  })

  test('用意のとき、フォルダの無いワークスペースの予約を消す', async () => {
    const { setup, port } = await open()
    const gone = { dataFolder: 'data', workspace: 'gone', plugin: 'testAlarm' }
    const firing = {
      id: 'x',
      at: port.now() + 60_000,
      title: 'x',
      body: null,
      ring: 'notify' as const,
      countdown: false,
    }
    await port.port.replace(gone, [firing])
    await setup.restart()
    port.advance(60_000)
    expect(port.rang).toEqual([])
  })
})
