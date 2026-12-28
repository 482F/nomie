import { afterEach, describe, expect, test, vi } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { deviceValuesTableDef } from '@nomie/client-core/internal-tables.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { PluginDefinition } from '@nomie/client-core/plugin/type.ts'
import {
  firstCreatedFolder,
  setupFileTerminal,
  unreachableSettings,
} from '../../helper/terminal.ts'

/*
 * 端末固有の設定 (device-local) と、端末の部分の呼び出し (device の actions・reads、呼び出しごとの context、プラグインごとの列)
 */

/** `hold` の呼び出しを放す (本体は同じプロセスで動く) */
let release: () => void = () => {}

/** 端末固有の設定を使うテスト用のプラグイン。`v` で版を変える (版 2 は `count` のスキーマが文字列) */
function defineLocalPlugin(v: 1 | 2) {
  let kept: { deviceLocal: { get: (key: 'count') => unknown } } | undefined
  return definePlugin()
    .name('testLocal')
    .deviceLocal(({ integer, string, array }) => ({
      count: {
        schema: v === 1 ? integer() : string(),
        reason: '数え上げ (テスト用)',
      },
      names: { schema: array(string()), reason: '名前の一覧 (テスト用)' },
    }))
    .schema(({ string }) => ({ a: { version: 1, body: { id: string() } } }))
    .consumer(() => ({ async a() {} }))
    .operation(() => ({ a: (id: string) => [{ id }] }))
    .device(() => ({
      actions: {
        async setCount(context, count: number | null) {
          // device-local: テスト用
          await context.deviceLocal.set('count', (count ?? undefined) as never)
          return null
        },
        async addName(context, name: string) {
          // device-local: テスト用
          await context.deviceLocal.update('names', (names) => [
            ...(names ?? []),
            name,
          ])
          return null
        },
        async setNames(context, names: string[]) {
          // device-local: テスト用
          await context.deviceLocal.set('names', names)
          return null
        },
        async setRaw(context, key: string, value: number | null) {
          // device-local: テスト用 (宣言に無い鍵と null を渡す)
          await context.deviceLocal.set(key as 'names', value as never)
          return null
        },
        async updateAsync(context) {
          // device-local: テスト用 (非同期の関数を渡す)
          await context.deviceLocal.update('names', (async () => [
            'x',
          ]) as never)
          return null
        },
        async keep(context) {
          kept = context
          return null
        },
        async useKept() {
          await kept!.deviceLocal.get('count')
          return null
        },
        /** 放すまで列を止める */
        async hold() {
          await new Promise<void>((resolve) => (release = resolve))
          return null
        },
      },
      reads: {
        async getNames(context) {
          // device-local: テスト用
          return (await context.deviceLocal.get('names')) ?? null
        },
        async getCount(context) {
          // device-local: テスト用
          return (await context.deviceLocal.get('count')) ?? null
        },
      },
    }))
    .define()
}

const localV1 = defineLocalPlugin(1)
const localV2 = defineLocalPlugin(2)

let disposes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposes.reverse()) {
    await dispose()
  }
  disposes = []
})

async function open(plugins: readonly PluginDefinition<any>[] = [localV1]) {
  const setup = await setupFileTerminal({ plugins })
  disposes.push(() => setup.dispose())
  const { handle, plugins: faces } = await setup.terminal.open(
    unreachableSettings(),
    { local: localV1 }
  )
  return { setup, handle, device: faces.local.device }
}

describe('端末固有の設定の読み書き', () => {
  test('宣言した鍵に、スキーマに合う値を書いて読み、undefined で消す。update は読んでから書く', async () => {
    const { device } = await open()
    assertIsNotAny(await device.getNames()).is<string[] | null>()
    expect(await device.getNames()).toBeNull()
    await device.addName('a')
    await device.addName('b')
    expect(await device.getNames()).toEqual(['a', 'b'])
    await device.setCount(3)
    expect(await device.getCount()).toBe(3)
    await device.setCount(null)
    expect(await device.getCount()).toBeNull()
  })

  test('宣言に無い鍵・null・スキーマに合わない値・非同期の関数は断り、書き換えない', async () => {
    const { device } = await open()
    await device.setNames(['a'])
    await expect(device.setRaw('other', 1)).rejects.toThrowError(
      "testLocal plugin does not declare the device-local key 'other'"
    )
    await expect(device.setRaw('names', null)).rejects.toThrowError(
      'cannot be null'
    )
    await expect(device.setRaw('names', 1)).rejects.toThrowError(
      'does not match the schema'
    )
    await expect(device.updateAsync()).rejects.toThrowError(
      'must be synchronous'
    )
    expect(await device.getNames()).toEqual(['a'])
  })

  test('値が変わったときだけ、変化を知らせる', async () => {
    const { handle, device } = await open()
    const changed: string[] = []
    const stop = handle.deviceLocal.onChanged((plugin) => changed.push(plugin))
    await device.setNames(['a'])
    await device.setNames(['a'])
    await device.setCount(null)
    await vi.waitFor(() => expect(changed).toEqual(['testLocal']))
    await device.setNames(['b'])
    await vi.waitFor(() => expect(changed).toEqual(['testLocal', 'testLocal']))
    stop()
  })

  test('context は呼び出しの間だけ使え、取っておいた context をほかの呼び出しで使うと失敗する', async () => {
    const { device } = await open()
    await device.keep()
    await expect(device.useKept()).rejects.toThrowError(
      'the device context can only be used during the call'
    )
  })

  test('1 つのプラグインの端末の部分の呼び出しは、1 本の列に通す', async () => {
    const { device } = await open()
    const held = device.hold()
    let read = false
    const reading = device.getNames().then(() => (read = true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(read).toBe(false)
    release()
    await held
    await reading
    expect(read).toBe(true)
  })
})

describe('「この端末だけの設定」の口', () => {
  test('宣言の鍵ごとに理由と値の大きさを返し、消すと無いものになって変化を知らせる', async () => {
    const { handle, device } = await open()
    await device.setNames(['ab'])
    expect(await handle.deviceLocal.describe()).toEqual([
      {
        plugin: 'testLocal',
        key: 'count',
        reason: '数え上げ (テスト用)',
        bytes: null,
      },
      {
        plugin: 'testLocal',
        key: 'names',
        reason: '名前の一覧 (テスト用)',
        bytes: '["ab"]'.length,
      },
    ])
    const changed: string[] = []
    const stop = handle.deviceLocal.onChanged((plugin) => changed.push(plugin))
    await handle.deviceLocal.clear('testLocal', 'names')
    expect(await device.getNames()).toBeNull()
    await vi.waitFor(() => expect(changed).toEqual(['testLocal']))
    stop()
    await expect(
      handle.deviceLocal.clear('testLocal', 'other')
    ).rejects.toThrowError('does not declare')
  })
})

describe('開くときの片付け', () => {
  test('宣言のスキーマに合わなくなった値・読み込まないプラグインの値・前の版の端末固有の値を、開くときに消す', async () => {
    const { setup, handle, device } = await open([localV1])
    await device.setCount(3)
    await device.setNames(['a'])
    const folder = firstCreatedFolder(setup.storage)
    await setup.host().close()
    const local = await setup.storage.openDbFile({ localOf: folder })
    try {
      await local.table(deviceValuesTableDef).saveAll([
        { plugin: 'testLocal', key: 'policy', value: 'manual' },
        { plugin: 'gone', key: 'x', value: 1 },
      ])
      await local.sql`
        INSERT INTO device_settings (plugin, key, value)
        VALUES ('gone', 'x', '1'), ('testLocal', 'undeclared', '1')
      `.execute()
    } finally {
      await local.close()
    }

    // 版 2 では count のスキーマが文字列になる
    const terminal = await setup.restart({ plugins: [localV2] })
    const [entry] = terminal.list()
    expect(entry).toMatchObject({ id: handle.id, status: 'opened' })
    const faces =
      entry?.status === 'opened'
        ? entry.handle.select({ local: localV2 })
        : null
    expect(await faces!.plugins.local.device.getCount()).toBeNull()
    expect(await faces!.plugins.local.device.getNames()).toEqual(['a'])
    await setup.host().close()
    const reopened = await setup.storage.openDbFile({ localOf: folder })
    try {
      expect(
        await reopened.sql`SELECT plugin, key FROM device_settings ORDER BY plugin, key`.fetch()
      ).toEqual([{ plugin: 'testLocal', key: 'names' }])
      expect(await reopened.table(deviceValuesTableDef).select``).toEqual([])
    } finally {
      await reopened.close()
    }
  })
})

describe('画面の側の watch', () => {
  test('watch の中で端末の部分の読む関数を呼ぶと、そのプラグインの端末固有の設定の変化で読み直す', async () => {
    const { handle, device } = await open()
    const selected = handle.select({ local: localV1 })!
    const values: (string[] | null)[] = []
    const stop = selected.watch(async (p) => await p.local.device.getNames(), {
      next: (value) => values.push(value),
      error: () => {},
    })
    await vi.waitFor(() => expect(values).toEqual([null]))
    await device.setNames(['a'])
    await vi.waitFor(() => expect(values).toEqual([null, ['a']]))
    stop()
    const errors: unknown[] = []
    const stopWrite = selected.watch(
      (p) =>
        // @ts-expect-error -- 追跡用の面に書く関数は無い
        p.local.device.setNames(['x']),
      { next: () => {}, error: (error) => errors.push(error) }
    )
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    stopWrite()
    expect(await device.getNames()).toEqual(['a'])
  })
})

describe('中身を使わないプラグイン', () => {
  test('型を外して wants を返したプラグインは、端末の部分を使わずに理由を出す', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken: PluginDefinition<any> = {
      ...localV1,
      device: () => ({
        actions: { a: async () => null },
        wants: async () => [],
      }),
    }
    const setup = await setupFileTerminal({ plugins: [broken] })
    disposes.push(() => setup.dispose())
    const { plugins } = await setup.terminal.open(unreachableSettings(), {
      local: broken,
    })
    expect(Object.keys(plugins.local.device)).toEqual([])
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('the device part is not used')
    )
  })
})
