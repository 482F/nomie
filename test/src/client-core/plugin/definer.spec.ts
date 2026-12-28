import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { bytes, jsonObject } from '@my/util/json/schema.ts'
import {
  createTableDef,
  serializeTableDef,
} from '@my/util/sql-store/interface.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import * as searchableTable from '@nomie/client-core/plugin/builtin/searchable/table.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  createIndexTableDef,
  defineIndex,
  definePlugin,
  isIndexDefinition,
  UnsupportedOperationError,
  WaitingError,
} from '@nomie/client-core/plugin/definer/index.ts'
import type { AnyTableDef } from '@nomie/client-core/plugin/store.ts'
import type {
  Operation,
  OperationMeta,
  PluginDefinition,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../helper/client-core.ts'

/** 定義を 1 つ読み込む */
async function load<const Def extends PluginDefinition<any>>(def: Def) {
  const { plugins } = await setupPlugins({ def })
  return plugins.def
}

// consumer が受け取った引数を記録するプラグイン
function createRecordingPluginDef() {
  const received: unknown[][] = []
  const pluginDef = definePlugin()
    .name('recording')
    .schema(({ string, integer }) => ({
      save: { version: 1, body: { key: string(), value: integer() } },
    }))
    .consumer(() => ({
      // 引数に注釈を書かずに、schema から型が付く
      async save(meta, body) {
        assertIsNotAny(meta).is<OperationMeta>()
        assertIsNotAny(body).is<{ key: string; value: number }>()
        received.push([meta, body])
      },
    }))
    .operation(() => ({
      save: (key: string, value: number) => [{ key, value }],
    }))
    .define()
  return { pluginDef, received }
}

// id の先頭 48 bit が表す作成時刻
const time = 1_700_000_000_123
const stamp = { id: uuidv7(time), lamport: 5, actor: 'X', user: 'U' }

describe('プラグインの構成', () => {
  test('name の無い定義は define() がエラーになる', () => {
    expect(() =>
      definePlugin()
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{ s: '' }] }))
        .define()
    ).toThrowError('name of the plugin is not defined')
  })

  test('schema、consumer、operation の無い定義は define() がエラーになる', () => {
    expect(() => definePlugin().name('x').define()).toThrowError(
      'schema of x plugin is not defined'
    )
    expect(() =>
      definePlugin()
        .name('x')
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .operation(() => ({ a: () => [{ s: '' }] }))
        .define()
    ).toThrowError('consumer of x plugin is not defined')
    expect(() =>
      definePlugin()
        .name('x')
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .consumer(() => ({ async a() {} }))
        .define()
    ).toThrowError('operation of x plugin is not defined')
  })

  test('定義の誤りは、読み込む前の define() の呼び出しでエラーになる', () => {
    const definer = definePlugin()
      .name('invalid')
      .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
      .operation(() => ({ a: () => [{ s: '' }] }))
    const consumer = { async b() {} }

    expect(() =>
      definer
        // @ts-expect-error -- consumer のキーが schema の type と合わない
        .consumer(() => consumer)
        .define()
    ).toThrowError(
      'consumer of invalid plugin must match the types of the schema (missing: [a], extra: [b])'
    )
  })

  test('schema より前の consumer と operation は型エラー', () => {
    const definer = definePlugin().name('x')
    expect(() =>
      // @ts-expect-error -- schema の前は consumer を書けない
      definer.consumer(() => ({}))
    )
    expect(() =>
      // @ts-expect-error -- schema の前は operation を書けない
      definer.operation(() => ({}))
    )
  })

  test('consumer のキーの過不足は型エラーになり、型を迂回しても define() がエラーになる', () => {
    const definer = definePlugin()
      .name('x')
      .schema(({ string }) => ({
        a: { version: 1, body: { s: string() } },
        b: { version: 1, body: { s: string() } },
      }))

    expect(() =>
      definer
        // @ts-expect-error -- b の consumer が無い
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{ s: '' }], b: () => [{ s: '' }] }))
        .define()
    ).toThrowError(
      'consumer of x plugin must match the types of the schema (missing: [b], extra: [])'
    )
    expect(() =>
      definer
        .consumer(() => ({
          async a() {},
          async b() {},
          // @ts-expect-error -- schema に無い type の consumer
          async c() {},
        }))
        .operation(() => ({ a: () => [{ s: '' }], b: () => [{ s: '' }] }))
        .define()
    ).toThrowError(
      'consumer of x plugin must match the types of the schema (missing: [], extra: [c])'
    )
  })

  test('operation のキーの過不足は型エラーになり、型を迂回しても define() がエラーになる', () => {
    const definer = definePlugin()
      .name('x')
      .schema(({ string }) => ({
        a: { version: 1, body: { s: string() } },
        b: { version: 1, body: { s: string() } },
      }))
      .consumer(() => ({ async a() {}, async b() {} }))

    expect(() =>
      definer
        // @ts-expect-error -- b の operation が無い
        .operation(() => ({ a: () => [{ s: '' }] }))
        .define()
    ).toThrowError(
      'operation of x plugin must match the types of the schema (missing: [b], extra: [])'
    )
    expect(() =>
      definer
        .operation(() => ({
          a: () => [{ s: '' }],
          b: () => [{ s: '' }],
          // @ts-expect-error -- schema に無い type の operation
          c: () => [{ s: '' }],
        }))
        .define()
    ).toThrowError(
      'operation of x plugin must match the types of the schema (missing: [], extra: [c])'
    )
  })

  test('不正な版は define() がエラーになる', () => {
    for (const version of [0, 1.5, -1, 2 ** 53]) {
      expect(() =>
        definePlugin()
          .name('x')
          .schema(({ string }) => ({ a: { version, body: { s: string() } } }))
          .consumer(() => ({ async a() {} }))
          .operation(() => ({ a: () => [{ s: '' }] }))
          .define()
      ).toThrowError(`version of x.a must be a positive integer: ${version}`)
    }
  })

  test('body は object のスキーマかキーのレコードで書き、object でないスキーマは define() がエラーになる', () => {
    const plugin = definePlugin()
      .name('x')
      .schema(({ string, object }) => ({
        record: { version: 1, body: { s: string() } },
        object: { version: 2, body: object({ s: string() }) },
      }))
      .consumer(() => ({
        async record(_meta, { s }) {
          assertIsNotAny(s).is<string>()
        },
        async object(_meta, { s }) {
          assertIsNotAny(s).is<string>()
        },
      }))
      .operation(() => ({
        record: () => [{ s: '' }],
        object: () => [{ s: '' }],
      }))
      .define()
    expect(plugin.schema).toStrictEqual({
      record: {
        version: 1,
        body: { kind: 'object', entries: { s: { kind: 'string' } } },
      },
      object: {
        version: 2,
        body: { kind: 'object', entries: { s: { kind: 'string' } } },
      },
    })

    expect(() =>
      definePlugin()
        .name('x')
        // @ts-expect-error -- body は object でなければならない
        .schema(({ string }) => ({ a: { version: 1, body: string() } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .define()
    ).toThrowError('body of x.a must be an object')
  })

  test('body のスキーマに jsonObject を含む定義は define() がエラーになる', () => {
    expect(() =>
      definePlugin()
        .name('x')
        .schema(({ string, nullable, array, object }) => ({
          a: {
            version: 1,
            body: {
              name: string(),
              nested: object({ items: nullable(array(jsonObject())) }),
            },
          },
        }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{ name: '', nested: { items: null } }] }))
        .define()
    ).toThrowError('body of x.a cannot use jsonObject (at nested.items)')
  })

  test('body のスキーマに bytes を含む定義は define() がエラーになる', () => {
    expect(() =>
      definePlugin()
        .name('x')
        .schema(({ array }) => ({
          a: { version: 1, body: { parts: array(bytes()) } },
        }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{ parts: [] }] }))
        .define()
    ).toThrowError('body of x.a cannot use bytes (at parts)')
  })

  test('lazy を使うのに blobRefs を宣言しない定義は define() がエラーになり、blobRefs を宣言しない端末の部分は wants を返せない', () => {
    const withLazy = definePlugin()
      .name('x')
      .schema(({ nullable, lazy }) => ({
        a: { version: 1, body: { icon: nullable(lazy()) } },
      }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{ icon: null }] }))
    expect(() => withLazy.define()).toThrowError(
      'body of x.a uses lazy (at icon), but x plugin does not declare the index blobRefs'
    )

    const withDevice = definePlugin()
      .name('x')
      .schema(({ string }) => ({ a: { version: 1, body: { name: string() } } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{ name: '' }] }))
    expect(
      withDevice.device(() => ({ actions: {} })).define().device
    ).not.toBeNull()
    withDevice.device(() => ({
      actions: {},
      // @ts-expect-error -- blobRefs を宣言しないプラグインは wants を返せない
      wants: async () => [],
    }))
    withDevice.device(() => ({
      actions: {
        // @ts-expect-error -- blobRefs を宣言しないプラグインの context に refs は無い
        refs: async ({ refs }) => await refs(),
      },
    }))
  })
})

describe('operation の consume', () => {
  test('consumer は第 1 引数に { id, lamport, actor, user, time } を、第 2 引数に body を受け取る', async () => {
    const { pluginDef, received } = createRecordingPluginDef()
    const { plugins } = await setupPlugins({ recording: pluginDef })

    // ログに記録した operation (seq を持つ) をそのまま渡せる
    const operation: StampedOperation = {
      plugin: 'recording',
      type: 'save',
      version: 1,
      body: { key: 'k', value: 1 },
      ...stamp,
      seq: 3,
    }
    await plugins.recording.consume(operation)

    // time は id から導き、seq と version は consumer に渡さない
    expect(received).toStrictEqual([
      [
        { ...stamp, time },
        { key: 'k', value: 1 },
      ],
    ])
  })

  test('user が null の operation', async () => {
    const { pluginDef, received } = createRecordingPluginDef()
    const { plugins } = await setupPlugins({ recording: pluginDef })

    await plugins.recording.consume({
      plugin: 'recording',
      type: 'save',
      version: 1,
      body: { key: 'k', value: 1 },
      ...stamp,
      user: null,
    })

    expect(received).toStrictEqual([
      [
        { ...stamp, user: null, time },
        { key: 'k', value: 1 },
      ],
    ])
  })
})

describe('参照先が未着であることの表明', () => {
  test('WaitingError は Error の派生で、理由を message と reason に持つ', () => {
    const error = new WaitingError('item i-1 has not arrived')

    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(WaitingError)
    expect(error).toMatchObject({
      name: 'WaitingError',
      message: 'item i-1 has not arrived',
      reason: 'item i-1 has not arrived',
    })
    assertIsNotAny(error.reason).is<string>()
    // 派生のクラスも WaitingError として見分けられる
    class ItemWaitingError extends WaitingError {}
    expect(new ItemWaitingError('x')).toBeInstanceOf(WaitingError)
  })

  test('consumer が投げた WaitingError は、そのまま consume の reject になる', async () => {
    const plugin = await load(
      definePlugin()
        .name('x')
        .schema(() => ({ save: { version: 1, body: {} } }))
        .consumer(() => ({
          async save() {
            throw new WaitingError('not yet')
          },
        }))
        .operation(() => ({ save: () => [{}] }))
        .define()
    )

    await expect(
      plugin.consume({
        plugin: 'x',
        type: 'save',
        version: 1,
        body: {},
        ...stamp,
      })
    ).rejects.toBeInstanceOf(WaitingError)
  })
})

describe('consume の前の版の検査', () => {
  // 版 2 の type を持つプラグイン
  function createVersionedPlugin(received: unknown[]) {
    return definePlugin()
      .name('x')
      .schema(({ string }) => ({
        save: { version: 2, body: { name: string() } },
      }))
      .consumer(() => ({
        async save(_meta, body) {
          received.push(body)
        },
      }))
      .operation(() => ({ save: (name: string) => [{ name }] }))
      .define()
  }

  function rejectionOf(promise: Promise<unknown>) {
    return promise.then(
      () => {
        throw new Error('expected a rejection')
      },
      (error: unknown) => error
    )
  }

  test('存在しない type は、新しすぎる operation のエラーになり、consumer は呼ばれない', async () => {
    const received: unknown[] = []
    const plugin = await load(createVersionedPlugin(received))

    for (const type of ['unknown', 'constructor', '__proto__']) {
      const error = await rejectionOf(
        plugin.consume({
          plugin: 'x',
          type,
          version: 1,
          body: {},
          ...stamp,
        })
      )
      expect(error).toBeInstanceOf(UnsupportedOperationError)
      expect(error).toMatchObject({
        plugin: 'x',
        type,
        version: 1,
        message: `unsupported operation x.${type} version 1: there is no type named '${type}' in x plugin`,
      })
    }
    expect(received).toStrictEqual([])
  })

  test('スキーマより新しい版は、新しすぎる operation のエラーになり、consumer は呼ばれない', async () => {
    const received: unknown[] = []
    const plugin = await load(createVersionedPlugin(received))

    const error = await rejectionOf(
      plugin.consume({
        plugin: 'x',
        type: 'save',
        version: 3,
        body: { name: 'a' },
        ...stamp,
      })
    )

    expect(error).toBeInstanceOf(UnsupportedOperationError)
    expect(error).toMatchObject({
      message:
        'unsupported operation x.save version 3: the loaded schema is version 2',
    })
    expect(received).toStrictEqual([])
  })

  test('スキーマより古い版は、新しすぎる operation とは見分けられるエラーになり、consumer は呼ばれない', async () => {
    const received: unknown[] = []
    const plugin = await load(createVersionedPlugin(received))

    const error = await rejectionOf(
      plugin.consume({
        plugin: 'x',
        type: 'save',
        version: 1,
        body: { name: 'a' },
        ...stamp,
      })
    )

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(UnsupportedOperationError)
    expect(error).toMatchObject({ message: 'no upcaster for x.save version 1' })
    expect(received).toStrictEqual([])
  })

  test('版が等しければ consumer が呼ばれる', async () => {
    const received: unknown[] = []
    const plugin = await load(createVersionedPlugin(received))

    await plugin.consume({
      plugin: 'x',
      type: 'save',
      version: 2,
      body: { name: 'a' },
      ...stamp,
    })

    expect(received).toStrictEqual([{ name: 'a' }])
  })
})

describe('consume の前の body の検査', () => {
  test('スキーマに合わない body の consume はエラーになり、エラーは合わなかった位置を含み、consumer は呼ばれない', async () => {
    const received: unknown[] = []
    const pluginDef = definePlugin()
      .name('x')
      .schema(({ string, array, integer }) => ({
        save: {
          version: 1,
          body: { name: string(), scores: array(integer()) },
        },
      }))
      .consumer(() => ({
        async save(_meta, body) {
          received.push(body)
        },
      }))
      .operation(() => ({ save: (name: string) => [{ name, scores: [] }] }))
      .define()
    const plugin = await load(pluginDef)
    const consume = (body: unknown) =>
      plugin.consume({
        plugin: 'x',
        type: 'save',
        version: 1,
        body: body as StampedOperation['body'],
        ...stamp,
      })

    await expect(consume({ name: 1, scores: [] })).rejects.toThrowError(
      'invalid body of x.save at name: expected string'
    )
    await expect(consume({ name: 'a', scores: [1, 'b'] })).rejects.toThrowError(
      'invalid body of x.save at scores[1]: expected integer'
    )
    await expect(consume({ name: 'a' })).rejects.toThrowError(
      'invalid body of x.save at scores: expected array'
    )
    await expect(
      consume({ name: 'a', scores: [], extra: 1 })
    ).rejects.toThrowError('invalid body of x.save at extra: expected absent')
    await expect(consume(['a', []])).rejects.toThrowError(
      'invalid body of x.save at (root): expected object'
    )
    expect(received).toStrictEqual([])

    await consume({ name: 'a', scores: [1] })
    expect(received).toStrictEqual([{ name: 'a', scores: [1] }])
  })
})

describe('operation の生成', () => {
  test('body に付帯情報を含まない', async () => {
    const { pluginDef } = createRecordingPluginDef()
    const { plugins } = await setupPlugins({ recording: pluginDef })

    const operations = assertIsNotAny(
      await plugins.recording.operation.save('k', 1)
    ).is<Operation[]>()

    expect(operations).toStrictEqual([
      { plugin: 'recording', type: 'save', body: { key: 'k', value: 1 } },
    ])
  })

  test('operator の引数は operation の関数の引数になる', async () => {
    const { pluginDef } = createRecordingPluginDef()
    const { plugins } = await setupPlugins({ recording: pluginDef })

    expect(() =>
      plugins.recording.operation.save(
        'k',
        // @ts-expect-error -- value は number
        'wrong'
      )
    )
  })

  test('スキーマと合わない body は型エラー', () => {
    const definer = definePlugin()
      .name('x')
      .schema(({ string, integer }) => ({
        save: { version: 1, body: { key: string(), value: integer() } },
      }))
      .consumer(() => ({ async save() {} }))

    definer.operation(() => ({
      // @ts-expect-error -- body に schema に無いキーがある
      save: (key: string, value: number) => [{ key, value, extra: 1 }],
    }))
    definer.operation(() => ({
      // @ts-expect-error -- body のキーの値の型が違う
      save: (_key: string, value: number) => [{ key: value, value }],
    }))
    definer.operation(() => ({
      // @ts-expect-error -- body のキーが足りない
      save: (key: string) => [{ key }],
    }))
    definer.operation(() => ({
      // @ts-expect-error -- body は位置の配列ではない
      save: (key: string, value: number) => [[key, value]],
    }))
  })
})

describe('core と operation の関数が受け渡す値', () => {
  /** 型の検査だけに使う、schema と consumer まで書いた定義の途中 */
  function definer() {
    return definePlugin()
      .name('x')
      .schema(() => ({ save: { version: 1, body: {} } }))
      .consumer(() => ({ async save() {} }))
  }

  test('type の別名で書いた、省略できるプロパティと readonly の配列を持つオブジェクトか null を受け渡す関数は型エラーにならない', async () => {
    type Entry = {
      name: string
      note?: string
      tags: readonly string[]
      children: readonly { name: string }[]
    }
    const pluginDef = definer()
      .operation(() => ({ save: (_entry: Entry, _ids: string[]) => [{}] }))
      .core(() => ({
        find: async (name: string): Promise<Entry | null> =>
          name === '' ? null : { name, tags: [], children: [] },
        count: (entries: readonly Entry[]) => entries.length,
      }))
      .define()
    const { plugins } = await setupPlugins({ x: pluginDef })

    expect(await plugins.x.core.find('')).toBeNull()
    expect(await plugins.x.core.find('a')).toEqual({
      name: 'a',
      tags: [],
      children: [],
    })
  })

  test('引数を受け取らない callback が返すオブジェクトに、メソッドの書き方で書いた core と operation の関数も型が付く', async () => {
    // 制約を callback の戻り値の型に交差すると、この書き方で core の型引数の推論が崩れた (実装中に見つけた形)
    const pluginDef = definer()
      .operation(() => ({
        save() {
          return [{}]
        },
      }))
      .core(() => ({
        async name() {
          return 'a'
        },
        count() {
          return 1
        },
      }))
      .define()
    const { plugins } = await setupPlugins({ x: pluginDef })

    assertIsNotAny(plugins.x.core.name).is<() => Promise<string>>()
    assertIsNotAny(plugins.x.core.count).is<() => number>()
    expect(await plugins.x.core.name()).toBe('a')
  })

  test('JSON の値でない戻り値 (Date・undefined を含むもの・void・interface の型) は、core の関数ごとに型エラーになる', () => {
    interface EntryInterface {
      name: string
    }
    definer()
      .operation(() => ({ save: () => [{}] }))
      .core(() => ({
        // @ts-expect-error -- 戻り値の Date は JSON の値でない
        now: () => new Date(),
        // @ts-expect-error -- 戻り値が undefined を含む (無いことは null で表す)
        find: async (name: string) => (name === '' ? undefined : name),
        // @ts-expect-error -- 何も返さない (void)
        run: () => {},
        // @ts-expect-error -- interface の型は JSON の値の型に当てはまらない
        entry: (): EntryInterface => ({ name: 'a' }),
        ok: () => null,
      }))
  })

  test('JSON の値でない引数 (Date・省略できる引数) は、core と operation の関数ごとに型エラーになる', () => {
    definer()
      .operation(() => ({ save: () => [{}] }))
      .core(() => ({
        // @ts-expect-error -- 引数の Date は JSON の値でない
        since: (date: Date) => date.getTime(),
        // @ts-expect-error -- 省略できる引数は JSON の値でない (undefined を含む)
        list: (limit?: number) => limit ?? 10,
        ok: (limit: number) => limit,
      }))
    definer().operation(() => ({
      // @ts-expect-error -- 引数の Date は JSON の値でない
      save: (_date: Date) => [{}],
    }))
  })
})

describe('各部分が受け取るもの', () => {
  const notes = createTableDef('notes', ({ string }) => ({
    id: { type: string(), notNull: true },
    text: { type: string(), notNull: true },
  }))

  // note を保存し、書く関数を consume の外へ持ち出せるプラグイン
  function createNotePluginDef() {
    const leaked: { saveNote?: (id: string, text: string) => Promise<void> } =
      {}
    const received: { consumer?: object; core?: object } = {}
    const pluginDef = definePlugin()
      .name('note')
      .dependencies({ tag: tagPluginDef })
      .table({ notes })
      .repository({
        read: ({ store }) => ({
          fetchNotes: () => store.table(notes).select`ORDER BY text`,
          // 依存先のテーブルを読む
          fetchTagNames: async () =>
            (await store.table(tagPluginDef.table.tags).select``).map(
              ({ name }) => name
            ),
        }),
        write: ({ store }) => ({
          async saveNote(id: string, text: string) {
            await store
              .table(notes)
              .saveAll([{ id: notes.columns.id.as(id), text }])
          },
          async saveIntoOtherTable() {
            await store
              // @ts-expect-error -- 他のプラグインのテーブルは書けない
              .table(tagPluginDef.table.tags)
              .saveAll([])
          },
        }),
      })
      .schema(({ string }) => ({
        addNote: { version: 1, body: { text: string() } },
        writeOther: { version: 1, body: {} },
      }))
      .consumer((context) => {
        received.consumer = context
        const { repo } = context
        // 書く関数と読む関数の両方を受け取る
        assertIsNotAny(repo.saveNote).is<
          (id: string, text: string) => Promise<void>
        >()
        assertIsNotAny(repo.fetchNotes).is<() => Promise<unknown[]>>()
        leaked.saveNote = repo.saveNote
        return {
          async addNote({ id }, { text }) {
            await repo.saveNote(id, text)
          },
          async writeOther() {
            await repo.saveIntoOtherTable()
          },
        }
      })
      .operation(({ plugins }) => ({
        // 依存先面の operation の結果を続けて返す
        async addNote(text: string) {
          return [
            { text },
            ...(await plugins.tag.operation.saveTag(text, 'red')),
          ]
        },
        writeOther: () => [{}],
      }))
      .core((context) => {
        received.core = context
        const { repo, plugins } = context
        assertIsNotAny(repo.fetchNotes).is<() => Promise<unknown[]>>()
        assertIsNotAny(plugins.tag.core.getTagByName).is<
          (name: string) => Promise<unknown>
        >()
        return {
          getNotes: () => repo.fetchNotes(),
          getTagNames: () => repo.fetchTagNames(),
        }
      })
      .define()
    return { pluginDef, leaked, received }
  }

  test('repository の read で定義した関数に、注釈を書かずに core の repo から型が付く', async () => {
    const { plugins } = await setupPlugins(builtinPluginDefs)
    assertIsNotAny(plugins.tag.core.getTagByName).is<
      (name: string) => Promise<{ name: string; color: string } | null>
    >()
  })

  test('依存先面の operation を混ぜると、自分の operation のあとに依存先の operation が続く', async () => {
    const { pluginDef } = createNotePluginDef()
    const { plugins } = await setupPlugins({ note: pluginDef })

    const operations = await plugins.note.operation.addNote('todo')

    expect(operations.map(({ plugin, type }) => ({ plugin, type }))).toEqual([
      { plugin: 'note', type: 'addNote' },
      { plugin: 'tag', type: 'saveTag' },
    ])
  })

  test('consumer は他のプラグインを受け取らず、core の repo は読む関数だけを持つ', async () => {
    const { pluginDef, received } = createNotePluginDef()
    await setupPlugins({ note: pluginDef })

    expect(Object.keys(received.consumer ?? {}).sort()).toEqual([
      'derived',
      'repo',
    ])
    expect(Object.keys(received.core ?? {}).sort()).toEqual(['plugins', 'repo'])
    const core = received.core as { repo: object; plugins: object }
    expect(Object.keys(core.repo).sort()).toEqual([
      'fetchNotes',
      'fetchTagNames',
    ])
    // 依存先面は consume を持たない
    expect(Object.keys(core.plugins)).toEqual(['tag'])
    expect(Object.keys((core.plugins as { tag: object }).tag).sort()).toEqual([
      'core',
      'operation',
      'table',
    ])
  })

  test('consumer の引数の plugins と、core の repo の書く関数は型エラー', () => {
    definePlugin()
      .name('x')
      .dependencies({ tag: tagPluginDef })
      .repository({
        read: () => ({ read: () => 1 }),
        write: () => ({ write: () => 2 }),
      })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer((context) => {
        // @ts-expect-error -- consumer は他のプラグインを受け取らない
        void context.plugins
        return { async a() {} }
      })
      .core(({ repo }) => {
        // @ts-expect-error -- core は書く関数を受け取らない
        void repo.write
        return {}
      })
  })

  test('consume の中で書く関数で書くと完了後に読む関数で読め、tag に依存する note の core から tag のテーブル定義で select すると tag の行が返る', async () => {
    const { pluginDef } = createNotePluginDef()
    const { plugins, consume } = await setupPlugins({ note: pluginDef })

    await consume(await plugins.note.operation.addNote('todo'))

    expect(await plugins.note.core.getNotes()).toMatchObject([{ text: 'todo' }])
    expect(await plugins.note.core.getTagNames()).toEqual(['todo'])
  })

  test('consume の外で書く関数を呼ぶとエラーになり、テーブルは変わらない', async () => {
    const { pluginDef, leaked } = createNotePluginDef()
    const { plugins } = await setupPlugins({ note: pluginDef })

    await expect(leaked.saveNote?.('a', 'leaked')).rejects.toThrowError(
      'note plugin can write notes only while consuming'
    )
    expect(await plugins.note.core.getNotes()).toEqual([])
  })

  test('書く側の store に他のプラグインのテーブル定義を渡すと、consume がエラーになる', async () => {
    const { pluginDef } = createNotePluginDef()
    const { plugins, consume } = await setupPlugins({ note: pluginDef })

    await expect(
      consume(await plugins.note.operation.writeOther())
    ).rejects.toThrowError('tags is not a table declared in note plugin')
  })
})

describe('索引の提供者の構成', () => {
  const notes = createTableDef('notes', ({ string }) => ({
    id: { type: string(), notNull: true },
  }))
  const createRecordsDef = () =>
    createIndexTableDef('indexRecords', ({ string }) => ({
      id: { type: string(), notNull: true },
      type: { type: string(), notNull: true },
    }))

  test('提供者のテーブルは source 列と主キー (source, id) を持つ', () => {
    const records = createRecordsDef()
    assertIsNotAny(records.columns.source.notNull).is<true>()
    expect(serializeTableDef(records)).toStrictEqual({
      types: { id: 'string', source: 'string', type: 'string' },
      sql: [
        'CREATE TABLE "t"("id" TEXT NOT NULL,"source" TEXT NOT NULL,"type" TEXT NOT NULL,PRIMARY KEY("source","id"))STRICT',
      ],
    })
  })

  test('writer の store は提供者のテーブルだけを受け付け、行は source を含まない', () => {
    const records = createRecordsDef()
    const indexDef = defineIndex()
      .name('idx')
      .table({ records })
      .writer(({ store, source, meta }) => ({
        put(tableDef: AnyTableDef, recordId: string) {
          return store.table(records).saveAll([
            {
              id: records.columns.id.as(recordId),
              type: source.typeOf(tableDef),
            },
          ])
        },
        time: () => meta.time,
        wrong() {
          return store.table(
            // @ts-expect-error -- 提供者のテーブルではない
            searchableTable.records
          )
        },
      }))
      .define()
    assertIsNotAny(indexDef.name).is<'idx'>()
    assertIsNotAny(indexDef.table.records).is<typeof records>()
    expect(isIndexDefinition(indexDef)).toBe(true)
    expect(isIndexDefinition({ ...indexDef })).toBe(false)
  })

  test('createIndexTableDef で作っていないテーブルは define() がエラーになる', () => {
    const plain = createTableDef('plainRecords', ({ string }) => ({
      id: { type: string(), notNull: true },
      source: { type: string(), notNull: true },
    }))
    expect(() =>
      defineIndex()
        .name('idx')
        .table({ plain })
        .writer(() => ({}))
        .define()
    ).toThrowError(
      'plainRecords of idx index is not created by createIndexTableDef'
    )
  })

  test('source を含まない unique の組は define() がエラーになる', () => {
    const records = createRecordsDef()
    records.setUniques(records.columns.type)
    expect(() =>
      defineIndex()
        .name('idx')
        .table({ records })
        .writer(() => ({}))
        .define()
    ).toThrowError(
      'unique columns of indexRecords in idx index must include source: [type]'
    )
    // source を含む組は受け付ける
    const another = createRecordsDef()
    another.setUniques(another.columns.source, another.columns.type)
    expect(() =>
      defineIndex()
        .name('idx')
        .table({ another })
        .writer(() => ({}))
        .define()
    ).not.toThrowError()
  })

  test('source 列を自分で宣言するとエラーになる', () => {
    expect(() =>
      createIndexTableDef('indexRecords', ({ string }) => ({
        id: { type: string(), notNull: true },
        source: { type: string(), notNull: true },
      }))
    ).toThrowError('indexRecords cannot declare the source column')
  })

  test('name と writer の無い提供者は define() がエラーになり、型は never になる', () => {
    expect(() => {
      const def = defineIndex()
        .writer(() => ({}))
        .define()
      assertIsNotAny(def).is<never>()
    }).toThrowError('name of the index is not defined')
    expect(() => {
      const def = defineIndex().name('idx').define()
      assertIsNotAny(def).is<never>()
    }).toThrowError('writer of idx index is not defined')
  })

  test('他の持ち主のテーブルへの参照は define() がエラーになる', () => {
    const records = createIndexTableDef('indexRecords', ({ string }) => ({
      id: { type: string(), notNull: true },
      noteId: { references: notes.columns.id, notNull: true },
    }))
    expect(() =>
      defineIndex()
        .name('idx')
        .table({ records })
        .writer(() => ({}))
        .define()
    ).toThrowError(
      'indexRecords.noteId of idx index references notes.id, which is not a table of idx index'
    )
  })

  test('同じ提供者のテーブルへの参照は受け付ける', () => {
    const records = createRecordsDef()
    const words = createIndexTableDef('indexWords', ({ string }) => ({
      id: { type: string(), notNull: true },
      recordId: { references: records.columns.id, notNull: true },
    }))
    expect(() =>
      defineIndex()
        .name('idx')
        .table({ records, words })
        .writer(() => ({}))
        .define()
    ).not.toThrowError()
  })
})

describe('索引の提供者の宣言と書き口', () => {
  const indexRecords = createIndexTableDef('derivedRecords', ({ string }) => ({
    id: { type: string(), notNull: true },
    type: { type: string(), notNull: true },
  }))
  const testIndexDef = defineIndex()
    .name('testIndex')
    .table({ records: indexRecords })
    .writer(({ store, source }) => ({
      put(tableDef: AnyTableDef, recordId: string) {
        return store.table(indexRecords).saveAll([
          {
            id: indexRecords.columns.id.as(recordId),
            type: source.typeOf(tableDef),
          },
        ])
      },
      remove(recordId: string) {
        return store.table(indexRecords).delete`id = ${recordId}`
      },
    }))
    .define()
  const notes = createTableDef('notes', ({ string }) => ({
    id: { type: string(), notNull: true },
  }))

  test('consumer は書き口を derived で受け取り、注釈なしに型が付く', () => {
    const def = definePlugin()
      .name('x')
      .indexes({ searchable: testIndexDef })
      .table({ notes })
      .schema(({ string }) => ({ a: { version: 1, body: { id: string() } } }))
      .consumer(({ derived }) => ({
        async a(_meta, { id }) {
          assertIsNotAny(derived.searchable.put).is<
            (tableDef: AnyTableDef, recordId: string) => Promise<unknown>
          >()
          await derived.searchable.put(notes, id)
          // @ts-expect-error -- 宣言していない提供者
          void derived.other
        },
      }))
      .operation(() => ({ a: (id: string) => [{ id }] }))
      .define()
    assertIsNotAny(def.indexes.searchable).is<typeof testIndexDef>()
  })

  test('core は書き口を受け取らない', async () => {
    const received: { core?: object } = {}
    const def = definePlugin()
      .name('x')
      .indexes({ searchable: testIndexDef })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .core((context) => {
        received.core = context
        // @ts-expect-error -- core は書き口を受け取らない
        void context.derived
        return {}
      })
      .define()
    await setupPlugins({ x: def })
    expect((received.core as { derived?: unknown }).derived).toBeUndefined()
  })

  test('dependencies に索引の提供者を書くと型エラーになり、define() がエラーになる', () => {
    expect(() =>
      definePlugin()
        .name('x')
        .dependencies({
          // @ts-expect-error -- 索引の提供者は .indexes に書く
          searchable: testIndexDef,
        })
        .schema(() => ({ a: { version: 1, body: {} } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .define()
    ).toThrowError(
      'dependency searchable of x plugin is an index (declare it with .indexes)'
    )
  })

  test('indexes に索引の提供者でないものを書くと型エラーになり、define() がエラーになる', () => {
    expect(() =>
      definePlugin()
        .name('x')
        .indexes({
          // @ts-expect-error -- プラグインの定義は索引の提供者ではない
          tag: tagPluginDef,
        })
        .schema(() => ({ a: { version: 1, body: {} } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .define()
    ).toThrowError(
      'index tag of x plugin is not an index definition (defineIndex)'
    )
  })

  test('他のプラグインのテーブルへの参照は define() がエラーになる', () => {
    const tagNotes = createTableDef('tagNotes', ({ string }) => ({
      id: { type: string(), notNull: true },
      tagId: { references: tagPluginDef.table.tags.columns.id, notNull: true },
    }))
    expect(() =>
      definePlugin()
        .name('x')
        .dependencies({ tag: tagPluginDef })
        .table({ tagNotes })
        .schema(() => ({ a: { version: 1, body: {} } }))
        .consumer(() => ({ async a() {} }))
        .operation(() => ({ a: () => [{}] }))
        .define()
    ).toThrowError(
      'tagNotes.tagId of x plugin references tags.id, which is not a table of x plugin'
    )
  })

  test('自分のテーブルへの参照は define() がエラーにならず、読み込むと外部キーになる', async () => {
    const children = createTableDef('noteChildren', ({ string }) => ({
      id: { type: string(), notNull: true },
      noteId: { references: notes.columns.id, notNull: true },
    }))
    const def = definePlugin()
      .name('x')
      .table({ notes, children })
      .schema(() => ({ a: { version: 1, body: {} } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: () => [{}] }))
      .define()
    const { sqlStore } = await setupPlugins({ x: def })
    expect(
      await sqlStore.sql`
        SELECT "table", "from", "to" FROM pragma_foreign_key_list('note_children')
      `.fetch()
    ).toStrictEqual([{ table: 'notes', from: 'note_id', to: 'id' }])
  })
})

describe('allow の定義', () => {
  const docs = createTableDef('guardedDocs', ({ string }) => ({
    id: { type: string(), notNull: true },
    owner: { type: string() },
  }))

  // editDoc だけに allow を書き、作った user だけに編集を許すプラグイン
  function createGuardedPluginDef() {
    const consumed: string[] = []
    const received: { context?: object; meta?: object } = {}
    const pluginDef = definePlugin()
      .name('guarded')
      .table({ docs })
      .repository({
        read: ({ store }) => ({
          async fetchOwner(id: string) {
            const [doc] = await store.table(docs).select`WHERE id = ${id}`
            return doc?.owner
          },
        }),
        write: ({ store }) => ({
          async saveDoc(id: string, owner: string | null) {
            await store
              .table(docs)
              .saveAll([{ id: docs.columns.id.as(id), owner }])
          },
        }),
      })
      .schema(({ string }) => ({
        addDoc: { version: 1, body: { docId: string() } },
        editDoc: { version: 1, body: { docId: string() } },
      }))
      .consumer(({ repo }) => ({
        async addDoc({ user }, { docId }) {
          consumed.push(`addDoc ${docId}`)
          await repo.saveDoc(docId, user)
        },
        async editDoc(_meta, { docId }) {
          consumed.push(`editDoc ${docId}`)
        },
      }))
      .allow((context) => {
        received.context = context
        const { repo } = context
        assertIsNotAny(repo.fetchOwner).is<
          (id: string) => Promise<string | null | undefined>
        >()
        return {
          async editDoc(meta, body) {
            received.meta = meta
            // 注釈を書かずに、schema から body の型が付く
            assertIsNotAny(body.docId).is<string>()
            assertIsNotAny(meta.user).is<string | null>()
            return (await repo.fetchOwner(body.docId)) === meta.user
          },
        }
      })
      .operation(() => ({
        addDoc: (docId: string) => [{ docId }],
        editDoc: (docId: string) => [{ docId }],
      }))
      .define()
    return { pluginDef, consumed, received }
  }

  function guardedOperation(type: string, docId: string, user: string | null) {
    return {
      plugin: 'guarded',
      type,
      version: 1,
      body: { docId },
      id: uuidv7(),
      lamport: 1,
      actor: 'X',
      user,
    }
  }

  test('allow を書かない type は許可され、consume される', async () => {
    const { pluginDef, consumed } = createGuardedPluginDef()
    const plugin = await load(pluginDef)

    expect(
      await plugin.consume(guardedOperation('addDoc', 'd1', 'alice'))
    ).toBe('applied')
    expect(
      await plugin.allow(guardedOperation('addDoc', 'd2', null), null)
    ).toBe(true)
    expect(consumed).toEqual(['addDoc d1'])
  })

  test('allow が偽なら consumer を呼ばずに ignored を返し、真なら consume する', async () => {
    const { pluginDef, consumed } = createGuardedPluginDef()
    const plugin = await load(pluginDef)
    await plugin.consume(guardedOperation('addDoc', 'd1', 'alice'))

    const denied = await plugin.consume(
      guardedOperation('editDoc', 'd1', 'bob')
    )
    const allowed = await plugin.consume(
      guardedOperation('editDoc', 'd1', 'alice')
    )

    assertIsNotAny(denied).is<'applied' | 'ignored'>()
    expect([denied, allowed]).toEqual(['ignored', 'applied'])
    expect(consumed).toEqual(['addDoc d1', 'editDoc d1'])
    // allow だけを評価する (consumer は呼ばない)
    expect(
      await plugin.allow(guardedOperation('editDoc', 'd1', null), 'bob')
    ).toBe(false)
    expect(
      await plugin.allow(guardedOperation('editDoc', 'd1', null), 'alice')
    ).toBe(true)
    expect(consumed).toEqual(['addDoc d1', 'editDoc d1'])
  })

  test('allow の評価の前に、consume と同じく type・版・body を検査する', async () => {
    const { pluginDef } = createGuardedPluginDef()
    const plugin = await load(pluginDef)

    await expect(
      plugin.allow({ type: 'unknown', version: 1, body: {} }, null)
    ).rejects.toBeInstanceOf(UnsupportedOperationError)
    await expect(
      plugin.allow({ type: 'editDoc', version: 1, body: { docId: 1 } }, null)
    ).rejects.toThrowError(
      'invalid body of guarded.editDoc at docId: expected string'
    )
  })

  test('allow の第 1 引数は user だけを持ち、repo は読む関数だけを持つ', async () => {
    const { pluginDef, received } = createGuardedPluginDef()
    const plugin = await load(pluginDef)
    await plugin.consume(guardedOperation('editDoc', 'd1', 'alice'))

    expect(received.meta).toStrictEqual({ user: 'alice' })
    expect(Object.keys(received.context!)).toEqual(['repo'])
    // 型の上でも、user 以外の付帯情報と書く関数は参照できない
    definePlugin()
      .name('x')
      .table({ docs })
      .repository({
        write: () => ({ async save() {} }),
      })
      .schema(() => ({ run: { version: 1, body: {} } }))
      .allow(({ repo }) => {
        // @ts-expect-error -- repo に書く関数は無い
        void repo.save
        return {
          run(meta) {
            // @ts-expect-error -- 付帯情報は user だけ
            void meta.id
            // @ts-expect-error -- 付帯情報は user だけ
            void meta.lamport
            return true
          },
        }
      })
    expect((received.context as { repo: object }).repo).not.toHaveProperty(
      'saveDoc'
    )
  })

  test('allow は書き口と依存先を受け取らない', async () => {
    const received: { [key in string]: unknown } = {}
    const pluginDef = definePlugin()
      .name('x')
      .dependencies({ tag: tagPluginDef })
      .schema(() => ({ run: { version: 1, body: {} } }))
      .consumer(() => ({ async run() {} }))
      .allow((context) => {
        // @ts-expect-error -- allow に書き口は無い
        received.derived = context.derived
        // @ts-expect-error -- allow に依存先面は無い
        received.plugins = context.plugins
        return {}
      })
      .operation(() => ({ run: () => [{}] }))
      .define()

    await load(pluginDef)

    expect(received).toStrictEqual({ derived: undefined, plugins: undefined })
  })

  test('schema に無い type の allow は型エラーになり、迂回しても define() がエラーになる', () => {
    const definer = definePlugin()
      .name('x')
      .schema(() => ({ run: { version: 1, body: {} } }))
      .consumer(() => ({ async run() {} }))
      .operation(() => ({ run: () => [{}] }))

    expect(() =>
      definer
        .allow(() => ({
          run: () => true,
          // @ts-expect-error -- schema に無い type
          missing: () => true,
        }))
        .define()
    ).toThrowError(
      'allow of x plugin must be a subset of the types of the schema (extra: [missing])'
    )
  })

  test('allow を書かない定義の allow は空のオブジェクトを返す', () => {
    const { pluginDef } = createRecordingPluginDef()

    expect(pluginDef.allow({ repo: {} })).toStrictEqual({})
  })
})

describe('端末固有の設定の宣言', () => {
  const base = () =>
    definePlugin()
      .name('x')
      .schema(({ string }) => ({ a: { version: 1, body: { id: string() } } }))
      .consumer(() => ({ async a() {} }))
      .operation(() => ({ a: (id: string) => [{ id }] }))

  test('宣言は定義の deviceLocal に載り、書かなければ空', () => {
    expect(base().define().deviceLocal).toEqual({})
    const { deviceLocal } = base()
      .deviceLocal(({ integer }) => ({
        'run-count': { schema: integer(), reason: '数える' },
      }))
      .define()
    expect(Object.keys(deviceLocal)).toEqual(['run-count'])
    expect(deviceLocal['run-count']!.reason).toBe('数える')
  })

  test.each([
    [
      '大文字の鍵',
      { Key: { kind: 'string' }, reason: 'r' },
      'the key must match',
    ],
    ['数字で始まる鍵', { '1a': { kind: 'string' } }, 'the key must match'],
    ['33 文字の鍵', { ['a'.repeat(33)]: { kind: 'string' } }, 'at most 32'],
  ])('%s は define() がエラーになる', (_, keys, message) => {
    const decls = Object.fromEntries(
      Object.keys(keys)
        .filter((key) => key !== 'reason')
        .map((key) => [key, { schema: { kind: 'string' }, reason: 'r' }])
    )
    expect(() =>
      base()
        .deviceLocal(() => decls as never)
        .define()
    ).toThrowError(message)
  })

  test('17 個の鍵・空か 201 文字の理由・一番外側の nullable・jsonObject・bytes・lazy は define() がエラーになる', () => {
    const define = (decls: unknown) => () =>
      base()
        .deviceLocal(() => decls as never)
        .define()
    const string = { kind: 'string' }
    expect(
      define(
        Object.fromEntries(
          Array.from({ length: 17 }, (_, i) => [
            `k${i}`,
            { schema: string, reason: 'r' },
          ])
        )
      )
    ).toThrowError('declares 17 keys (at most 16)')
    expect(define({ a: { schema: string, reason: ' ' } })).toThrowError(
      'the reason must be'
    )
    expect(
      define({ a: { schema: string, reason: 'あ'.repeat(201) } })
    ).toThrowError('the reason must be')
    expect(
      define({ a: { schema: string, reason: 'あ'.repeat(200) } })
    ).not.toThrow()
    expect(
      define({ a: { schema: { kind: 'nullable', of: string }, reason: 'r' } })
    ).toThrowError('cannot be nullable at the top')
    for (const [schema, kind] of [
      [jsonObject(), 'jsonObject'],
      [bytes(), 'bytes'],
      [{ kind: 'array', of: { kind: 'lazy' } }, 'lazy'],
    ] as const) {
      expect(define({ a: { schema, reason: 'r' } })).toThrowError(
        `cannot use ${kind}`
      )
    }
  })

  test('端末の部分の context の deviceLocal は、宣言した鍵とその値の型だけを受け付ける', () => {
    base()
      .deviceLocal(({ integer }) => ({
        count: { schema: integer(), reason: '数える' },
      }))
      .device(() => ({
        actions: {
          async a(context) {
            assertIsNotAny(await context.deviceLocal.get('count')).is<
              number | undefined
            >()
            await context.deviceLocal.set('count', 1)
            // @ts-expect-error -- 宣言に無い鍵
            await context.deviceLocal.get('other')
            // @ts-expect-error -- 宣言のスキーマに合わない値
            await context.deviceLocal.set('count', 'one')
            return null
          },
        },
        reads: {
          async b(context) {
            // @ts-expect-error -- 読む関数の context では書けない
            await context.deviceLocal.set('count', 1)
            return null
          },
        },
      }))
  })
})
