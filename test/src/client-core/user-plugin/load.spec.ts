import { describe, expect, test } from 'vitest'
import * as pluginApi from '@nomie/client-core/plugin-api.ts'
import { WaitingError } from '@nomie/client-core/plugin/definer/index.ts'
import { InvalidPluginError } from '@nomie/client-core/user-plugin/manifest.ts'
import { createHostLoader } from '../../helper/user-plugin.ts'

describe('共有のモジュールへ書き換えて読み込む', () => {
  test('同じクラスを共有する', async () => {
    const loader = createHostLoader()
    const module = await loader.load(
      `import { WaitingError } from '@nomie/plugin-api'\nexport const shared = WaitingError`,
      {}
    )
    expect(module['shared']).toBe(WaitingError)
  })

  test('動的な import と export from も書き換える', async () => {
    const loader = createHostLoader()
    const module = await loader.load(
      `export { raw } from '@nomie/plugin-api'\nexport const lazy = await import('@nomie/plugin-api')`,
      {}
    )
    expect(module['raw']).toBe(pluginApi.raw)
    expect((module['lazy'] as typeof pluginApi).definePlugin).toBe(
      pluginApi.definePlugin
    )
  })

  test.each([
    ['相対の import', `import x from './other.js'`],
    ['共有に無い bare の import', `import { ref } from 'vue'`],
    ['subpath の import', `import x from '@nomie/plugin-api/sub'`],
    ['URL の import', `import x from 'https://example.com/x.js'`],
    ['文字列でない動的な import', `const name = 'x'; await import(name)`],
  ])('%s は評価せずに失敗する', async (_, text) => {
    const loader = createHostLoader()
    // 評価されたら大域に印を残す
    const marker = Symbol.for(`nomie.test.evaluated.${crypto.randomUUID()}`)
    await expect(
      loader.load(
        `${text}\nglobalThis[Symbol.for(${JSON.stringify(marker.description)})] = true`,
        {}
      )
    ).rejects.toThrow(InvalidPluginError)
    expect((globalThis as { [key: symbol]: unknown })[marker]).toBeUndefined()
  })

  test('評価の例外はそのまま投げる', async () => {
    const loader = createHostLoader()
    await expect(
      loader.load(`throw new RangeError('broken')`, {})
    ).rejects.toThrow(RangeError)
  })

  test('本体で vue を import する', async () => {
    const loader = createHostLoader()
    await expect(
      loader.load(`import { ref } from 'vue'\nexport const plugins = []`, {})
    ).rejects.toThrow(/'vue'/)
  })
})
