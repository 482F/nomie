import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import type { Tag } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import {
  type CommandContext,
  defineCommands,
} from '../../../../helper/generated-convergence.ts'

type Context = CommandContext<{ tag: typeof tagPluginDef }>

// 同じ名前・同じ record に操作が重なるように、少ない候補から選ぶ
const tagNames = ['todo', 'done']
const recordIds = ['record-1', 'record-2']
const colors = ['', 'red', 'blue']

/** 端末にあるタグを 1 つ選ぶ。無ければ undefined */
async function pickTag({ terminal, random }: Context) {
  const tags: Tag[] = []
  for (const name of tagNames) {
    const tag = await terminal.plugins.tag.core.getTagByName(name)
    if (tag) {
      tags.push(tag)
    }
  }
  return random.pick(tags)
}

/**
 * tag の操作の列の自動生成に使う commands。
 * 偽造した operation は、規則に合うが順序の前に入るものと、allow が拒否するもの (ID と名前の合わない saveTag、規則に合わない表示名。ignored)
 */
export const tagCommands = defineCommands(
  { tag: tagPluginDef },
  {
    users: [null],
    commands: {
      async saveTag({ terminal, random }) {
        await terminal.plugins.tag.operator.saveTag(
          random.pick(tagNames)!,
          random.pick(colors)!
        )
      },
      async initDisplayName(context) {
        const tag = await pickTag(context)
        if (tag) {
          await context.terminal.plugins.tag.operator.initDisplayName(
            tag.id,
            `init-${context.random.integer(100)}`
          )
        }
      },
      async rename(context) {
        const tag = await pickTag(context)
        if (tag) {
          await context.terminal.plugins.tag.operator.rename(
            tag.id,
            `rename-${context.random.integer(100)}`
          )
        }
      },
      async attach(context) {
        const tag = await pickTag(context)
        if (tag) {
          await context.terminal.plugins.tag.operator.attach(
            tag.id,
            context.random.pick(recordIds)!
          )
        }
      },
      async detach(context) {
        const tag = await pickTag(context)
        if (tag) {
          await context.terminal.plugins.tag.operator.detach(
            tag.id,
            context.random.pick(recordIds)!
          )
        }
      },
      /** 規則に合う operation を、順序の前にも入る lamport で受信する */
      async forge(context) {
        const { terminal, random, forge } = context
        const tag = await pickTag(context)
        if (!tag) {
          return
        }
        const { operation } = terminal
        await forge(null, [
          ...(await operation.tag.saveTag(tag.name, random.pick(colors)!)),
          ...(await operation.tag.initDisplayName(tag.id, 'forged init')),
          ...(await operation.tag.rename(tag.id, 'forged rename')),
          ...(await operation.tag.detach(tag.id, random.pick(recordIds)!)),
        ])
      },
      /** allow が拒否する operation (ignored) を受信する */
      async forgeInvalid(context) {
        const tag = await pickTag(context)
        if (!tag) {
          return
        }
        const { terminal, forge } = context
        const [save] = await terminal.operation.tag.saveTag('forged', 'black')
        const [init] = await terminal.operation.tag.initDisplayName(
          tag.id,
          'ok'
        )
        const [rename] = await terminal.operation.tag.rename(tag.id, 'ok')
        await forge(null, [
          { ...save!, body: { ...save!.body, tagId: tag.id } },
          { ...init!, body: { ...init!.body, displayName: '#evil' } },
          { ...rename!, body: { ...rename!.body, displayName: '#evil' } },
        ])
      },
    },
  }
)
