import {
  filePluginDef,
  type FileEntry,
} from '@nomie/client-core/plugin/builtin/file/index.ts'
import { files } from '@nomie/client-core/plugin/builtin/file/table.ts'
import {
  type CommandContext,
  defineCommands,
} from '../../../../helper/generated-convergence.ts'

type Context = CommandContext<{ file: typeof filePluginDef }>

// 同じファイル・同じ record・同じ中身に操作が重なるように、少ない候補から選ぶ
const users = [null, 'alice', 'bob']
const fileIds = ['file-1', 'file-2'].map((id) => files.columns.id.as(id))
const recordIds = ['record-1', 'record-2']
const blob = (n: number) => `b1-${String(n).padStart(64, '0')}`

/** 端末にある、消していないファイルを 1 つ選ぶ。`isTarget` で絞る。無ければ undefined */
async function pickFile(
  { terminal, random }: Context,
  isTarget: (file: FileEntry) => boolean = () => true
) {
  const found: FileEntry[] = []
  for (const id of fileIds) {
    const file = await terminal.plugins.file.core.getFile(id)
    if (file && !file.removed && isTarget(file)) {
      found.push(file)
    }
  }
  return random.pick(found)
}

/**
 * file の操作の列の自動生成に使う commands。
 * 偽造した operation は、足していない人の remove (ignored)、負の大きさの add (ignored)、既にある ID の add (ログの順で前なら作り直しになる)
 */
export const fileCommands = defineCommands(
  { file: filePluginDef },
  {
    users,
    commands: {
      /** 少ない ID の候補から足す。既にある ID なら、手元では後の add になり何も変えない */
      async add({ terminal, random }) {
        await terminal.plugins.file.operator.add(
          {
            name: `file-${random.integer(3)}.txt`,
            size: random.integer(5),
            lastModified: random.integer(1000),
            created: random.pick([null, random.integer(1000)])!,
            blob: blob(random.integer(2)),
          },
          random.pick([null, ...recordIds])!,
          random.pick(fileIds)!
        )
      },
      async attach(context) {
        const file = await pickFile(context)
        if (file) {
          await context.terminal.plugins.file.operator.attach(
            file.id,
            context.random.pick(recordIds)!
          )
        }
      },
      async detach(context) {
        const file = await pickFile(context)
        if (file) {
          await context.terminal.plugins.file.operator.detach(
            file.id,
            context.random.pick(recordIds)!
          )
        }
      },
      async remove(context) {
        const file = await pickFile(
          context,
          ({ addedBy }) => addedBy === context.user
        )
        if (file) {
          await context.terminal.plugins.file.operator.remove(file.id)
        }
      },
      async forgeRemove(context) {
        const file = await pickFile(context)
        if (file) {
          await context.forge(
            context.random.pick([...users, 'mallory'])!,
            await context.terminal.operation.file.remove(file.id)
          )
        }
      },
      async forgeAdd(context) {
        const { random, forge, terminal } = context
        const [add] = await terminal.operation.file.add(
          {
            name: 'forged',
            size: 1,
            lastModified: 0,
            created: null,
            blob: blob(3),
          },
          random.pick([null, ...recordIds])!,
          random.pick(fileIds)!
        )
        await forge(random.pick([...users, 'mallory'])!, [
          {
            ...add!,
            body: { ...add!.body, size: random.pick([1, -1])! },
          },
        ])
      },
    },
  }
)
