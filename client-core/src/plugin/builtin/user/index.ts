import { uuidv7Timestamp } from '@my/util/id/uuidv7.ts'
import { isValidHandle } from '../../../current-user.ts'
import { compareOperations } from '../../../operation-order.ts'
import { definePlugin, WaitingError } from '../../definer/index.ts'
import * as table from './table.ts'

/** ユーザの表示に要るもの */
export type UserView = {
  handle: string
  /** 表示名の変更 (最も後の rename) があればその表示名、無ければ登録 (最も先の register) の表示名。空文字のこともある */
  displayName: string
  /** 登録時刻 (最も先の register の作成時刻) */
  registeredAt: number
}

function toView(user: table.User): UserView {
  return {
    handle: user.handle,
    displayName: user.renamedName ?? user.registeredName,
    registeredAt: uuidv7Timestamp(user.registerOperationId),
  }
}

/**
 * ワークスペースのユーザの一覧 (handle と表示名)。
 * - `register` は同じ handle を同じユーザとして 1 件にまとめ、(lamport, id) が最も先のものを登録とする (先勝ち)
 * - `rename` は (lamport, id) が最も後のものを表示名にする (後勝ち)。`register` の (lamport, id) によらず登録の表示名に勝つ
 *
 * どちらも、届いた operation の集合 (の最小と最大) だけで決まり、届く順によらない。
 * 許可は本人だけ (body の handle が規則に合い、operation の user と等しい)
 */
export const userPluginDef = definePlugin()
  .name('user')
  .table(table)
  .repository({
    read: ({ store }) => ({
      async fetchUser(handle: string) {
        return await store.table(table.users)
          .select`WHERE handle = ${handle}`.then((r) => r[0])
      },
      /** すべてのユーザ。handle の順 (SQLite の既定の比較。handle は ASCII に限るのでバイト順) */
      async fetchUsers() {
        return await store.table(table.users).select`ORDER BY handle`
      },
    }),
    write: ({ store }) => ({
      saveUser: (user: table.User) => store.table(table.users).saveAll([user]),
    }),
  })
  .schema(({ string }) => ({
    register: {
      version: 1,
      body: { handle: string(), displayName: string() },
    },
    rename: {
      version: 1,
      body: { handle: string(), displayName: string() },
    },
  }))
  .consumer(({ repo }) => ({
    /**
     * 行が無ければ、この operation を登録として作る。あれば、この operation が登録より先のときだけ登録の列を置き換える
     * (変更の列は保つ)。同じ operation をもう一度 consume しても、比較が 0 になるので何も書かない
     */
    async register({ id, lamport }, { handle, displayName }) {
      const current = await repo.fetchUser(handle)
      if (!current) {
        await repo.saveUser({
          handle,
          registeredName: displayName,
          registerLamport: lamport,
          registerOperationId: id,
          renamedName: null,
          renameLamport: null,
          renameOperationId: null,
        })
        return
      }
      if (
        0 <=
        compareOperations(
          { lamport, id },
          { lamport: current.registerLamport, id: current.registerOperationId }
        )
      ) {
        return
      }
      await repo.saveUser({
        ...current,
        registeredName: displayName,
        registerLamport: lamport,
        registerOperationId: id,
      })
    },
    /**
     * 変更が無いか、この operation が変更より後のときだけ、変更の列を置き換える。
     * 同じ operation をもう一度 consume しても、比較が 0 になるので何も書かない
     */
    async rename({ id, lamport }, { handle, displayName }) {
      const current = await repo.fetchUser(handle)
      // allow が登録を読んで先に WaitingError を投げるので、ここには届かない
      if (!current) {
        throw new WaitingError(`user ${handle} has not been registered`)
      }
      if (
        current.renameLamport !== null &&
        current.renameOperationId !== null &&
        compareOperations(
          { lamport, id },
          { lamport: current.renameLamport, id: current.renameOperationId }
        ) <= 0
      ) {
        return
      }
      await repo.saveUser({
        ...current,
        renamedName: displayName,
        renameLamport: lamport,
        renameOperationId: id,
      })
    },
  }))
  .allow(({ repo }) => {
    /** 本人か。user が null なら handle と等しくならないので偽。DB を読まないので、届く順によらない */
    const isSelf = (user: string | null, handle: string) =>
      isValidHandle(handle) && user === handle
    return {
      register: ({ user }, { handle }) => isSelf(user, handle),
      /** 他人の変更は登録を待たずに拒否する。本人の変更は、登録が未着なら待つ (受信したものは waiting、can は偽) */
      async rename({ user }, { handle }) {
        if (!isSelf(user, handle)) {
          return false
        }
        if (!(await repo.fetchUser(handle))) {
          throw new WaitingError(`user ${handle} has not been registered`)
        }
        return true
      },
    }
  })
  .operation(() => ({
    /**
     * handle のユーザを登録する。表示名に制限は無く、空文字も受け付ける。
     * 存在も規則も検査しない (allow が検査する)。ふつうは `login` が出す
     */
    register: (handle: string, displayName: string) => [
      { handle, displayName },
    ],
    /** handle のユーザの表示名を変える。存在も規則も検査しない (allow が検査する) */
    rename: (handle: string, displayName: string) => [{ handle, displayName }],
  }))
  .core(({ repo }) => ({
    /** 1 件のユーザ。一覧に無ければ undefined */
    async getUser(handle: string): Promise<UserView | undefined> {
      const user = await repo.fetchUser(handle)
      return user && toView(user)
    },
    /** すべてのユーザ。handle の順 (文字列の昇順) */
    async getUsers(): Promise<UserView[]> {
      return (await repo.fetchUsers()).map(toView)
    },
  }))
  .define()
