import { describe, expect, test } from 'vitest'
import { uuidv7 } from '@my/util/id/uuidv7.ts'
import { assertIsNotAny } from '@my/util/type/test.ts'
import { builtinPluginDefs } from '@nomie/client-core/plugin/builtin/index.ts'
import type { SenderView } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import type { StampedOperation } from '@nomie/client-core/plugin/type.ts'
import { setupPlugins } from '../../../helper/client-core.ts'

async function setup({ user = null }: { user?: string | null } = {}) {
  const context = await setupPlugins(builtinPluginDefs, { user })
  return { ...context, exposed: context.pluginRuntime.expose(context.plugins) }
}

const senderId = '0190f4a2-0000-7000-8000-00000000000a'
const registerBody = (
  overrides: Partial<{ publicKey: string; actor: string; handle: string }> = {}
) => ({
  senderId,
  publicKey: 'A'.repeat(43),
  actor: 'actor-s',
  handle: 'feed',
  displayName: 'Feed',
  allowed: [{ plugin: 'rss', type: 'addItem' }],
  ...overrides,
})

/** 他の端末 (actor Y) で作られた sender の operation */
function remote(
  type: 'register' | 'revoke',
  body: object,
  props: { seq: number; lamport?: number; user?: string | null; id?: string }
): StampedOperation {
  return {
    id: props.id ?? uuidv7(),
    plugin: 'sender',
    actor: 'Y',
    seq: props.seq,
    lamport: props.lamport ?? props.seq,
    type,
    version: 1,
    user: props.user === undefined ? 'alice' : props.user,
    body: body as StampedOperation['body'],
  }
}

describe('sender', () => {
  test('登録と読み出し', async () => {
    const { exposed, plugins } = await setup({ user: 'alice' })
    await exposed.sender.operator.register(registerBody())
    const sender = await plugins.sender.core.getSender(senderId)
    expect(assertIsNotAny(sender).is<SenderView | null>()).toStrictEqual({
      senderId,
      registered: true,
      publicKey: 'A'.repeat(43),
      actor: 'actor-s',
      handle: 'feed',
      displayName: 'Feed',
      allowed: [{ plugin: 'rss', type: 'addItem' }],
      revoked: false,
    })
    expect(await plugins.sender.core.listSenders()).toStrictEqual([sender])
  })

  test('ログインしていない登録は ignored', async () => {
    const { pluginRuntime, plugins } = await setup()
    await pluginRuntime.applyReceived([
      remote('register', registerBody(), { seq: 1, user: null }),
    ])
    expect(await plugins.sender.core.listSenders()).toStrictEqual([])
  })

  test('規則に合わない登録は ignored', async () => {
    const { pluginRuntime, plugins } = await setup()
    await pluginRuntime.applyReceived([
      remote('register', registerBody({ handle: 'Feed' }), { seq: 1 }),
      remote('register', registerBody({ publicKey: 'short' }), { seq: 2 }),
      remote('register', registerBody({ publicKey: '!' + 'A'.repeat(43) }), {
        seq: 5,
      }),
      remote('register', registerBody({ publicKey: 'A'.repeat(43) + '!' }), {
        seq: 6,
      }),
      remote('register', { ...registerBody(), allowed: [] }, { seq: 3 }),
      remote(
        'register',
        {
          ...registerBody(),
          allowed: [
            { plugin: 'rss', type: 'addItem' },
            { plugin: 'rss', type: 'addItem' },
          ],
        },
        { seq: 4 }
      ),
    ])
    expect(await plugins.sender.core.listSenders()).toStrictEqual([])
  })

  test('先に届いた取り消し', async () => {
    const register = remote('register', registerBody(), { seq: 1 })
    const revoke = remote('revoke', { senderId }, { seq: 2 })
    const a = await setup()
    await a.pluginRuntime.applyReceived([revoke])
    expect(await a.plugins.sender.core.getSender(senderId)).toMatchObject({
      registered: false,
      revoked: true,
    })
    await a.pluginRuntime.applyReceived([register])
    const b = await setup()
    await b.pluginRuntime.applyReceived([register])
    await b.pluginRuntime.applyReceived([revoke])
    expect(await a.plugins.sender.core.getSender(senderId)).toStrictEqual(
      await b.plugins.sender.core.getSender(senderId)
    )
    expect(await a.plugins.sender.core.getSender(senderId)).toMatchObject({
      registered: true,
      publicKey: 'A'.repeat(43),
      revoked: true,
    })
  })

  test('重なった登録は、ログの順で前の登録が残る', async () => {
    const first = remote(
      'register',
      registerBody({ publicKey: 'A'.repeat(43) }),
      {
        seq: 1,
        lamport: 5,
      }
    )
    const second = {
      ...remote(
        'register',
        registerBody({ publicKey: 'B'.repeat(43), actor: 'actor-t' }),
        {
          seq: 1,
          lamport: 7,
        }
      ),
      actor: 'Z',
    }
    const a = await setup()
    await a.pluginRuntime.applyReceived([first])
    await a.pluginRuntime.applyReceived([second])
    const b = await setup()
    await b.pluginRuntime.applyReceived([second])
    await b.pluginRuntime.applyReceived([first])
    for (const terminal of [a, b]) {
      expect(
        await terminal.plugins.sender.core.getSender(senderId)
      ).toMatchObject({
        publicKey: 'A'.repeat(43),
        actor: 'actor-s',
      })
    }
  })

  test('どの type も、送り手が送ってよい type として宣言しない', () => {
    expect(builtinPluginDefs.sender.sendable).toStrictEqual([])
    for (const def of Object.values(builtinPluginDefs)) {
      expect(def.sendable).toStrictEqual([])
    }
  })
})
