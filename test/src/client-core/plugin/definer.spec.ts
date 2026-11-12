import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { jsonObject } from '@my/util/json/schema.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import {
  createDefiner,
  definePlugin,
  UnsupportedOperationError,
} from '@nomie/client-core/plugin/definer/index.ts'
import type {
  Operation,
  OperationMeta,
  StampedOperation,
} from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../helper/client-core.ts'

// consumer が受け取った引数を記録するプラグイン
function createRecordingPluginDef() {
  const received: unknown[][] = []
  const pluginDef = definePlugin({
    definer: (createDefiner) =>
      createDefiner()
        .name('recording')
        .schema(({ string, integer }) => ({
          save: { version: 1, body: { key: string(), value: integer() } },
        }))
        .consumer({
          // 引数に注釈を書かずに、schema から型が付く
          async save(meta, body) {
            assertIsNotAny(meta).is<OperationMeta>()
            assertIsNotAny(body).is<{ key: string; value: number }>()
            received.push([meta, body])
          },
        })
        .operation({
          save: (key: string, value: number) => [{ key, value }],
        })
        .define(),
  })
  return { pluginDef, received }
}

// id の先頭 48 bit が表す作成時刻
const time = 1_700_000_000_123
const stamp = { id: uuidv7(time), lamport: 5, actor: 'X', user: 'U' }

describe('プラグインの構成', () => {
  test('name の無い定義は define() がエラーになる', () => {
    expect(() =>
      createDefiner()
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .consumer({ async a() {} })
        .operation({ a: () => [{ s: '' }] })
        .define()
    ).toThrowError('name of the plugin is not defined')
  })

  test('schema、consumer、operation の無い定義は define() がエラーになる', () => {
    expect(() => createDefiner().name('x').define()).toThrowError(
      'schema of x plugin is not defined'
    )
    expect(() =>
      createDefiner()
        .name('x')
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .operation({ a: () => [{ s: '' }] })
        .define()
    ).toThrowError('consumer of x plugin is not defined')
    expect(() =>
      createDefiner()
        .name('x')
        .schema(({ string }) => ({ a: { version: 1, body: { s: string() } } }))
        .consumer({ async a() {} })
        .define()
    ).toThrowError('operation of x plugin is not defined')
  })

  test('define() のエラーは getPlugins の失敗になる', async () => {
    const pluginDef = definePlugin({
      definer: (createDefiner) =>
        createDefiner()
          .name('invalid')
          .schema(({ string }) => ({
            a: { version: 0, body: { s: string() } },
          }))
          .consumer({ async a() {} })
          .operation({ a: () => [{ s: '' }] })
          .define(),
    })
    const error: unknown = await setupPlugins({ invalid: pluginDef }).then(
      () => undefined,
      (error: unknown) => error
    )
    // DI が `injection error: <名前>` で包み、cause に元のエラーを持つ
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('injection error: invalid')
    expect((error as Error).cause).toBeInstanceOf(Error)
    expect(((error as Error).cause as Error).message).toBe(
      'version of invalid.a must be a positive integer: 0'
    )
  })

  test('schema より前の consumer と operation は型エラー', () => {
    const definer = createDefiner().name('x')
    expect(() =>
      // @ts-expect-error -- schema の前は consumer を書けない
      definer.consumer({})
    )
    expect(() =>
      // @ts-expect-error -- schema の前は operation を書けない
      definer.operation({})
    )
  })

  test('consumer のキーの過不足は型エラーになり、型を迂回しても define() がエラーになる', () => {
    const definer = createDefiner()
      .name('x')
      .schema(({ string }) => ({
        a: { version: 1, body: { s: string() } },
        b: { version: 1, body: { s: string() } },
      }))

    expect(() =>
      definer
        // @ts-expect-error -- b の consumer が無い
        .consumer({ async a() {} })
        .operation({ a: () => [{ s: '' }], b: () => [{ s: '' }] })
        .define()
    ).toThrowError(
      'consumer of x plugin must match the types of the schema (missing: [b], extra: [])'
    )
    expect(() =>
      definer
        .consumer({
          async a() {},
          async b() {},
          // @ts-expect-error -- schema に無い type の consumer
          async c() {},
        })
        .operation({ a: () => [{ s: '' }], b: () => [{ s: '' }] })
        .define()
    ).toThrowError(
      'consumer of x plugin must match the types of the schema (missing: [], extra: [c])'
    )
  })

  test('operation のキーの過不足は型エラーになり、型を迂回しても define() がエラーになる', () => {
    const definer = createDefiner()
      .name('x')
      .schema(({ string }) => ({
        a: { version: 1, body: { s: string() } },
        b: { version: 1, body: { s: string() } },
      }))
      .consumer({ async a() {}, async b() {} })

    expect(() =>
      definer
        // @ts-expect-error -- b の operation が無い
        .operation({ a: () => [{ s: '' }] })
        .define()
    ).toThrowError(
      'operation of x plugin must match the types of the schema (missing: [b], extra: [])'
    )
    expect(() =>
      definer
        .operation({
          a: () => [{ s: '' }],
          b: () => [{ s: '' }],
          // @ts-expect-error -- schema に無い type の operation
          c: () => [{ s: '' }],
        })
        .define()
    ).toThrowError(
      'operation of x plugin must match the types of the schema (missing: [], extra: [c])'
    )
  })

  test('不正な版は define() がエラーになる', () => {
    for (const version of [0, 1.5, -1, 2 ** 53]) {
      expect(() =>
        createDefiner()
          .name('x')
          .schema(({ string }) => ({ a: { version, body: { s: string() } } }))
          .consumer({ async a() {} })
          .operation({ a: () => [{ s: '' }] })
          .define()
      ).toThrowError(`version of x.a must be a positive integer: ${version}`)
    }
  })

  test('body は object のスキーマかキーのレコードで書き、object でないスキーマは define() がエラーになる', () => {
    const plugin = createDefiner()
      .name('x')
      .schema(({ string, object }) => ({
        record: { version: 1, body: { s: string() } },
        object: { version: 2, body: object({ s: string() }) },
      }))
      .consumer({
        async record(_meta, { s }) {
          assertIsNotAny(s).is<string>()
        },
        async object(_meta, { s }) {
          assertIsNotAny(s).is<string>()
        },
      })
      .operation({
        record: () => [{ s: '' }],
        object: () => [{ s: '' }],
      })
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
      createDefiner()
        .name('x')
        // @ts-expect-error -- body は object でなければならない
        .schema(({ string }) => ({ a: { version: 1, body: string() } }))
        .consumer({ async a() {} })
        .operation({ a: () => [{}] })
        .define()
    ).toThrowError('body of x.a must be an object')
  })

  test('body のスキーマに jsonObject を含む定義は define() がエラーになる', () => {
    expect(() =>
      createDefiner()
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
        .consumer({ async a() {} })
        .operation({ a: () => [{ name: '', nested: { items: null } }] })
        .define()
    ).toThrowError('body of x.a cannot use jsonObject (at nested.items)')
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

describe('consume の前の版の検査', () => {
  // 版 2 の type を持つプラグイン
  function createVersionedPlugin(received: unknown[]) {
    return createDefiner()
      .name('x')
      .schema(({ string }) => ({
        save: { version: 2, body: { name: string() } },
      }))
      .consumer({
        async save(_meta, body) {
          received.push(body)
        },
      })
      .operation({ save: (name: string) => [{ name }] })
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
    const plugin = createVersionedPlugin(received)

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
    const plugin = createVersionedPlugin(received)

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
    const plugin = createVersionedPlugin(received)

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
    const plugin = createVersionedPlugin(received)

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
    const plugin = createDefiner()
      .name('x')
      .schema(({ string, array, integer }) => ({
        save: {
          version: 1,
          body: { name: string(), scores: array(integer()) },
        },
      }))
      .consumer({
        async save(_meta, body) {
          received.push(body)
        },
      })
      .operation({ save: (name: string) => [{ name, scores: [] }] })
      .define()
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
      await plugins.recording.operator.save('k', 1)
    ).is<Operation[]>()

    expect(operations).toStrictEqual([
      { plugin: 'recording', type: 'save', body: { key: 'k', value: 1 } },
    ])
  })

  test('operator の引数は operation の関数の引数になる', async () => {
    const { pluginDef } = createRecordingPluginDef()
    const { plugins } = await setupPlugins({ recording: pluginDef })

    expect(() =>
      plugins.recording.operator.save(
        'k',
        // @ts-expect-error -- value は number
        'wrong'
      )
    )
  })

  test('スキーマと合わない body は型エラー', () => {
    const definer = createDefiner()
      .name('x')
      .schema(({ string, integer }) => ({
        save: { version: 1, body: { key: string(), value: integer() } },
      }))
      .consumer({ async save() {} })

    definer.operation({
      // @ts-expect-error -- body に schema に無いキーがある
      save: (key: string, value: number) => [{ key, value, extra: 1 }],
    })
    definer.operation({
      // @ts-expect-error -- body のキーの値の型が違う
      save: (_key: string, value: number) => [{ key: value, value }],
    })
    definer.operation({
      // @ts-expect-error -- body のキーが足りない
      save: (key: string) => [{ key }],
    })
    definer.operation({
      // @ts-expect-error -- body は位置の配列ではない
      save: (key: string, value: number) => [[key, value]],
    })
  })
})
