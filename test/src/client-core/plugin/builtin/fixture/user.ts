import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { defineFixture } from '../../../../helper/convergence.ts'

/**
 * user の収束のテストの fixture。
 * 同じ handle の並行な登録 (同じ lamport の先勝ち)、並行な変更 (後勝ち)、別のユーザの登録、
 * 変更のあとの lamport の大きい後の登録 (変更にも先の登録にも負ける) を含む。
 * 逆順やランダムな順では、register より先に rename が届き、waiting から applied になる
 */
export const userFixture = defineFixture(
  { user: userPluginDef },
  async ({ a, b, sync }) => {
    // 同じ handle の並行な登録
    a.setUser('alice')
    b.setUser('alice')
    await a.plugins.user.operator.register('alice', 'Alice')
    await b.plugins.user.operator.register('alice', 'アリス')
    await sync()

    // 並行な変更と、別のユーザの登録
    await a.plugins.user.operator.rename('alice', 'Alice A')
    await b.plugins.user.operator.rename('alice', 'Alice B')
    b.setUser('bob')
    await b.plugins.user.operator.register('bob', 'Bob')
    await sync()

    // 変更のあとの、lamport の大きい後の登録
    b.setUser('alice')
    await b.plugins.user.operator.register('alice', 'old')
    await sync()
  }
)
