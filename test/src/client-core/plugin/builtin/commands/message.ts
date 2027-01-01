import {
  messagePluginDef,
  type MessageView,
} from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import {
  type CommandContext,
  defineCommands,
} from '../../../../helper/generated-convergence.ts'

type Context = CommandContext<{
  message: typeof messagePluginDef
  tag: typeof tagPluginDef
}>

const users = [null, 'alice', 'bob']
const tagInputs = [
  { name: 'todo', displayName: 'ToDo' },
  { name: 'todo', displayName: 'TODO' },
  { name: 'done', displayName: 'done' },
]

/** 端末にある、削除されていない message を 1 つ選ぶ。`author` を渡すと、その投稿者のもの。無ければ undefined */
async function pickMessage(
  { terminal, random }: Context,
  isTarget: (message: MessageView) => boolean = () => true
) {
  const timeline = await terminal.plugins.message.core.getTimeline({
    limit: 1000,
  })
  return random.pick(timeline.filter(isTarget))
}

/** その message の版から、元にする版を 1 つ以上選ぶ (heads でない版も選ぶ) */
async function pickBases({ terminal, random }: Context, message: MessageView) {
  const versions = await terminal.plugins.message.core.getVersions(message.id)
  const ids = versions.map(({ id }) => id)
  const bases = random.subset(ids)
  return 0 < bases.length ? bases : [random.pick(ids)!]
}

/**
 * message の操作の列の自動生成に使う commands。
 * 同じ message への編集と削除が重なるように、手元にある message から選ぶ。
 * 偽造した operation は、他のユーザの編集と削除 (ignored) と、既にある ID の post (ログの順で前なら投稿者が変わり、作り直しになる)
 */
export const messageCommands = defineCommands(
  { message: messagePluginDef, tag: tagPluginDef },
  {
    users,
    commands: {
      async post({ terminal, random }) {
        await terminal.plugins.message.operator.post(
          `post ${random.integer(100)}`,
          random.subset(tagInputs),
          null
        )
      },
      /** 今の heads を元にした編集 (画面と同じ) */
      async edit(context) {
        const { terminal, user, random } = context
        const message = await pickMessage(
          context,
          ({ author }) => author === user
        )
        if (message) {
          await terminal.plugins.message.operator.edit(
            message.id,
            message.heads,
            `edit ${random.integer(100)}`
          )
        }
      },
      /** 古い版も元にする編集 */
      async editFromVersions(context) {
        const { terminal, user, random } = context
        const message = await pickMessage(
          context,
          ({ author }) => author === user
        )
        if (message) {
          await terminal.plugins.message.operator.edit(
            message.id,
            await pickBases(context, message),
            `edit from versions ${random.integer(100)}`
          )
        }
      },
      async delete(context) {
        const message = await pickMessage(
          context,
          ({ author }) => author === context.user
        )
        if (message) {
          await context.terminal.plugins.message.operator.delete(message.id)
        }
      },
      /** 投稿者かどうかによらず編集する。他人のものは手元で拒否される */
      async editAny(context) {
        const message = await pickMessage(context)
        if (message) {
          await context.terminal.plugins.message.operator.edit(
            message.id,
            message.heads,
            'edit any'
          )
        }
      },
      async toggleTag({ terminal, random }) {
        const { core, operator } = terminal.plugins.tag
        const tag = await core.getTagByName(random.pick(tagInputs)!.name)
        const [message] = await terminal.plugins.message.core.getTimeline({
          limit: 1,
        })
        if (tag && message) {
          await operator[random.pick(['attach', 'detach'] as const)!](
            tag.id,
            message.id
          )
        }
      },
      async forgeEdit(context) {
        const message = await pickMessage(context)
        if (message) {
          await context.forge(
            context.random.pick([...users, 'mallory'])!,
            await context.terminal.operation.message.edit(
              message.id,
              await pickBases(context, message),
              'forged edit'
            )
          )
        }
      },
      async forgeDelete(context) {
        const message = await pickMessage(context)
        if (message) {
          await context.forge(
            context.random.pick([...users, 'mallory'])!,
            await context.terminal.operation.message.delete(message.id)
          )
        }
      },
      /** 既にある message の ID で post を偽造する */
      async forgePost(context) {
        const message = await pickMessage(context)
        if (message) {
          const [post] = await context.terminal.operation.message.post(
            'forged post',
            [],
            null
          )
          await context.forge(context.random.pick([...users, 'mallory'])!, [
            { ...post!, body: { ...post!.body, messageId: message.id } },
          ])
        }
      },
    },
  }
)
