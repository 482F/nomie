import { userPluginDef } from '@nomie/client-core/plugin/builtin/user/index.ts'
import { defineCommands } from '../../../../helper/generated-convergence.ts'

const handles = ['alice', 'bob']

/** user の操作の列の自動生成に使う commands。本人の登録と変更のほかに、本人でないユーザのもの (ignored) と、順序の前のものを偽造する */
export const userCommands = defineCommands(
  { user: userPluginDef },
  {
    users: [null, ...handles],
    commands: {
      async register({ terminal, user, random }) {
        if (user !== null) {
          await terminal.plugins.user.operator.register(
            user,
            `register-${random.integer(100)}`
          )
        }
      },
      async rename({ terminal, user, random }) {
        // 登録が手元に無いと、変更は待てずに reject する
        if (user !== null && (await terminal.plugins.user.core.getUser(user))) {
          await terminal.plugins.user.operator.rename(
            user,
            `rename-${random.integer(100)}`
          )
        }
      },
      /** 他人の表示名を変えようとして、手元で拒否される */
      async renameOther({ terminal, user, random }) {
        const other = random.pick(handles.filter((handle) => handle !== user))!
        await terminal.plugins.user.operator.rename(other, 'hijacked')
      },
      async forge({ terminal, random, forge }) {
        const registered = await terminal.plugins.user.core.getUsers()
        const target = random.pick(registered)
        if (!target) {
          return
        }
        const { operation } = terminal
        await forge(random.pick([target.handle, 'mallory'])!, [
          ...(await operation.user.register(target.handle, 'forged register')),
          ...(await operation.user.rename(target.handle, 'forged rename')),
        ])
      },
    },
  }
)
