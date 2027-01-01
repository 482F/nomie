import {
  channelPluginDef,
  newChannelId,
  type Channel,
} from '@nomie/client-core/plugin/builtin/channel/index.ts'
import {
  type CommandContext,
  defineCommands,
} from '../../../../helper/generated-convergence.ts'

type Context = CommandContext<{ channel: typeof channelPluginDef }>

const users = [null, 'alice', 'bob']
const queries = ['', '#todo', '#todo or #done', 'word']
const tagInputs = [
  { name: 'todo', displayName: 'ToDo' },
  { name: 'todo', displayName: 'TODO' },
  { name: 'done', displayName: 'done' },
]

/**
 * 端末にある、削除されていないチャンネルを 1 つ選ぶ。`isTarget` を渡すと、それに合うもの。無ければ undefined。
 * 見る人によらず選ぶため、どのユーザにも見えるものと、それぞれのユーザのプライベートなものを合わせて読む
 */
async function pickChannel(
  { terminal, random }: Context,
  isTarget: (channel: Channel) => boolean = () => true
) {
  const seen = new Map<string, Channel>()
  for (const viewer of users) {
    for (const channel of await terminal.plugins.channel.core.getChannels(
      viewer
    )) {
      seen.set(channel.id, channel)
    }
  }
  return random.pick([...seen.values()].filter(isTarget))
}

/**
 * channel の操作の列の自動生成に使う commands。
 * 同じチャンネルへの変更と削除が重なるように、手元にあるチャンネルから選ぶ。
 * 偽造した operation は、他のユーザの変更と削除 (ignored) と、既にある ID の create (ログの順で前なら作った人が変わり、作り直しになる)
 */
export const channelCommands = defineCommands(
  { channel: channelPluginDef },
  {
    users,
    commands: {
      async create({ terminal, random }) {
        await terminal.plugins.channel.operator.create(
          `channel ${random.integer(100)}`,
          random.pick(queries)!,
          random.subset(tagInputs),
          random.pick([true, false])!,
          newChannelId()
        )
      },
      async update(context) {
        const { terminal, user, random } = context
        const channel = await pickChannel(
          context,
          ({ owner }) => owner === user
        )
        if (channel) {
          await terminal.plugins.channel.operator.update(
            channel.id,
            `update ${random.integer(100)}`,
            random.pick(queries)!,
            random.subset(tagInputs)
          )
        }
      },
      async delete(context) {
        const channel = await pickChannel(
          context,
          ({ owner }) => owner === context.user
        )
        if (channel) {
          await context.terminal.plugins.channel.operator.delete(channel.id)
        }
      },
      async forgeUpdate(context) {
        const channel = await pickChannel(context)
        if (channel) {
          await context.forge(
            context.random.pick([...users, 'mallory'])!,
            await context.terminal.operation.channel.update(
              channel.id,
              'forged update',
              '',
              []
            )
          )
        }
      },
      async forgeDelete(context) {
        const channel = await pickChannel(context)
        if (channel) {
          await context.forge(
            context.random.pick([...users, 'mallory'])!,
            await context.terminal.operation.channel.delete(channel.id)
          )
        }
      },
      /** 既にある ID で create を偽造する */
      async forgeCreate(context) {
        const channel = await pickChannel(context)
        if (channel) {
          const [create] = await context.terminal.operation.channel.create(
            'forged create',
            '',
            [],
            context.random.pick([true, false])!,
            null
          )
          await context.forge(context.random.pick([...users, 'mallory'])!, [
            { ...create!, body: { ...create!.body, channelId: channel.id } },
          ])
        }
      },
    },
  }
)
