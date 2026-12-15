import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { tags } from '@nomie/client-core/plugin/builtin/tag/table.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

/**
 * tag の収束のテストの fixture。
 * 2 つの端末での同じ名前のタグの作成 (違う色と最初の表示名。同じタグになる)、別のタグの作成、
 * 同じ組への並行な付け外し (同じ lamport)、付けたことの無い組の detach、同期のあとの付け直し、
 * 並行な表示名の変更 (後勝ちで、最初の表示名に勝つ) と、それより後の最初の表示名、
 * ID と名前の合わない saveTag と規則に合わない表示名の rename の偽造 (allow が拒否して ignored になる) を含む。
 * 逆順やランダムな順では、タグより先に付け外しと表示名が届き、waiting から applied になる
 */
export const tagFixture = defineFixture(
  { tag: tagPluginDef },
  async ({ a, b, sync, forge }) => {
    // 同じ名前のタグを 2 つの端末が同期の前に作る
    const todoId = tags.columns.id.as('tag:todo')
    await a.plugins.tag.operator.saveTag('todo', 'red')
    await a.plugins.tag.operator.initDisplayName(todoId, 'ToDo')
    await b.plugins.tag.operator.saveTag('todo', 'blue')
    await b.plugins.tag.operator.initDisplayName(todoId, 'TODO')
    await b.plugins.tag.operator.saveTag('done', 'green')
    await sync()
    const todo = (await a.plugins.tag.core.getTagByName('todo'))!
    const done = (await b.plugins.tag.core.getTagByName('done'))!

    // 同じ組への並行な付け外し (同じ lamport なので、id の後の方が勝つ)
    await a.plugins.tag.operator.attach(todo.id, 'record-1')
    await b.plugins.tag.operator.detach(todo.id, 'record-1')
    // 付けたことの無い組の detach と、同じ record への別のタグ
    await b.plugins.tag.operator.detach(done.id, 'record-2')
    await a.plugins.tag.operator.attach(done.id, 'record-1')
    // 並行な表示名の変更 (同じ lamport なので、id の後の方が勝つ)
    await a.plugins.tag.operator.rename(todo.id, 'To Do')
    await b.plugins.tag.operator.rename(todo.id, 'To-Do')
    await sync()

    // 同期のあと: 同じ組への 2 度目の並行な付け外しと、前の detach より後の attach、
    // 変更のどちらより後の最初の表示名 (変更が勝つので効かない)
    await b.plugins.tag.operator.attach(todo.id, 'record-1')
    await a.plugins.tag.operator.detach(todo.id, 'record-1')
    await a.plugins.tag.operator.attach(done.id, 'record-2')
    await b.plugins.tag.operator.initDisplayName(done.id, 'Done')
    await b.plugins.tag.operator.initDisplayName(todo.id, 'todo!')

    // ID と名前の合わない saveTag (todo のタグ ID で別の名前) と、規則に合わない表示名の rename を偽造する。どちらも ignored になる
    const [forgedTag] = await a.operation.tag.saveTag('forged', 'black')
    const [forgedRename] = await a.operation.tag.rename(todo.id, 'ok')
    await forge(null, [
      { ...forgedTag!, body: { ...forgedTag!.body, tagId: todo.id } },
      {
        ...forgedRename!,
        body: { ...forgedRename!.body, displayName: '#evil' },
      },
    ])
  }
)
