import { describe, expect, test } from 'vitest'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { TagSuggestion } from '@nomie/client-core/plugin/builtin/tag/suggest.ts'
import * as tagTable from '@nomie/client-core/plugin/builtin/tag/table.ts'
import type { Operation } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

type Context = Awaited<
  ReturnType<typeof setupPlugins<typeof builtinPluginDefs>>
>

/** 名前 (と表示名) のタグを作り、`count` 個の record に付ける。表示名は rename で変える */
async function makeTag(
  { plugins, consume }: Context,
  name: string,
  count: number,
  displayName: string | null = null
) {
  const tagId = tagTable.tags.columns.id.as(`tag:${name}`)
  await consume(await plugins.tag.operation.saveTag(name, ''))
  if (displayName !== null) {
    await consume(await plugins.tag.operation.rename(tagId, displayName))
  }
  for (let i = 0; i < count; i++) {
    await consume(await plugins.tag.operation.attach(tagId, `${name}-${i}`))
  }
  return tagId
}

/** 候補の名前と数 */
async function suggest(
  context: Context,
  input: string,
  excludedNames: string[] = [],
  limit = 8
) {
  const exposed = context.pluginRuntime.expose(context.plugins)
  const result = await exposed.tag.core.suggestTags(input, excludedNames, limit)
  assertIsNotAny(result).is<TagSuggestion[]>()
  return result.map(({ name, count }) => [name, count])
}

describe('タグの候補', () => {
  test('前方一致を先に、含むものを後に、それぞれ付いている数の多い順・名前の順に返す', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'todo', 2)
    await makeTag(context, 'today', 1)
    await makeTag(context, 'my-todo', 3)
    await makeTag(context, 'topic', 0)
    await makeTag(context, 'tone', 0)
    await makeTag(context, 'other', 5)

    expect(await suggest(context, 'To')).toStrictEqual([
      ['todo', 2],
      ['today', 1],
      ['tone', 0],
      ['topic', 0],
      ['my-todo', 3],
    ])
  })

  test('一致の強さと数が同じなら、作った順によらず名前の順に並べる', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    for (const name of ['xe', 'xc', 'xa', 'xd', 'xb']) {
      await makeTag(context, name, 1)
    }

    expect((await suggest(context, 'x')).map(([name]) => name)).toStrictEqual([
      'xa',
      'xb',
      'xc',
      'xd',
      'xe',
    ])
  })

  test('名前か表示名の片方だけが合っても候補に出し、前方一致はどちらか片方で決める', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'abc-y', 0, 'Other')
    await makeTag(context, 'zzz', 0, 'abc-first')
    await makeTag(context, 'mmm-abc', 0, 'Other2')
    await makeTag(context, 'www', 0, 'x-abc')

    expect(await suggest(context, 'abc')).toStrictEqual([
      ['abc-y', 0],
      ['zzz', 0],
      ['mmm-abc', 0],
      ['www', 0],
    ])
  })

  test('表示名・全角・空白・かなをそろえて引く', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'dsgn', 0, 'Design')
    await makeTag(context, 'カタカナ', 0)
    await makeTag(context, '買い物-リスト', 0)

    expect(await suggest(context, 'des')).toStrictEqual([['dsgn', 0]])
    expect(await suggest(context, 'ＤＥＳ')).toStrictEqual([['dsgn', 0]])
    expect(await suggest(context, 'かた')).toStrictEqual([['カタカナ', 0]])
    expect(await suggest(context, '#物 リ')).toStrictEqual([
      ['買い物-リスト', 0],
    ])
  })

  test('空の入力はすべてのタグを付いている数の多い順に返し、除く名前と上限を守る', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'a', 3)
    await makeTag(context, 'b', 2)
    await makeTag(context, 'c', 1)

    expect(await suggest(context, '#')).toStrictEqual([
      ['a', 3],
      ['b', 2],
      ['c', 1],
    ])
    expect(await suggest(context, '', ['a'], 1)).toStrictEqual([['b', 2]])
    expect(await suggest(context, '', [], 0)).toStrictEqual([])
  })

  test('外した組は数えない', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    const tagId = await makeTag(context, 'a', 2)
    await context.consume(
      await context.plugins.tag.operation.detach(tagId, 'a-0')
    )

    expect(await suggest(context, 'a')).toStrictEqual([['a', 1]])
  })

  test('名前が規則の形でないタグ (他の版の端末が作ったもの) は返さない', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'abc', 0)
    // allow は版によらない部分だけを見るので、大文字の名前のタグも受信すれば手元に入る
    await context.consume([
      {
        plugin: 'tag',
        type: 'saveTag',
        body: { tagId: 'tag:ABD', name: 'ABD', color: '' },
      } as Operation,
    ])

    expect(await suggest(context, 'ab')).toStrictEqual([['abc', 0]])
  })

  test('一致したタグが多いときも数を数えて並べる', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    const saves: Operation[] = []
    for (let i = 0; i < 600; i++) {
      saves.push(
        ...(await context.plugins.tag.operation.saveTag(
          `x${String(i).padStart(3, '0')}`,
          ''
        ))
      )
    }
    await context.consume(saves)
    const tagId = tagTable.tags.columns.id.as('tag:x599')
    await context.consume([
      ...(await context.plugins.tag.operation.attach(tagId, 'r1')),
      ...(await context.plugins.tag.operation.attach(tagId, 'r2')),
    ])

    expect(await suggest(context, 'x', [], 2)).toStrictEqual([
      ['x599', 2],
      ['x000', 0],
    ])
  })

  test('一致しなければ空', async () => {
    const context = await setupPlugins(builtinPluginDefs)
    await makeTag(context, 'a', 1)

    expect(await suggest(context, 'zz')).toStrictEqual([])
  })
})
