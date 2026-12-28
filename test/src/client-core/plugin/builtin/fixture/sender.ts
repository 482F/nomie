import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

const key = (c: string) => c.repeat(43)
const allowed = [{ plugin: 'rss', type: 'addItem' }]
const senderIds = ['0190f4a2-0000-7000-8000-00000000000a', '0190f4a2-0000-7000-8000-00000000000b']

/**
 * sender の収束のテストの fixture。
 * 同じ送り手の並行な登録 (同じ lamport の先勝ち)、登録のあとの取り消し、登録より先に届きうる取り消し (逆順とランダムな順)、
 * ログインしていない登録と、規則に合わない登録 (allow が拒否して ignored になる) を含む
 */
export const senderFixture = defineFixture(
  { sender: senderPluginDef },
  async ({ a, b, sync, forge }) => {
    a.setUser('alice')
    b.setUser('bob')
    // 同じ送り手の並行な登録
    await a.plugins.sender.operator.register({
      senderId: senderIds[0]!,
      publicKey: key('A'),
      actor: 'actor-a',
      handle: 'feed-a',
      displayName: 'Feed A',
      allowed,
    })
    await b.plugins.sender.operator.register({
      senderId: senderIds[0]!,
      publicKey: key('B'),
      actor: 'actor-b',
      handle: 'feed-b',
      displayName: 'Feed B',
      allowed,
    })
    await sync()

    // 別の送り手の登録と、その取り消し (逆順では取り消しが先に届く)
    await a.plugins.sender.operator.register({
      senderId: senderIds[1]!,
      publicKey: key('C'),
      actor: 'actor-c',
      handle: 'feed-c',
      displayName: '',
      allowed: [...allowed, { plugin: 'rss', type: 'addFeed' }],
    })
    await sync()
    await b.plugins.sender.operator.revoke(senderIds[1]!)
    await sync()

    // 取り消したあとの、lamport の大きい登録し直し (取り消したまま)
    await a.plugins.sender.operator.register({
      senderId: senderIds[1]!,
      publicKey: key('D'),
      actor: 'actor-d',
      handle: 'feed-d',
      displayName: 'again',
      allowed,
    })
    await sync()

    // 規則に合わない登録 (handle・公開鍵・空の allowed・重なった allowed)。どれも ignored になる
    const bad = (overrides: object) =>
      a.operation.sender.register({
        senderId: '0190f4a2-0000-7000-8000-00000000000c',
        publicKey: key('E'),
        actor: 'actor-e',
        handle: 'feed-e',
        displayName: '',
        allowed,
        ...overrides,
      })
    await forge('mallory', [
      ...(await bad({ handle: 'Feed' })),
      ...(await bad({ publicKey: 'short' })),
      ...(await bad({ allowed: [] })),
      ...(await bad({ allowed: [...allowed, ...allowed] })),
    ])
    // ログインしていない登録と取り消し。どちらも ignored になる
    await forge(null, [
      ...(await bad({})),
      ...(await a.operation.sender.revoke(senderIds[0]!)),
    ])
  }
)
