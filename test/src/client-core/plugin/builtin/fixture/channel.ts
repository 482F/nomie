import {
  channelPluginDef,
  newChannelId,
} from '@nomie/client-core/plugin/builtin/channel/index.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

/**
 * channel の収束のテストの fixture。
 * パブリックとプライベートのチャンネルの作成、作った人の 2 つの端末での並行な設定の変更 (同じ lamport。まとめて後勝ち)、
 * 変更と並行な削除、削除のあとの変更、作った人が null のチャンネル、
 * 作った人でないユーザ (mallory) の update と delete の偽造 (allow が拒否して ignored になる)、
 * 既にある ID での create の偽造 (ログの順で後なので効かない。逆順では作り直しを起こす) を含む。
 * 逆順やランダムな順では、create より先に update と delete が届き、waiting から applied か ignored になる
 */
export const channelFixture = defineFixture(
  { channel: channelPluginDef },
  async ({ a, b, sync, forge }) => {
    a.setUser('alice')
    b.setUser('alice')
    const work = newChannelId()
    const diary = newChannelId()
    await a.plugins.channel.operator.create(
      '仕事',
      '#work',
      [{ name: 'work', displayName: 'Work' }],
      false,
      work
    )
    await a.plugins.channel.operator.create('日記', '#diary', [], true, diary)
    await sync()

    // 作った人の 2 つの端末での並行な変更 (同期のあとなので同じ lamport。id の後の方が勝ち、項目は混ざらない)
    await a.plugins.channel.operator.update(work, '仕事 A', '#work or #a', [
      { name: 'a', displayName: 'a' },
    ])
    await b.plugins.channel.operator.update(work, '仕事 B', '#work', [
      { name: 'work', displayName: 'Work' },
      { name: 'b', displayName: 'B' },
    ])
    // 変更と並行な削除
    await a.plugins.channel.operator.update(diary, '日記 2', '#diary', [])
    await b.plugins.channel.operator.delete(diary)
    await sync()

    // 削除のあとの変更と、作った人が null のチャンネル
    await a.plugins.channel.operator.update(diary, '日記 3', '', [])
    b.setUser(null)
    const shared = newChannelId()
    await b.plugins.channel.operator.create('共有', '', [], false, shared)
    await sync()

    // 作った人でない mallory の update と delete。どちらも ignored になる
    await forge('mallory', [
      ...(await a.operation.channel.update(work, '乗っ取り', '', [])),
      ...(await a.operation.channel.delete(shared)),
    ])
    // 既にある ID での create の偽造。ログの順では後なので効かない
    const [forgedCreate] = await a.operation.channel.create(
      '偽物',
      '',
      [],
      true,
      null
    )
    await forge('mallory', [
      { ...forgedCreate!, body: { ...forgedCreate!.body, channelId: work } },
    ])
  }
)
