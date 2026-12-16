import { describe, expect, test } from 'vitest'
import { createTableDef } from '@my/util/sql-store/interface.ts'
import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'
import { searchableIndexDef } from '@nomie/client-core/plugin/builtin/searchable/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  tags,
  tagsRecords,
} from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { definePlugin } from '@nomie/client-core/plugin/definer/index.ts'
import type { Queries } from '@nomie/client-core/plugin/type.ts'
import { records as searchableRecords } from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import {
  buildSearchSql,
  type SearchLeaf,
  type SearchRecord,
  type SearchTree,
} from '@nomie/client-core/search.ts'
import { setupPlugins } from '../helper/client-core.ts'
import { failingPluginDef } from '../helper/plugin.ts'

const entryTable = {
  entries: createTableDef('searchEntries', ({ string }) => ({
    id: { type: string(), notNull: true },
    body: { type: string(), notNull: true },
  })),
}
const entries = entryTable.entries.columns
const tagId = (id: string) => tags.columns.id.as(id)

/** `gated` の query の関数が待つ間に放す口 (テストが差し替える) */
let gate: { entered: () => void; released: Promise<void> } | undefined

/**
 * 検索のテスト用のプラグイン。`add` で、作成時刻を指定して searchable に登録する。tag に依存する (tag の表を読める)。
 * query は、条件の列の検査と、関数の投げる例外と、葉の関数の間の待ちを試すもの
 */
const entryPluginDef = definePlugin()
  .name('entry')
  .dependencies({ tag: tagPluginDef })
  .indexes({ searchable: searchableIndexDef })
  .table(entryTable)
  .repository({
    write: ({ store }) => ({
      async saveEntry(id: string, body: string) {
        await store
          .table(entryTable.entries)
          .saveAll([{ id: entries.id.as(id), body }])
      },
    }),
  })
  .schema(({ string, integer }) => ({
    add: {
      version: 1,
      body: { id: string(), body: string(), createdAt: integer() },
    },
  }))
  .consumer(({ repo, derived }) => ({
    async add(_meta, { id, body, createdAt }) {
      await repo.saveEntry(id, body)
      await derived.searchable.put(entryTable.entries, id, { createdAt })
    },
  }))
  .operation(() => ({
    add: (id: string, body: string, createdAt: number) => [
      { id, body, createdAt },
    ],
  }))
  .query(() => ({
    body: (body: string): Queries => [
      {
        idColumn: entries.id,
        condition: { column: entries.body, operator: 'equal', value: body },
      },
    ],
    /** 依存先 (tag) の表の条件 */
    taggedWith: (tagId: string): Queries => [
      {
        idColumn: tagsRecords.columns.recordId,
        condition: {
          column: tagsRecords.columns.tagId,
          operator: 'equal',
          value: tagId,
        },
      },
    ],
    /** 依存していないプラグイン (message) の表の条件 */
    foreign: (): Queries => [
      {
        idColumn: messages.columns.id,
        condition: {
          column: messages.columns.author,
          operator: 'equal',
          value: 'alice',
        },
      },
    ],
    /** 対象 (entries) と違う表の列の条件 */
    otherColumn: (): Queries => [
      {
        idColumn: entries.id,
        condition: {
          column: tagsRecords.columns.tagId,
          operator: 'equal',
          value: 'tag:a',
        },
      },
    ],
    /** 子の無い and / or の条件 (entries の行すべて、または何にも一致しない) */
    connected: (connection: 'and' | 'or'): Queries => [
      {
        idColumn: entries.id,
        condition: { connection, conditions: [] },
      },
    ],
    /** 本文が a か b (or)、または a でも b でもある (and) */
    bodies: (connection: 'and' | 'or', a: string, b: string): Queries => [
      {
        idColumn: entries.id,
        condition: {
          connection,
          conditions: [
            { column: entries.body, operator: 'equal', value: a },
            { column: entries.body, operator: 'equal', value: b },
          ],
        },
      },
    ],
    /** 本文の in / not in。値は配列でなくても渡す (値の検査を試す) */
    bodyIn: (operator: 'in' | 'not in', value: unknown): Queries => [
      {
        idColumn: entries.id,
        condition: { column: entries.body, operator, value },
      },
    ],
    throwing: (): Queries => {
      throw new Error('query failed')
    },
    /** 文字列の列に数を渡す (値の変換が失敗する) */
    wrongValue: (): Queries => [
      {
        idColumn: entries.id,
        condition: { column: entries.body, operator: 'equal', value: 1 },
      },
    ],
    // 型を偽って、配列でない値を返す
    notArray: () => 'not queries' as unknown as Queries,
    /** テストが放すまで待ち、何にも一致しない */
    async gated(): Promise<Queries> {
      if (gate) {
        gate.entered()
        await gate.released
      }
      return []
    },
  }))
  .define()

const pluginDefs = { tag: tagPluginDef, entry: entryPluginDef }

async function setup() {
  const context = await setupPlugins(pluginDefs, { user: 'alice' })
  const exposed = context.pluginRuntime.expose(context.plugins)
  return {
    ...context,
    exposed,
    /** タグを作り、record に付ける */
    async tag(name: string, recordId: string) {
      await exposed.tag.operator.saveTag(name, 'red')
      await exposed.tag.operator.attach(tagId(`tag:${name}`), recordId)
    },
    /** entry を作成時刻を指定して登録する */
    async add(id: string, createdAt: number, body = id) {
      await exposed.entry.operator.add(id, body, createdAt)
    },
  }
}

const hasTag = (name: string): SearchLeaf => ({
  kind: 'plugin',
  name: 'tag',
  query: 'hasTag',
  args: [name],
})
const typeOf = (typeName: string): SearchLeaf => ({
  kind: 'index',
  name: 'searchable',
  query: 'type',
  args: [typeName],
})
const entry = (query: string, ...args: unknown[]): SearchLeaf => ({
  kind: 'plugin',
  name: 'entry',
  query,
  args,
})
const and = (...children: SearchTree[]): SearchTree => ({
  connection: 'and',
  children,
})
const or = (...children: SearchTree[]): SearchTree => ({
  connection: 'or',
  children,
})

const idsOf = (records: SearchRecord[]) => records.map(({ id }) => id)

/** limit 件ずつ、前の結果の最後を before にして、最後まで読む */
async function readAll(
  search: (
    before: SearchRecord | undefined
  ) => Promise<{ records: SearchRecord[] }>
) {
  const all: SearchRecord[] = []
  for (;;) {
    const { records } = await search(all.at(-1))
    if (records.length <= 0) {
      return all
    }
    all.push(...records)
  }
}

describe('spec: 条件の木による検索', () => {
  test('タグ a の付いた e1 と付いていない e2 で、hasTag(a) と type(searchEntries) の and は e1 だけを返す', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await tag('a', 'e1')

    const { records, unresolved } = await pluginRuntime.search(
      and(hasTag('a'), typeOf('searchEntries')),
      { limit: 10 }
    )

    expect(records).toEqual([
      { source: 'entry', id: 'e1', type: 'searchEntries', createdAt: 1000 },
    ])
    expect(unresolved).toEqual([])
  })

  test('タグ a の e1 とタグ b の e2 で、hasTag(a) と hasTag(b) の or は両方を新しい順に返す', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await add('e3', 3000)
    await tag('a', 'e1')
    await tag('b', 'e2')

    const { records } = await pluginRuntime.search(
      or(hasTag('a'), hasTag('b')),
      { limit: 10 }
    )

    expect(idsOf(records)).toEqual(['e2', 'e1'])
  })

  test('タグ t と同じ ID の entry がある状態で、type(tags) はタグの行だけを返す', async () => {
    const { pluginRuntime, exposed, add } = await setup()
    await exposed.tag.operator.saveTag('t', 'red')
    await add('tag:t', 1000)

    const { records } = await pluginRuntime.search(typeOf('tags'), {
      limit: 10,
    })

    expect(records).toEqual([
      expect.objectContaining({ source: 'tag', id: 'tag:t', type: 'tags' }),
    ])
  })

  test('子の無い and は、登録されたすべてのレコード (タグを含む) を新しい順に limit 件まで返す', async () => {
    const { pluginRuntime, exposed, add } = await setup()
    await add('e1', 1000)
    await add('e2', 3000)
    await add('e3', 2000)
    await exposed.tag.operator.saveTag('a', 'red')

    const all = await pluginRuntime.search(and(), { limit: 10 })
    const limited = await pluginRuntime.search(and(), { limit: 2 })

    // タグの作成時刻は operation の時刻 (今) なので、いちばん新しい
    expect(idsOf(all.records)).toEqual(['tag:a', 'e2', 'e3', 'e1'])
    expect(idsOf(limited.records)).toEqual(['tag:a', 'e2'])
  })

  test('子の無い or は、どのレコードにも一致しない', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000)

    const { records } = await pluginRuntime.search(or(), { limit: 10 })

    expect(records).toEqual([])
  })

  test('query の条件の、子の無い and は対象の表の行すべてに一致し、子の無い or は何にも一致しない', async () => {
    const { pluginRuntime, add, exposed } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await exposed.tag.operator.saveTag('a', 'red')

    const all = await pluginRuntime.search(entry('connected', 'and'), {
      limit: 10,
    })
    const none = await pluginRuntime.search(entry('connected', 'or'), {
      limit: 10,
    })

    // entries の行だけ (タグは search_entries に無い)
    expect(idsOf(all.records)).toEqual(['e2', 'e1'])
    expect(none.records).toEqual([])
  })

  test('query の条件の and と or は、子の条件の積と和になる', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000, 'b1')
    await add('e2', 2000, 'b2')
    await add('e3', 3000, 'b3')

    const either = await pluginRuntime.search(
      entry('bodies', 'or', 'b1', 'b2'),
      { limit: 10 }
    )
    const both = await pluginRuntime.search(
      entry('bodies', 'and', 'b1', 'b2'),
      { limit: 10 }
    )

    expect(idsOf(either.records)).toEqual(['e2', 'e1'])
    expect(both.records).toEqual([])
  })

  test('query の条件の in と not in は、値の集合に入るか入らないかで一致し、空の集合では in は何にも、not in はすべてに一致する', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000, 'b1')
    await add('e2', 2000, 'b2')
    await add('e3', 3000, 'b3')
    const search = async (operator: 'in' | 'not in', value: string[]) =>
      idsOf(
        (
          await pluginRuntime.search(entry('bodyIn', operator, value), {
            limit: 10,
          })
        ).records
      )

    expect(await search('in', ['b1', 'b3'])).toEqual(['e3', 'e1'])
    expect(await search('not in', ['b1', 'b3'])).toEqual(['e2'])
    expect(await search('in', [])).toEqual([])
    expect(await search('not in', [])).toEqual(['e3', 'e2', 'e1'])
  })

  test('存在しないタグの hasTag を and の子に置くと、結果は空になる', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await tag('a', 'e1')

    const { records, unresolved } = await pluginRuntime.search(
      and(hasTag('missing'), typeOf('searchEntries')),
      { limit: 10 }
    )

    expect(records).toEqual([])
    expect(unresolved).toEqual([])
  })

  test('タグ a を付けて外した entry は、hasTag(a) で返らない (付いている印の真偽値を SQL の値にして比べる)', async () => {
    const { pluginRuntime, exposed, tag, add } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await tag('a', 'e1')
    await exposed.tag.operator.attach(tagId('tag:a'), 'e2')
    await exposed.tag.operator.detach(tagId('tag:a'), 'e2')

    const { records } = await pluginRuntime.search(hasTag('a'), {
      limit: 10,
    })

    expect(idsOf(records)).toEqual(['e1'])
  })

  test('プラグインの query の、searchable の id でない列 (依存先の tag の表) の条件は、ID の集合で一致する', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await tag('a', 'e2')

    const { records } = await pluginRuntime.search(
      entry('taggedWith', 'tag:a'),
      { limit: 10 }
    )

    expect(idsOf(records)).toEqual(['e2'])
  })

  test('Queries の要素が searchable の id でない自分の表の条件でも、ID の集合で一致する', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000, 'hello')
    await add('e2', 2000, 'bye')

    const { records } = await pluginRuntime.search(entry('body', 'hello'), {
      limit: 10,
    })

    expect(idsOf(records)).toEqual(['e1'])
  })

  test('searchable の提供者を読み込んでいなければ、検索は失敗する', async () => {
    const { pluginRuntime } = await setupPlugins({ failing: failingPluginDef })

    await expect(pluginRuntime.search(and(), { limit: 10 })).rejects.toThrow(
      'cannot search: index searchable is not loaded'
    )
  })
})

describe('spec: 検索の区切り', () => {
  test('一致する 5 件を limit 2 で、最後の要素を before に渡して読み続けると、5 件が重ならず欠けずに新しい順に返る', async () => {
    const { pluginRuntime, add } = await setup()
    for (const [i, id] of ['e1', 'e2', 'e3', 'e4', 'e5'].entries()) {
      await add(id, 1000 * (i + 1))
    }

    const all = await readAll(
      async (before) =>
        await pluginRuntime.search(typeOf('searchEntries'), {
          limit: 2,
          before,
        })
    )

    expect(idsOf(all)).toEqual(['e5', 'e4', 'e3', 'e2', 'e1'])
  })

  test('作成時刻の同じ 3 件を limit 1 で読み続けると、3 件が重ならず欠けずに ID の新しい順に返る', async () => {
    const { pluginRuntime, add } = await setup()
    await add('b', 1000)
    await add('c', 1000)
    await add('a', 1000)

    const all = await readAll(
      async (before) =>
        await pluginRuntime.search(typeOf('searchEntries'), {
          limit: 1,
          before,
        })
    )

    expect(idsOf(all)).toEqual(['c', 'b', 'a'])
  })

  test('作成時刻と ID の同じ行は、source の新しい順に並び、before で区切れる', async () => {
    const { pluginRuntime, exposed, add } = await setup()
    await exposed.tag.operator.saveTag('t', 'red')
    const [tagRow] = (await pluginRuntime.search(typeOf('tags'), { limit: 1 }))
      .records
    // entry (source の entry は tag より前) を、タグの行と同じ作成時刻と ID で登録する
    await add('tag:t', tagRow!.createdAt)

    const all = await readAll(
      async (before) => await pluginRuntime.search(and(), { limit: 1, before })
    )

    expect(all.map(({ source }) => source)).toEqual(['tag', 'entry'])
  })
})

describe('spec: 解決できない葉', () => {
  test('読み込んでいないプラグインの葉を hasTag(a) と or に並べると、タグ a のレコードが返り、unresolved にその葉が入る', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await add('e2', 2000)
    await tag('a', 'e1')

    const result = await pluginRuntime.search(
      or(
        { kind: 'plugin', name: 'reaction', query: 'reacted', args: ['+1'] },
        hasTag('a')
      ),
      { limit: 10 }
    )

    expect(idsOf(result.records)).toEqual(['e1'])
    expect(result.unresolved).toEqual([
      { kind: 'plugin', name: 'reaction', query: 'reacted' },
    ])
  })

  test('tag の query に無い関数の名前の葉は、何にも一致せず unresolved に入る', async () => {
    const { pluginRuntime, tag, add } = await setup()
    await add('e1', 1000)
    await tag('a', 'e1')

    const result = await pluginRuntime.search(
      { kind: 'plugin', name: 'tag', query: 'hasColor', args: ['red'] },
      { limit: 10 }
    )

    expect(result).toEqual({
      records: [],
      unresolved: [{ kind: 'plugin', name: 'tag', query: 'hasColor' }],
    })
  })

  test('葉の関数の名前の constructor と toString は、解決できない葉になる', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000)

    const result = await pluginRuntime.search(
      or(
        { kind: 'plugin', name: 'tag', query: 'constructor', args: [] },
        { kind: 'index', name: 'searchable', query: 'toString', args: [] }
      ),
      { limit: 10 }
    )

    expect(result).toEqual({
      records: [],
      unresolved: [
        { kind: 'plugin', name: 'tag', query: 'constructor' },
        { kind: 'index', name: 'searchable', query: 'toString' },
      ],
    })
  })

  test('種類の違う名前 (提供者の名前を plugin で、プラグインの名前を index で指す葉) は、解決できない葉になる', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000)

    const result = await pluginRuntime.search(
      or(
        { kind: 'plugin', name: 'searchable', query: 'type', args: ['tags'] },
        { kind: 'index', name: 'tag', query: 'hasTag', args: ['a'] }
      ),
      { limit: 10 }
    )

    expect(result.records).toEqual([])
    expect(result.unresolved).toEqual([
      { kind: 'plugin', name: 'searchable', query: 'type' },
      { kind: 'index', name: 'tag', query: 'hasTag' },
    ])
  })
})

describe('spec: 条件の列の検査', () => {
  test('依存していないプラグイン (message) の表の列を条件に持つ葉は、葉の名前と関数の名前を含むエラーで失敗する', async () => {
    const { pluginRuntime } = await setup()

    await expect(
      pluginRuntime.search(and(hasTag('a'), entry('foreign')), { limit: 10 })
    ).rejects.toThrow(
      /^plugin entry query foreign cannot search messages: it can read .*search_entries/
    )
  })

  test('idColumn と違う表の列を条件に持つ葉は、失敗する', async () => {
    const { pluginRuntime } = await setup()

    await expect(
      pluginRuntime.search(entry('otherColumn'), { limit: 10 })
    ).rejects.toThrow(
      'plugin entry query otherColumn cannot use column tag_records.tag_id in a condition on search_entries'
    )
  })

  test('葉の関数が例外を投げると、葉の名前を含むエラーで失敗し、cause が元の例外になる', async () => {
    const { pluginRuntime } = await setup()

    const error = await pluginRuntime
      .search(entry('throwing'), { limit: 10 })
      .then(
        () => undefined,
        (e: unknown) => e
      )

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      'cannot search by plugin entry query throwing'
    )
    expect((error as Error).cause).toEqual(new Error('query failed'))
  })

  test('条件の値が列の型に合わないと、葉の名前を含むエラーで失敗する', async () => {
    const { pluginRuntime } = await setup()

    await expect(
      pluginRuntime.search(entry('wrongValue'), { limit: 10 })
    ).rejects.toThrow('cannot search by plugin entry query wrongValue')
  })

  test('in の値が配列でなければ、葉の名前を含むエラーにする', async () => {
    const { pluginRuntime } = await setup()

    let error: unknown
    try {
      await pluginRuntime.search(entry('bodyIn', 'in', 'b1'), { limit: 10 })
    } catch (e) {
      error = e
    }

    expect(error).toEqual(
      new Error('cannot search by plugin entry query bodyIn')
    )
    expect((error as Error).cause).toEqual(
      new Error('the value of in for column body must be an array')
    )
  })

  test('葉の関数が配列を返さないと、失敗する', async () => {
    const { pluginRuntime } = await setup()

    await expect(
      pluginRuntime.search(entry('notArray'), { limit: 10 })
    ).rejects.toThrow(
      'cannot search by plugin entry query notArray: it did not return an array'
    )
  })

  test('提供者 (searchable) の query は、提供者の表を条件にできる', async () => {
    const { pluginRuntime, add } = await setup()
    await add('e1', 1000)

    const { records } = await pluginRuntime.search(
      {
        kind: 'index',
        name: 'searchable',
        query: 'createdAt',
        args: [new Date(1500).toISOString()],
      },
      { limit: 10 }
    )

    expect(idsOf(records)).toEqual(['e1'])
  })
})

describe('spec: 1 つの状態を読む', () => {
  test('1 つ目の葉の関数が待つ間に、タグを付ける operation を始めても、適用は検索が返るまで終わらず、結果はそのレコードを含まない', async () => {
    const { pluginRuntime, exposed, add } = await setup()
    await add('e1', 1000)
    await exposed.tag.operator.saveTag('a', 'red')

    let release!: () => void
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => (entered = resolve))
    gate = {
      entered,
      released: new Promise<void>((resolve) => (release = resolve)),
    }
    const events: string[] = []
    try {
      const searching = pluginRuntime
        .search(or(entry('gated'), hasTag('a')), { limit: 10 })
        .then((result) => {
          events.push('searched')
          return result
        })
      await enteredPromise
      const attaching = exposed.tag.operator
        .attach(tagId('tag:a'), 'e1')
        .then(() => events.push('attached'))
      // 適用が列に入って待つ間を作る
      await new Promise((resolve) => setTimeout(resolve, 10))
      release()
      const result = await searching
      await attaching

      expect(events).toEqual(['searched', 'attached'])
      expect(result.records).toEqual([])
    } finally {
      gate = undefined
    }
    const after = await pluginRuntime.search(hasTag('a'), { limit: 10 })
    expect(idsOf(after.records)).toEqual(['e1'])
  })
})

describe('検索の文を組む', () => {
  test('NUL を含む列の名前は、値の位置の印と区別できないので、葉の名前を含むエラーにする', () => {
    const nulTable = createTableDef('nulTable', ({ string }) => ({
      'a\u0000b': { type: string() },
    }))
    const leaf: SearchLeaf = { kind: 'plugin', name: 'p', query: 'q', args: [] }

    let error: unknown
    try {
      buildSearchSql(
        {
          leaf,
          queries: [
            {
              idColumn: searchableRecords.columns.id,
              condition: {
                column: nulTable.columns['a\u0000b'],
                operator: 'equal',
                value: 'x',
              },
            },
          ],
        },
        { limit: 10 }
      )
    } catch (e) {
      error = e
    }

    expect(error).toEqual(new Error('cannot search by plugin p query q'))
    expect((error as Error).cause).toEqual(
      new Error('identifier "a\\u0000b" contains NUL')
    )
  })
})
