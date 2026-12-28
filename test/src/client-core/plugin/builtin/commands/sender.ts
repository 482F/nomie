import { senderPluginDef } from '@nomie/client-core/plugin/builtin/sender/index.ts'
import { defineCommands } from '../../../../helper/generated-convergence.ts'

const senderIds = [
  '0190f4a2-0000-7000-8000-000000000001',
  '0190f4a2-0000-7000-8000-000000000002',
  '0190f4a2-0000-7000-8000-000000000003',
]
const keys = ['A', 'B', 'C'].map((c) => c.repeat(43))
const types = ['addItem', 'addFeed']

/** sender の操作の列の自動生成に使う commands。登録・取り消しと、規則に合わない登録 (ignored) を偽造する */
export const senderCommands = defineCommands(
  { sender: senderPluginDef },
  {
    users: [null, 'alice', 'bob'],
    commands: {
      async register({ terminal, user, random }) {
        // ログインしていない登録は手元で拒否される
        if (user === null) {
          return
        }
        const type = random.pick(types)!
        await terminal.plugins.sender.operator.register({
          senderId: random.pick(senderIds)!,
          publicKey: random.pick(keys)!,
          actor: `actor-${random.integer(10)}`,
          handle: `feed-${random.integer(10)}`,
          displayName: `name-${random.integer(100)}`,
          allowed:
            random.integer(2) === 0
              ? [{ plugin: 'rss', type }]
              : types.map((t) => ({ plugin: 'rss', type: t })),
        })
      },
      async revoke({ terminal, user, random }) {
        if (user === null) {
          return
        }
        await terminal.plugins.sender.operator.revoke(random.pick(senderIds)!)
      },
      /** ログインしていない取り消し (ignored) */
      async forgeRevoke({ terminal, random, forge }) {
        await forge(
          null,
          await terminal.operation.sender.revoke(random.pick(senderIds)!)
        )
      },
      async forge({ terminal, random, forge }) {
        const { operation } = terminal
        await forge('mallory', [
          ...(await operation.sender.register({
            senderId: random.pick(senderIds)!,
            publicKey: random.pick(keys)!,
            actor: 'forged',
            handle: random.pick(['Forged', 'feed-x'])!,
            displayName: 'forged',
            allowed: random.integer(2) === 0 ? [] : [{ plugin: 'rss', type: 'addItem' }],
          })),
        ])
      },
    },
  }
)
