import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { createDropBody } from '@nomie/client-core/drop-body.ts'
import type { DroppedEntry } from '@nomie/client-core/drop-check.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../helper/client-core.ts'
import { itemPluginDef } from '../helper/plugin.ts'

const senderId = '0190f4a2-0000-7000-8000-00000000000a'
const publicKey = 'P'.repeat(43)
const senderActor = 'sender-actor'

async function setup(
  allowed = [
    { plugin: 'item', type: 'addItem' },
    { plugin: 'item', type: 'addNote' },
  ]
) {
  const context = await setupPlugins(
    { ...builtinPluginDefs, item: itemPluginDef },
    { user: 'alice' }
  )
  const exposed = context.pluginRuntime.expose(context.plugins)
  const applied: { origin: string; operations: StampedOperation[] }[] = []
  context.pluginRuntime.addEventListener('applied', ({ detail }) => {
    applied.push(detail)
  })
  async function register(overrides: object = {}) {
    await exposed.sender.operator.register({
      senderId,
      publicKey,
      actor: senderActor,
      handle: 'feed',
      displayName: 'Feed',
      allowed,
      ...overrides,
    })
  }
  return { ...context, exposed, applied, register }
}

/** 送り手が作る operation (seq と lamport が等しい) */
function senderOperation(
  seq: number,
  overrides: Partial<StampedOperation> = {}
): StampedOperation {
  return {
    id: uuidv7(),
    plugin: 'item',
    actor: senderActor,
    seq,
    lamport: seq,
    type: 'addItem',
    version: 1,
    user: 'feed',
    body: { id: `i${seq}`, name: `item ${seq}` },
    ...overrides,
  }
}

function drop(
  seq: number,
  operations: StampedOperation[],
  overrides: Partial<DroppedEntry> = {}
): DroppedEntry {
  return {
    seq,
    dropperId: senderId,
    dropperPublicKey: publicKey,
    dropId: crypto.randomUUID(),
    body: createDropBody('item', operations),
    ...overrides,
  }
}

describe('applyDropped', () => {
  test('照らし合わせを通った投函の operation を記録して適用し、`applied` を出どころ dropped で出す', async () => {
    const { pluginRuntime, plugins, register, applied } = await setup()
    await register()
    applied.length = 0
    const operations = [senderOperation(1), senderOperation(2)]

    expect(
      await pluginRuntime.applyDropped([drop(1, operations)])
    ).toStrictEqual([{ result: 'accepted' }])
    expect(applied).toStrictEqual(
      operations.map((operation) => ({
        origin: 'dropped',
        operations: [operation],
      }))
    )
    expect((await plugins.item.core.getItemNames()).toSorted()).toStrictEqual([
      'item 1',
      'item 2',
    ])

    // 同じ投函を取り込み直しても、id で重複が除かれる
    applied.length = 0
    expect(
      await pluginRuntime.applyDropped([drop(2, operations)])
    ).toStrictEqual([{ result: 'accepted' }])
    expect(applied).toStrictEqual([])
  })

  test('登録の無い送り手・読み込んだ定義が宣言していない type・新しい外枠の版の投函は保留', async () => {
    const { pluginRuntime, register } = await setup()
    expect(
      await pluginRuntime.applyDropped([drop(1, [senderOperation(1)])])
    ).toStrictEqual([{ result: 'pending', reason: 'unknownSender' }])

    await register()
    expect(
      await pluginRuntime.applyDropped([
        drop(2, [
          senderOperation(1, {
            type: 'addNote',
            body: { itemId: 'i0', text: 't' },
          }),
        ]),
        drop(3, [senderOperation(2)], {
          body: { ...createDropBody('item', []), coreVersion: 2 },
        }),
      ])
    ).toStrictEqual([
      { result: 'pending', reason: 'unknownType' },
      { result: 'pending', reason: 'newerCore' },
    ])
  })

  test.each([
    [
      'publicKeyMismatch',
      () => drop(1, [senderOperation(1)], { dropperPublicKey: 'Q'.repeat(43) }),
    ],
    [
      'actorMismatch',
      () => drop(1, [senderOperation(1, { actor: 'another' })]),
    ],
    ['userMismatch', () => drop(1, [senderOperation(1, { user: 'alice' })])],
    [
      'typeNotAllowed',
      () =>
        drop(1, [
          senderOperation(1, {
            type: 'addBrokenItem',
            body: { id: 'x', name: 'x' },
          }),
        ]),
    ],
    ['lamportMismatch', () => drop(1, [senderOperation(1, { lamport: 2 })])],
    [
      'lamportMismatch',
      () => drop(1, [senderOperation(2 ** 32 + 1, { lamport: 2 ** 32 + 1 })]),
    ],
    [
      'invalidBody',
      () =>
        drop(1, [], { body: { ...createDropBody('item', []), version: 2 } }),
    ],
    ['invalidBody', () => drop(1, [], { body: null })],
    ['invalidBody', () => drop(1, [], { body: [] })],
    [
      'invalidBody',
      () =>
        drop(1, [], {
          body: { ...createDropBody('item', []), coreVersion: 0 },
        }),
    ],
    [
      'invalidBody',
      () =>
        drop(1, [], {
          body: { ...createDropBody('item', []), operations: [{ id: 'x' }] },
        }),
    ],
    [
      'invalidBody',
      () =>
        drop(1, [], {
          body: createDropBody('tag', [senderOperation(1)]),
        }),
    ],
  ])(
    '照らし合わせに合わない投函は、投函ごと捨てる (%s)',
    async (reason, make) => {
      const { pluginRuntime, register, applied } = await setup()
      await register()
      applied.length = 0
      // 合わない operation の前に合う operation があっても、投函ごと捨てる
      const bad = make()
      expect(await pluginRuntime.applyDropped([bad])).toStrictEqual([
        { result: 'rejected', reason },
      ])
      expect(applied).toStrictEqual([])
    }
  )

  test('取り消した送り手の投函は、取り消しの前に投函されたものも捨てる', async () => {
    const { pluginRuntime, register, exposed } = await setup()
    await register()
    await exposed.sender.operator.revoke(senderId)
    expect(
      await pluginRuntime.applyDropped([drop(1, [senderOperation(1)])])
    ).toStrictEqual([{ result: 'rejected', reason: 'revoked' }])
  })

  test('1 回の呼び出しの投函ごとに結果を返し、合うものだけを適用する', async () => {
    const { pluginRuntime, register, plugins } = await setup()
    await register()
    expect(
      await pluginRuntime.applyDropped([
        drop(1, [senderOperation(1)]),
        drop(2, [senderOperation(2, { user: 'alice' })]),
        drop(3, [senderOperation(3)]),
      ])
    ).toStrictEqual([
      { result: 'accepted' },
      { result: 'rejected', reason: 'userMismatch' },
      { result: 'accepted' },
    ])
    expect((await plugins.item.core.getItemNames()).toSorted()).toStrictEqual([
      'item 1',
      'item 3',
    ])
  })

  test('allowed の plugin が違う type は許していない', async () => {
    const { pluginRuntime, register } = await setup([
      { plugin: 'other', type: 'addItem' },
    ])
    await register()
    expect(
      await pluginRuntime.applyDropped([drop(1, [senderOperation(1)])])
    ).toStrictEqual([{ result: 'rejected', reason: 'typeNotAllowed' }])
  })

  test('seq と lamport が 2^32 の operation は取り込む', async () => {
    const { pluginRuntime, register } = await setup()
    await register()
    expect(
      await pluginRuntime.applyDropped([
        drop(1, [senderOperation(2 ** 32, { lamport: 2 ** 32 })]),
      ])
    ).toStrictEqual([{ result: 'accepted' }])
  })

  test('読み込んでいないプラグインの type は保留する', async () => {
    const { pluginRuntime, register } = await setup([
      { plugin: 'rss', type: 'addItem' },
    ])
    await register()
    expect(
      await pluginRuntime.applyDropped([
        drop(1, [], {
          body: createDropBody('rss', [senderOperation(1, { plugin: 'rss' })]),
        }),
      ])
    ).toStrictEqual([{ result: 'pending', reason: 'unknownType' }])
  })

  test('ログにある別の operation と (plugin, actor, seq) が重なる operation は、seqConflict を出して捨てる', async () => {
    const { pluginRuntime, register } = await setup()
    await register()
    const first = senderOperation(1)
    await pluginRuntime.applyDropped([drop(1, [first])])
    const conflicts: { existingId: string }[] = []
    pluginRuntime.addEventListener('seqConflict', ({ detail }) => {
      conflicts.push(detail)
    })
    await pluginRuntime.applyDropped([drop(2, [senderOperation(1)])])
    expect(conflicts).toStrictEqual([
      expect.objectContaining({ existingId: first.id }),
    ])
  })

  test('取り込んだ operation が applied になったら、待っていた operation を再試行する', async () => {
    const { pluginRuntime, register, plugins } = await setup()
    await register()
    // 送り手の item を待つ note (ほかの端末で、同じ user が書いた)
    await pluginRuntime.applyReceived([
      {
        id: uuidv7(),
        plugin: 'item',
        actor: 'Y',
        seq: 1,
        lamport: 5,
        type: 'addNote',
        version: 1,
        user: 'feed',
        body: { itemId: 'i1', text: 'note' },
      },
    ])
    expect(await plugins.item.core.getNotes()).toStrictEqual([])
    await pluginRuntime.applyDropped([drop(1, [senderOperation(1)])])
    expect(await plugins.item.core.getNotes()).toStrictEqual([
      expect.objectContaining({ text: 'note' }),
    ])
  })
})
