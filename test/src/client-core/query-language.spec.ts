import { describe, expect, test } from 'vitest'
import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  normalizeTagName,
  toTagInput,
} from '@nomie/client-core/plugin/builtin/tag/name.ts'
import {
  formatQuery,
  highlightWords,
  isSameQuery,
  countShortQueryWords,
  maxQueryTerms,
  parseQuery,
  shortQueryWordWarningThreshold,
  toSearchTree,
  type Query,
  type QueryErrorReason,
} from '@nomie/client-core/query-language.ts'
import { messagesQuery } from '@nomie/client-web/src/ui/chat/ui.ts'
import { setupPlugins } from '../helper/client-core.ts'

const tag = (name: string): Query => ({ kind: 'tag', name })
const word = (text: string): Query => ({ kind: 'word', text })
const type = (value: string): Query => ({
  kind: 'prefix',
  prefix: 'type',
  value,
})
const and = (...children: Query[]): Query => ({ connection: 'and', children })
const or = (...children: Query[]): Query => ({ connection: 'or', children })
const not = (query: Query): Query => ({ not: query })

/** 解いた条件。読めなければ失敗 */
function parse(text: string): Query {
  const result = parseQuery(text)
  if (!result.succeeded) {
    throw new Error(`${result.error.reason}: ${text}`)
  }
  return result.query
}

/** 読めない理由と、その位置の文字 */
function errorOf(text: string): [QueryErrorReason, string] | null {
  const result = parseQuery(text)
  return result.succeeded
    ? null
    : [result.error.reason, text.slice(result.error.start, result.error.end)]
}

describe('spec: 検索の文字列の条件', () => {
  test.each<[string, Query]>([
    ['#Foo', tag('foo')],
    ['@type:messages', type('messages')],
    ['会議', word('会議')],
    ['"会議 資料"', word('会議 資料')],
    ['#"foo(bar)"', tag('foo(bar)')],
    ['#"Foo Bar"', tag('foo-bar')],
    ['@type:"a b"', type('a b')],
    // 記号を途中や末尾に含む値
    ['#c#', tag('c#')],
    ['#c##', tag('c##')],
    ['@type:c#', type('c#')],
    ['"https://example.com/a#b"', word('https://example.com/a#b')],
    ['a@example.com', word('a@example.com')],
    ['C#', word('C#')],
    ['F##', word('F##')],
    ["don't", word("don't")],
    ['会議、資料。', word('会議、資料。')],
    ['10:30', word('10:30')],
    ['a|b', word('a|b')],
    ['+1', word('+1')],
    ['👍', word('👍')],
    ['ラーメン', word('ラーメン')],
    ['a-b', word('a-b')],
    ['a\\b', word('a\\b')],
    ['#node.js', tag('node.js')],
    ['#c++', tag('c++')],
    ['#a_b-c/d', tag('a_b-c/d')],
    ['#コーヒー・紅茶', tag('コーヒー・紅茶')],
    ['#ﾀﾞ', tag('ダ')],
    ['#👍🏽', tag('👍🏽')],
    ['#🇯🇵', tag('🇯🇵')],
    ['#1️⃣', tag('1️⃣')],
    ['#"a:b"', tag('a:b')],
    ['#.net', tag('.net')],
    ['#"a."', tag('a.')],
    // 囲んだ値の中の記号
    ['"#a or \\"b\\" \\\\ (c)"', word('#a or "b" \\ (c)')],
    ['＂a b＂', word('a b')],
    ['"a\\＂b"', word('a＂b')],
    ['"“a”"', word('“a”')],
    ['"-a"', word('-a')],
    // ' でも囲める (もう一方の引用符は値の文字)
    ["'会議 資料'", word('会議 資料')],
    ["'a \"b\" \\'c\\' \\\\'", word('a "b" \'c\' \\')],
    ['"a \'b\'"', word("a 'b'")],
    ['＇a b＇', word('a b')],
    ["#'Foo Bar'", tag('foo-bar')],
    ["@type:'a b'", type('a b')],
    ["'ー'", word('ー')],
    ["'|'", word('|')],
    ["'「会議」'", word('「会議」')],
    ['"会議（仮）"', word('会議（仮）')],
    // 値の文字は変えない (タグの名前の規則を除く)
    ['＃Ａ', tag('a')],
    ['会議Ａ', word('会議Ａ')],
    ['＠type：Ａ', type('A')],
    ['＠type："Ａ"', type('Ａ')],
  ])('%s', (text, expected) => {
    expect(parse(text)).toStrictEqual(expected)
  })

  test('全角の記号と空白は、半角と同じに読む', () => {
    expect(
      parse('＃仕事　（＠ｔｙｐｅ：ｍｅｓｓａｇｅｓ　ｏｒ　＃個人）')
    ).toStrictEqual(parse('#仕事 (@type:messages or #個人)'))
  })
})

describe('spec: 条件の組み合わせ', () => {
  test.each<[string, Query]>([
    ['#a #b or #c', or(and(tag('a'), tag('b')), tag('c'))],
    ['#a or #b #c', or(tag('a'), and(tag('b'), tag('c')))],
    ['#a (#b or #c)', and(tag('a'), or(tag('b'), tag('c')))],
    ['(#a or #b) (#c)', and(or(tag('a'), tag('b')), tag('c'))],
    ['((#a))', tag('a')],
    ['( #a )', tag('a')],
    ['#a OR #b Or #c', or(tag('a'), tag('b'), tag('c'))],
    ['#a "or"', and(tag('a'), word('or'))],
    ['#a "and" "not"', and(tag('a'), word('and'), word('not'))],
    ['order android note', and(word('order'), word('android'), word('note'))],
    ['  #a\n#b\t', and(tag('a'), tag('b'))],
    ['', and()],
    ['　 ', and()],
    // 除外
    ['#a -#b', and(tag('a'), not(tag('b')))],
    ['#a −#b', and(tag('a'), not(tag('b')))],
    ['#a －#b', and(tag('a'), not(tag('b')))],
    ['—a ‐b', and(not(word('a')), not(word('b')))],
    ['-"c d" or -(#e #f)', or(not(word('c d')), not(and(tag('e'), tag('f'))))],
    ['-#a', not(tag('a'))],
    ['-@type:messages', not(type('messages'))],
    ["-'x'", not(word('x'))],
    ['-(-#a)', not(not(tag('a')))],
    ['a-b c-', and(word('a-b'), word('c-'))],
    ['-a or b', or(not(word('a')), word('b'))],
  ])('%j', (text, expected) => {
    expect(parse(text)).toStrictEqual(expected)
  })
})

describe('spec: 読めない文字列', () => {
  test.each<[string, QueryErrorReason, string]>([
    ['#a "b c', 'unclosedQuote', '"b c'],
    ["#a 'b c", 'unclosedQuote', "'b c"],
    ['\'a"', 'unclosedQuote', '\'a"'],
    ['"a\\"', 'unclosedQuote', '"a\\"'],
    ['#b (#a', 'unpairedParenthesis', '('],
    ['#a)', 'unpairedParenthesis', ')'],
    ['#a) #b', 'unpairedParenthesis', ')'],
    ['#a ()', 'missingCondition', ')'],
    ['#a or', 'missingCondition', ''],
    ['or #a', 'missingCondition', 'or'],
    ['#a or or #b', 'missingCondition', 'or'],
    ['(#a or) #b', 'missingCondition', ')'],
    ['(', 'missingCondition', ''],
    [')', 'missingCondition', ')'],
    ['#a # #b', 'emptyValue', '#'],
    ['#a @type: #b', 'emptyValue', '@type:'],
    ['#a ""', 'emptyValue', '""'],
    ["#a ''", 'emptyValue', "''"],
    ['#""', 'emptyValue', '#""'],
    ['#a ##', 'emptyValue', '##'],
    ['#foo(bar)', 'needsQuote', '('],
    ['会議（仮）', 'needsQuote', '（'],
    ['#a"b"', 'needsQuote', '"'],
    ['#仕事#個人', 'needsQuote', '#'],
    ['#仕事、＃個人', 'needsQuote', '、'],
    ['#仕事、 #個人', 'needsQuote', '、'],
    ['#a, #b', 'needsQuote', ','],
    ['#「会議 資料」', 'needsQuote', '「'],
    ['#a|b', 'needsQuote', '|'],
    ['#仕事・ #個人', 'needsQuote', '・'],
    ['#a. #b', 'needsQuote', '.'],
    ['#a/ #b', 'needsQuote', '/'],
    ['#a.#', 'needsQuote', '.'],
    ['#a:b', 'needsQuote', ':'],
    ['@type:messages@type:tags', 'needsQuote', '@'],
    ['#c#!', 'needsQuote', '#'],
    ['##a', 'needsQuote', '#'],
    ['@type:a#b', 'needsQuote', '#'],
    ['#“a b”', 'needsQuote', '“'],
    ['“a b”', 'needsQuote', '“'],
    ['a”', 'needsQuote', '”'],
    // 語の中の、かぎ括弧と途中の #
    ['「会議 資料」', 'needsQuote', '「'],
    ['『会議』', 'needsQuote', '『'],
    ['会議」', 'needsQuote', '」'],
    ['｢会議｣', 'needsQuote', '｢'],
    ['会議#設計', 'needsQuote', '#'],
    ['https://example.com/a#b', 'needsQuote', '#'],
    ['C#!#', 'needsQuote', '#'],
    ['"a"b', 'needsSpace', 'b'],
    ["'a'b", 'needsSpace', 'b'],
    ['(#a)#b', 'needsSpace', '#'],
    ['(#a)(#b)', 'needsSpace', '('],
    ['"a\\nb"', 'invalidEscape', '\\'],
    ['"a\\', 'invalidEscape', '\\'],
    ["'a\\\"'", 'invalidEscape', '\\'],
    ['"a\\\'"', 'invalidEscape', '\\'],
    ['#a @me', 'invalidPrefix', '@'],
    ['@:a', 'invalidPrefix', '@'],
    ['@Type:a', 'invalidPrefix', '@'],
    ['@型:a', 'invalidPrefix', '@'],
    ['#a - #b', 'missingCondition', '-'],
    ['#a -', 'missingCondition', '-'],
    ['(-)', 'missingCondition', '-'],
    ['--a', 'reserved', '-'],
    ['-−a', 'reserved', '−'],
    ['-or a', 'reserved', 'or'],
    ['-OR a', 'reserved', 'OR'],
    ['-and a', 'reserved', 'and'],
    ['-not a', 'reserved', 'not'],
    ['-ーa', 'reserved', 'ー'],
    ['-|', 'reserved', '|'],
    ['a or -', 'missingCondition', '-'],
    ['#a and #b', 'reserved', 'and'],
    ['not #a', 'reserved', 'not'],
    ['#a ＡＮＤ #b', 'reserved', 'ＡＮＤ'],
    // 囲まない語の先頭の長音符と、文字も数字も無い語
    ['ーa', 'reserved', 'ー'],
    ['#a ｰ', 'reserved', 'ｰ'],
    ['|', 'reserved', '|'],
    ['#a & #b', 'reserved', '&'],
    ['#a || #b', 'reserved', '||'],
    ['...', 'reserved', '...'],
    ['、', 'reserved', '、'],
  ])('%j は %s', (text, reason, at) => {
    expect(errorOf(text)).toStrictEqual([reason, at])
  })

  const join = (count: number) => Array(count).fill('#a').join(' or ')
  const nest = (depth: number) => '('.repeat(depth) + '#a' + ')'.repeat(depth)

  test('条件の数の上限を超えると、超えた条件を指して失敗する', () => {
    expect(errorOf(join(maxQueryTerms))).toBeNull()
    expect(parseQuery(`${join(maxQueryTerms)} or #b`)).toStrictEqual({
      succeeded: false,
      error: {
        reason: 'tooComplex',
        start: `${join(maxQueryTerms)} or `.length,
        end: `${join(maxQueryTerms)} or #b`.length,
      },
    })
  })

  test('括弧の深さの上限を超えると失敗する (極端に深くても、呼び出しの深さで落ちない)', () => {
    expect(errorOf(nest(maxQueryTerms))).toBeNull()
    expect(errorOf(nest(maxQueryTerms + 1))).toStrictEqual(['tooComplex', '('])
    expect(errorOf(nest(100000))).toStrictEqual(['tooComplex', '('])
  })
})

describe('spec: 条件から文字列を作る', () => {
  test.each<[Query, string]>([
    [tag('仕事'), '#仕事'],
    [tag('foo(bar)'), '#"foo(bar)"'],
    [tag('c#'), '#c#'],
    [tag('a#b'), '#"a#b"'],
    [tag('a、b'), '#"a、b"'],
    [tag('or'), '#or'],
    [tag('-a'), '#-a'],
    [tag('a・'), '#"a・"'],
    [type('messages'), '@type:messages'],
    [type('Ａ'), '@type:"Ａ"'],
    [word('or'), '"or"'],
    [word('ＡＮＤ'), '"ＡＮＤ"'],
    [word('order'), 'order'],
    [word('−1'), '"−1"'],
    [word('#a'), '"#a"'],
    [word('a#b'), '"a#b"'],
    [word('C#'), 'C#'],
    [word("don't"), "don't"],
    [word("'a"), '"\'a"'],
    [word('ーa'), '"ーa"'],
    [word('ラーメン'), 'ラーメン'],
    [word('|'), '"|"'],
    [word('「a」'), '"「a」"'],
    [word('a"\\＂'), '"a\\"\\\\\\＂"'],
    [and(), ''],
    [or(and(tag('a'), tag('b')), tag('c')), '#a #b or #c'],
    [and(tag('a'), or(tag('b'), tag('c'))), '#a (#b or #c)'],
    [and(tag('a'), not(or(tag('b'), tag('c')))), '#a -(#b or #c)'],
    [not(word('-x')), '-"-x"'],
    [not(not(tag('a'))), '-(-#a)'],
  ])('%j → %s', (query, text) => {
    expect(formatQuery(query)).toBe(text)
  })

  test.each<[string, Query]>([
    ['子の無い or', or()],
    ['中に子の無い or', and(tag('a'), or())],
    ['中に子の無い and', or(tag('a'), and())],
    ['子が 1 つの and', and(tag('a'))],
    ['子の無い and の除外', not(and())],
    ['規則の形でないタグの名前', tag('Foo')],
    ['空の名前', tag('')],
    ['空の値', type('')],
    ['空の語', word('')],
    ['@ に使えない名前', { kind: 'prefix', prefix: 'Type', value: 'a' }],
    [
      '多すぎる条件',
      or(...Array.from({ length: maxQueryTerms + 1 }, () => tag('a'))),
    ],
  ])('文字列に書けない条件は例外になる: %s', (_, query) => {
    expect(() => formatQuery(query)).toThrowError('cannot be written')
  })

  test('等しくない条件を見分ける', () => {
    const queries: Query[] = [
      and(),
      or(),
      and(tag('a'), tag('b')),
      or(tag('a'), tag('b')),
      and(tag('a'), tag('c')),
      and(tag('a'), tag('b'), tag('c')),
      tag('a'),
      tag('b'),
      word('a'),
      word('b'),
      not(word('a')),
      not(word('b')),
      not(not(word('a'))),
      type('a'),
      type('b'),
      { kind: 'prefix', prefix: 'a', value: 'a' },
    ]
    for (const [i, a] of queries.entries()) {
      for (const [j, b] of queries.entries()) {
        expect(isSameQuery(a, structuredClone(b)), `${i} ${j}`).toBe(i === j)
      }
    }
  })

  test('乱数の条件から作った文字列は、URL の query を通しても、解くと元の条件に等しい', () => {
    // 種を固定した乱数 (mulberry32)。落ちたときに同じ条件で試せる
    let state = 20261222
    const random = (limit: number) => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % limit
    }
    const chars = [
      ...'ab#@:、「」『｜()"\'\\-+&=%?/ 　＃＠：（）＂＇＼－“”−—.仕事🍣ーｰ\n',
      'or',
      'AND',
      'not',
    ]
    const text = () =>
      Array.from(
        { length: 1 + random(5) },
        () => chars[random(chars.length)]!
      ).join('')
    const leaf = (): Query => {
      switch (random(3)) {
        case 0:
          return tag(normalizeTagName(text()) || 'x')
        case 1:
          return { kind: 'prefix', prefix: 'a_1', value: text() }
        default:
          return word(text())
      }
    }
    const tree = (depth: number): Query => {
      const query: Query =
        depth === 0 || random(3) === 0
          ? leaf()
          : {
              connection: random(2) === 0 ? 'and' : 'or',
              children: Array.from({ length: 2 + random(2) }, () =>
                tree(depth - 1)
              ),
            }
      // 除外 (除外の除外も) を混ぜる
      return random(4) === 0 ? not(random(3) === 0 ? not(query) : query) : query
    }
    for (let i = 0; i < 20000; i++) {
      const query = tree(3)
      const search = new URLSearchParams({ q: formatQuery(query) }).toString()
      const q = new URLSearchParams(search).get('q')!
      const result = parseQuery(q)
      // 1 件ずつの expect は遅いので、違うときだけ比べて表に出す
      if (
        !result.succeeded ||
        JSON.stringify(result.query) !== JSON.stringify(query)
      ) {
        expect({ q, result }).toStrictEqual({
          q,
          result: { succeeded: true, query },
        })
      }
    }
  })
})

describe('spec: 強調する語', () => {
  test('除外の外と、偶数回の除外の中の語を、文字列の順に、同じ語を 1 つにして返す', () => {
    expect(
      highlightWords(parse('会議 #a (資料 or -議事) -(x or -(y)) 会議'))
    ).toStrictEqual(['会議', '資料', 'y'])
    expect(highlightWords(parse('#a @type:messages'))).toStrictEqual([])
  })
})

describe('spec: 検索の実行器の木にする', () => {
  /** m1 (#a #b)・m2 (#a)・m3 (#c)・m4 と、`extra` (本文とタグ) の順に投稿する */
  async function setup(extra: readonly (readonly string[])[] = []) {
    const { pluginRuntime, plugins } = await setupPlugins({
      message: messagePluginDef,
      tag: tagPluginDef,
    })
    const { message } = pluginRuntime.expose(plugins)
    const post = (text: string, ...tags: string[]) =>
      message.operator.post(
        text,
        tags.map((t) => toTagInput(t)!)
      )
    await post('m1', 'a', 'b')
    await post('m2', 'a')
    await post('m3', 'c')
    await post('m4')
    for (const [text, ...tags] of extra) {
      await post(text!, ...tags)
    }
    const texts = new Map<string, string>(
      (await message.core.getTimeline({ limit: 10 })).map(({ id, text }) => [
        id,
        text,
      ])
    )
    return {
      /** 一致した message の本文 (古い順) と、まだ使えない条件・実行器が解決できない葉 */
      async search(text: string) {
        const { tree, unusable } = toSearchTree(parse(text))
        const { records, unresolved } = await pluginRuntime.search(tree, {
          limit: 100,
        })
        expect(unresolved).toStrictEqual([])
        return {
          found: records
            .map(({ id, type }) => texts.get(id) ?? type)
            .toReversed(),
          unusable,
        }
      },
    }
  }

  test('文字列どおりに引ける', async () => {
    const { search } = await setup()
    const found = async (text: string) => (await search(text)).found
    expect(await found('#a #b or #c')).toStrictEqual(['m1', 'm3'])
    expect(await found('#a (#b or #c)')).toStrictEqual(['m1'])
    expect(await found('＃Ａ')).toStrictEqual(['m1', 'm2'])
    expect(await found('@type:messages')).toStrictEqual([
      'm1',
      'm2',
      'm3',
      'm4',
    ])
    expect((await found('')).toSorted()).toStrictEqual([
      'm1',
      'm2',
      'm3',
      'm4',
      'tags',
      'tags',
      'tags',
    ])
  })

  test('語は本文の部分一致の条件になる', async () => {
    const { search } = await setup([['定例会議'], ['雑談', 'a']])
    expect(await search('#a or 会議')).toStrictEqual({
      found: ['m1', 'm2', '定例会議', '雑談'],
      unusable: [],
    })
    expect((await search('m 1')).found).toStrictEqual(['m1'])
    expect((await search('"m 1"')).found).toStrictEqual([])
  })

  test('除外で引く', async () => {
    const { search } = await setup([
      ['会議', 'x'],
      ['雑談', 'x', 'y'],
      ['会議の資料'],
    ])
    // 同じ時刻に投稿した件の並びは ID で決まるので、並べ替えて比べる
    const found = async (text: string) => (await search(text)).found.toSorted()
    expect(await found('#x -#y')).toStrictEqual(['会議'].toSorted())
    expect(await found('@type:messages -#x')).toStrictEqual(
      ['m1', 'm2', 'm3', 'm4', '会議の資料'].toSorted()
    )
    expect(await found('@type:messages -会議')).toStrictEqual(
      ['m1', 'm2', 'm3', 'm4', '雑談'].toSorted()
    )
    expect(await found('@type:messages -(#a or 会議)')).toStrictEqual(
      ['m3', 'm4', '雑談'].toSorted()
    )
    expect(await found('@type:messages -(-#c)')).toStrictEqual(
      ['m3'].toSorted()
    )
    // 除外だけの検索は、message 以外のレコード (タグ) も返す
    expect(await found('-#a')).toStrictEqual(
      [
        'm3',
        'm4',
        '会議',
        '会議の資料',
        '雑談',
        ...Array(5).fill('tags'),
      ].toSorted()
    )
    const unusable = await search('@type:messages -@foo:1')
    expect(unusable.found.toSorted()).toStrictEqual(
      ['m1', 'm2', 'm3', 'm4', '会議', '雑談', '会議の資料'].toSorted()
    )
    expect(unusable.unusable).toStrictEqual([
      { kind: 'prefix', prefix: 'foo', value: '1' },
    ])
  })

  test('知らない @名前 は、何にも一致せず、まだ使えない条件として返る', async () => {
    const { search } = await setup()
    expect(await search('#a @foo:1')).toStrictEqual({
      found: [],
      unusable: [{ kind: 'prefix', prefix: 'foo', value: '1' }],
    })
    expect((await search('#a')).unusable).toStrictEqual([])
  })

  test('上限の数の条件は、最も広い形でも最も深い形でも検索が失敗しない', async () => {
    const { search } = await setup()
    const wide = Array(maxQueryTerms).fill('#a').join(' or ')
    let deep = '#a'
    for (let i = 1; i < maxQueryTerms; i++) {
      deep = i % 2 === 0 ? `#a or (${deep})` : `#a (${deep})`
    }
    expect((await search(wide)).found).toStrictEqual(['m1', 'm2'])
    expect((await search(deep)).found).toStrictEqual(['m1', 'm2'])
    // 括弧ごとに除外にした形 (否定の分だけ SQL の式が深くなる)
    let negated = '#a'
    for (let i = 1; i < maxQueryTerms; i++) {
      negated = i % 2 === 0 ? `#a or -(${negated})` : `#a -(${negated})`
    }
    expect((await search(negated)).found).toBeInstanceOf(Array)
  })
})

test('3 文字に満たない語の数を数える (そろえた後の符号位置で。同じ語も 1 つずつ。タグと @名前、そろえて空の語は数えない)', () => {
  expect(countShortQueryWords(parse(''))).toBe(0)
  expect(countShortQueryWords(parse('#a @type:messages'))).toBe(0)
  expect(countShortQueryWords(parse('a #b (a or "c d")'))).toBe(2)
  // 前後の空白は除き、空白の連なりは 1 つにそろえて数える
  expect(countShortQueryWords(parse('" ab "'))).toBe(1)
  expect(countShortQueryWords(parse('"a    b"'))).toBe(0)
  expect(countShortQueryWords(parse('" "'))).toBe(0)
  // ㍿ は NFKC で 4 文字、𠮷 (サロゲートペア) は 1 文字
  expect(countShortQueryWords(parse('㍿'))).toBe(0)
  expect(countShortQueryWords(parse('𠮷野'))).toBe(1)
  // わ と結合文字の濁点は、本文と同じく 1 文字の ヷ にそろえて数える
  expect(countShortQueryWords(parse('わ\u3099いん'))).toBe(0)
  expect(countShortQueryWords(parse('わ\u3099い'))).toBe(1)
  expect(shortQueryWordWarningThreshold).toBe(3)
})

test('今の URL の q (message の一覧) は、messages の type の条件として読める', () => {
  expect(parse(messagesQuery)).toStrictEqual(type('messages'))
})
