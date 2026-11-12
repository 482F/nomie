import { describe, expect, test } from 'vitest'
import { createCompletionService } from '../../helper/completion.ts'

// 書きかけの位置でも、文脈の型から補完の候補が出ることを確かめる (plugin の spec の「定義と公開面の補完」)。
// LanguageService の起動に時間がかかるので、このファイルの中で 1 つを使い回す
const { completionsAt } = createCompletionService()
const timeout = 60_000

/**
 * definePlugin の定義の途中に `chain` を書いた fixture。
 * テスト用のプラグイン (failing) に依存し、索引の提供者 searchable を宣言し、tags のテーブルを持つ
 */
function definition(chain: string) {
  return `
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import { failingPluginDef } from './helper/plugin.ts'

const tags = createTableDef('tags', ({ string }) => ({ name: { type: string() } }))

export const sampleDef = definePlugin()
  .name('sample')
  .dependencies({ failing: failingPluginDef })
  .indexes({ searchable: searchableIndexDef })
  .table({ tags })
  ${chain}
  .define()
`
}

const repository = `
  .repository({
    read: ({ store }) => ({ fetchTags: () => store.table(tags).select\`\` }),
    write: ({ store }) => ({ saveTags: () => store.table(tags).saveAll([]) }),
  })`

const schema = `
  .schema(({ string }) => ({
    saveTag: { version: 1, body: { tagId: string(), name: string() } },
  }))`

const consumer = `.consumer(() => ({ async saveTag() {} }))`

describe('定義と公開面の補完', () => {
  test('スキーマの型の作り手', { timeout }, () => {
    expect(completionsAt(definition(`.schema(({ /*|*/ }) => ({}))`))).toEqual(
      expect.arrayContaining(['string', 'integer', 'ref', 'lazy'])
    )
  })

  test('consumer の type', { timeout }, () => {
    expect(
      completionsAt(definition(`${schema}.consumer(() => ({ /*|*/ }))`))
    ).toEqual(expect.arrayContaining(['saveTag']))
  })

  test('consumer の body のキー', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}.consumer(() => ({ async saveTag(meta, { /*|*/ }) {} }))`
        )
      )
    ).toEqual(expect.arrayContaining(['tagId', 'name']))
  })

  test('付帯情報', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}.consumer(() => ({ async saveTag(meta) { meta./*|*/ } }))`
        )
      ).sort()
      // seq と version は consumer に渡さない
    ).toEqual(['actor', 'id', 'lamport', 'time', 'user'])
  })

  test('operation の body のキー', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}${consumer}.operation(() => ({ saveTag: (name: string) => [{ /*|*/ }] }))`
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

  test('公開された can', { timeout }, () => {
    expect(
      completionsAt(`
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import { setupPlugins } from './helper/client-core.ts'

const { pluginRuntime, plugins } = await setupPlugins(builtinPluginDefs)
pluginRuntime.expose(plugins).tag.can./*|*/
`)
    ).toEqual(expect.arrayContaining(['saveTag']))
  })

  test('allow の type と付帯情報', { timeout }, () => {
    expect(
      completionsAt(definition(`${schema}.allow(() => ({ /*|*/ }))`))
    ).toEqual(expect.arrayContaining(['saveTag']))
    expect(
      completionsAt(
        definition(`${schema}.allow(() => ({ saveTag: ({ /*|*/ }) => true }))`)
      )
    ).toEqual(['user'])
  })

  test.each([
    [
      'consumer',
      `${schema}.consumer(({ /*|*/ }) => ({}))`,
      ['derived', 'repo'],
    ],
    [
      'operation',
      `${schema}${consumer}.operation(({ /*|*/ }) => ({}))`,
      ['plugins', 'repo'],
    ],
    ['allow', `${schema}.allow(({ /*|*/ }) => ({}))`, ['repo']],
    ['core', `.core(({ /*|*/ }) => ({}))`, ['plugins', 'repo']],
    ['query', `.query(({ /*|*/ }) => ({}))`, ['repo']],
  ])('%s が受け取るもの', { timeout }, (_, chain, expected) => {
    expect(completionsAt(definition(chain)).sort()).toEqual(expected)
  })

  test('読む側のリポジトリ', { timeout }, () => {
    const candidates = completionsAt(
      definition(`${repository}.core(({ repo }) => { repo./*|*/ })`)
    )
    expect(candidates).toEqual(expect.arrayContaining(['fetchTags']))
    expect(candidates).not.toContain('saveTags')
  })

  test('依存先面', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}${consumer}.operation(({ plugins }) => { plugins.failing./*|*/ })`
        )
      ).sort()
    ).toEqual(['core', 'operation', 'table'])
  })

  test('書き口', { timeout }, () => {
    expect(
      completionsAt(
        definition(
          `${schema}.consumer(({ derived }) => { derived.searchable./*|*/ })`
        )
      ).sort()
    ).toEqual(['put', 'remove'])
  })

  test('リポジトリの store', { timeout }, () => {
    expect(
      completionsAt(
        definition(`.repository({ read: ({ store }) => { store./*|*/ } })`)
      ).sort()
    ).toEqual(['sql', 'table'])
    expect(
      completionsAt(
        definition(`.repository({ write: ({ store }) => { store./*|*/ } })`)
      )
    ).toEqual(['table'])
  })
})
