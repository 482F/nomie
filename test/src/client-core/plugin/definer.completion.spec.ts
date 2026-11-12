import { describe, expect, test } from 'vitest'
import { createCompletionService } from '../../helper/completion.ts'

// 書きかけの位置でも、文脈の型から補完の候補が出ることを確かめる (plugin の spec の「定義と公開面の補完」)。
// LanguageService の起動に時間がかかるので、このファイルの中で 1 つを使い回す
const { completionsAt } = createCompletionService()
const timeout = 60_000

/** definePlugin の定義の途中に `chain` を書いた fixture */
function definition(chain: string) {
  return `
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'

export const sampleDef = definePlugin({
  definer: (createDefiner) =>
    createDefiner()
      .name('sample')
      ${chain}
      .define(),
})
`
}

const schema = `
      .schema(({ string }) => ({
        saveTag: { version: 1, body: { tagId: string(), name: string() } },
      }))`

describe('定義と公開面の補完', () => {
  test('スキーマの型の作り手', { timeout }, () => {
    expect(completionsAt(definition(`.schema(({ /*|*/ }) => ({}))`))).toEqual(
      expect.arrayContaining(['string', 'integer', 'ref', 'lazy'])
    )
  })

  test('consumer の type', { timeout }, () => {
    expect(completionsAt(definition(`${schema}.consumer({ /*|*/ })`))).toEqual(
      expect.arrayContaining(['saveTag'])
    )
  })

  test('consumer の body のキー', { timeout }, () => {
    expect(
      completionsAt(
        definition(`${schema}.consumer({ async saveTag(meta, { /*|*/ }) {} })`)
      )
    ).toEqual(expect.arrayContaining(['tagId', 'name']))
  })

  test('付帯情報', { timeout }, () => {
    expect(
      completionsAt(
        definition(`${schema}.consumer({ async saveTag(meta) { meta./*|*/ } })`)
      ).sort()
      // seq と version は consumer に渡さない
    ).toEqual(['actor', 'id', 'lamport', 'time', 'user'])
  })

  test('operation の body のキー', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}.consumer({ async saveTag() {} }).operation({ saveTag: (name: string) => [{ /*|*/ }] })`
        )
      )
    ).toEqual(expect.arrayContaining(['tagId', 'name']))
  })

  test('公開された operator', { timeout }, () => {
    expect(
      completionsAt(`
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from './helper/client-core.ts'

const { pluginRuntime, plugins } = await setupPlugins(builtinPluginDefs)
pluginRuntime.expose(plugins).tag.operator./*|*/
`)
    ).toEqual(expect.arrayContaining(['saveTag']))
  })
})
