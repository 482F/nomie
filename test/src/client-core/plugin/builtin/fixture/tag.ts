import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

/**
 * tag の収束のテストの fixture。
 * 2 つの端末でのタグの作成、同じ組への並行な付け外し (同じ lamport)、付けたことの無い組の detach、同期のあとの付け直し、
 * 既にあるタグ ID での saveTag の偽造を含む。
 * 逆順やランダムな順では、タグより先に付け外しが届き、waiting から applied になる
 */
export const tagFixture = defineFixture(
  { tag: tagPluginDef },
  async ({ a, b, sync, forge }) => {
    await a.plugins.tag.operator.saveTag('todo', 'red')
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
    await sync()

    // 同期のあと: 同じ組への 2 度目の並行な付け外しと、前の detach より後の attach
    await b.plugins.tag.operator.attach(todo.id, 'record-1')
    await a.plugins.tag.operator.detach(todo.id, 'record-1')
    await a.plugins.tag.operator.attach(done.id, 'record-2')

    // 既にある todo のタグ ID で saveTag を偽造する。ログの順では元の saveTag が前なので名前も色も変わらない。
    // 逆順やランダムな順では偽造した saveTag が先に届き、あとから元の saveTag が届いた時点で tag を作り直す
    const [forgedTag] = await a.operation.tag.saveTag('forged', 'black')
    await forge(null, [
      { ...forgedTag!, body: { ...forgedTag!.body, tagId: todo.id } },
    ])
  }
)
