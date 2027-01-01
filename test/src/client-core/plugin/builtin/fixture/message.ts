import { messagePluginDef } from '@nomie/client-core/plugin/builtin/message/index.ts'
import { tagPluginDef } from '@nomie/client-core/plugin/builtin/tag/index.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

/**
 * message の収束のテストの fixture。
 * 投稿でのタグの作成 (2 つの端末が同期の前に同じ名前のタグを作る)・タグを付けた投稿、同じ heads を元にした並行な編集 (同じ lamport の競合) とそのマージ、マージと並行な削除、
 * 削除のあとの編集、他のユーザ (bob) の message の編集、
 * 投稿者でないユーザによる編集と削除 (allow が拒否して ignored になる)、既にある message の ID での post の偽造とその削除を含む。
 * 逆順やランダムな順では、post より先に edit と delete が届き、waiting から applied になる
 */
export const messageFixture = defineFixture(
  { message: messagePluginDef, tag: tagPluginDef },
  async ({ a, b, sync, forge }) => {
    a.setUser('alice')
    b.setUser('bob')
    // 2 つの端末が同期の前に、同じ名前のタグを違う表示名で投稿から作る (同じタグになり、表示名はログの順で前のもの)
    await a.plugins.message.operator.post(
      'hello',
      [{ name: 'todo', displayName: 'ToDo' }],
      null
    )
    await b.plugins.message.operator.post(
      'from bob',
      [
        { name: 'todo', displayName: 'TODO' },
        { name: 'bob', displayName: 'bob' },
      ],
      null
    )
    await sync()
    const timeline = await a.plugins.message.core.getTimeline({ limit: 10 })
    const alice = timeline.find(({ author }) => author === 'alice')!
    const bob = timeline.find(({ author }) => author === 'bob')!

    // 同じ heads を元にした並行な編集 (同期のあとなので同じ lamport。競合する)
    b.setUser('alice')
    await a.plugins.message.operator.edit(alice.id, alice.heads, 'from a')
    await b.plugins.message.operator.edit(alice.id, alice.heads, 'from b')
    await sync()

    // 競合した 2 つの heads を元にしたマージと、並行な削除
    const conflicted = (await a.plugins.message.core.getMessage(alice.id))!
    await a.plugins.message.operator.edit(alice.id, conflicted.heads, 'merged')
    await b.plugins.message.operator.delete(alice.id)
    await sync()

    // 削除のあとの編集と、bob の message の bob による編集
    const deleted = (await a.plugins.message.core.getMessage(alice.id))!
    await a.plugins.message.operator.edit(
      alice.id,
      deleted.heads,
      'after delete'
    )
    b.setUser('bob')
    await b.plugins.message.operator.edit(bob.id, bob.heads, 'edited by bob')
    await sync()

    // 投稿者でないユーザ (mallory) による bob の message の編集と削除。どちらも ignored になる。
    // 逆順やランダムな順では post より先に届き、waiting から ignored になる
    await forge('mallory', [
      ...(await a.operation.message.edit(bob.id, bob.heads, 'hijacked')),
      ...(await a.operation.message.delete(bob.id)),
    ])

    // 投稿者でないユーザ (mallory) が、既にある bob の message の ID で post を偽造し、続けて削除する。
    // ログの順では bob の post が前なので mallory の post は効かず、削除も ignored になる。
    // 逆順やランダムな順では mallory の post が先に届き、あとから bob の post が届いた時点で message を作り直す
    const [forgedPost] = await a.operation.message.post('forged', [], null)
    await forge('mallory', [
      { ...forgedPost!, body: { ...forgedPost!.body, messageId: bob.id } },
      ...(await a.operation.message.delete(bob.id)),
    ])
  }
)
