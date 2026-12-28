import { isValidHandle } from '../../../handle.ts'
import { compareOperations } from '../../../operation-order.ts'
import { definePlugin } from '../../definer/index.ts'
import * as table from './table.ts'

/** 送り手が送ってよい (plugin, type) */
export type AllowedType = { plugin: string; type: string }

/** 送り手の表示と取り込みの照らし合わせに要るもの */
export type SenderView = {
  senderId: string
  /** 登録が届いていれば true。取り消しだけが届いた送り手では false で、下の 5 つは null */
  registered: boolean
  publicKey: string | null
  actor: string | null
  handle: string | null
  displayName: string | null
  allowed: AllowedType[] | null
  revoked: boolean
}

function toView(sender: table.Sender): SenderView {
  return {
    senderId: sender.senderId,
    registered: sender.registerOperationId !== null,
    publicKey: sender.publicKey,
    actor: sender.actor,
    handle: sender.handle,
    displayName: sender.displayName,
    allowed: sender.allowed,
    revoked: sender.revoked,
  }
}

// raw の 32 バイトの base64url (詰め物なし) は 43 文字
const publicKeyPattern = /^[A-Za-z0-9_-]{43}$/

/** `allowed` が空でなく、要素が重ならないか */
function isValidAllowed(allowed: AllowedType[]) {
  const keys = new Set(allowed.map(({ plugin, type }) => `${plugin}\0${type}`))
  return 0 < allowed.length && keys.size === allowed.length
}

/**
 * ワークスペースの送り手 (投函口から operation を送る、ワークスペースにログインしない送り手) の一覧。
 * - `register` は同じ送り手を 1 件にまとめ、(lamport, id) が最も先のものを登録とする (先勝ち)
 * - `revoke` は、`register` の前後や届く順によらず、その送り手を取り消し済みにする (戻せない)
 *
 * どちらも、届いた operation の集合だけで決まり、届く順によらない。
 * 許可はどちらも、ログインしたメンバー (user が null でない) だけ。`register` は handle が規則に合い、`allowed` が空でなく重ならないときだけ。
 * どの type も、送り手が送ってよい type として宣言しない
 */
export const senderPluginDef = definePlugin()
  .name('sender')
  .table(table)
  .repository({
    read: ({ store }) => ({
      async fetchSender(senderId: string) {
        return await store.table(table.senders)
          .select`WHERE sender_id = ${senderId}`.then((r) => r[0])
      },
      /** すべての送り手。送り手の ID の順 */
      async fetchSenders() {
        return await store.table(table.senders).select`ORDER BY sender_id`
      },
    }),
    write: ({ store }) => ({
      saveSender: (sender: table.Sender) =>
        store.table(table.senders).saveAll([sender]),
    }),
  })
  .schema(({ string, array, object }) => ({
    register: {
      version: 1,
      body: {
        senderId: string(),
        publicKey: string(),
        actor: string(),
        handle: string(),
        displayName: string(),
        allowed: array(object({ plugin: string(), type: string() })),
      },
    },
    revoke: {
      version: 1,
      body: { senderId: string() },
    },
  }))
  .consumer(({ repo }) => ({
    /**
     * 行が無いか、取り消しだけが届いていれば、この operation を登録にする。登録があれば、この operation が登録より先のときだけ置き換える。
     * 取り消しの印は変えない。同じ operation をもう一度 consume しても、比較が 0 になるので何も書かない
     */
    async register({ id, lamport }, body) {
      const current = await repo.fetchSender(body.senderId)
      if (
        current &&
        current.registerLamport !== null &&
        current.registerOperationId !== null &&
        0 <=
          compareOperations(
            { lamport, id },
            {
              lamport: current.registerLamport,
              id: current.registerOperationId,
            }
          )
      ) {
        return
      }
      await repo.saveSender({
        senderId: body.senderId,
        publicKey: body.publicKey,
        actor: body.actor,
        handle: body.handle,
        displayName: body.displayName,
        allowed: body.allowed,
        registerLamport: lamport,
        registerOperationId: id,
        revoked: current?.revoked ?? false,
      })
    },
    /** 取り消しの印を立てる。登録がまだ届いていなければ、印だけの行を作る */
    async revoke(_, { senderId }) {
      const current = await repo.fetchSender(senderId)
      if (current?.revoked) {
        return
      }
      await repo.saveSender(
        current
          ? { ...current, revoked: true }
          : {
              senderId,
              publicKey: null,
              actor: null,
              handle: null,
              displayName: null,
              allowed: null,
              registerLamport: null,
              registerOperationId: null,
              revoked: true,
            }
      )
    },
  }))
  .allow(() => ({
    // DB を読まないので、届く順によらない
    register: ({ user }, { handle, publicKey, allowed }) =>
      user !== null &&
      isValidHandle(handle) &&
      publicKeyPattern.test(publicKey) &&
      isValidAllowed(allowed),
    revoke: ({ user }) => user !== null,
  }))
  .operation(() => ({
    /** 送り手を登録する。検査しない (allow が検査する)。ふつうはハンドルの `registerSender` が出す */
    register: (sender: {
      senderId: string
      publicKey: string
      actor: string
      handle: string
      displayName: string
      allowed: AllowedType[]
    }) => [
      {
        senderId: sender.senderId,
        publicKey: sender.publicKey,
        actor: sender.actor,
        handle: sender.handle,
        displayName: sender.displayName,
        allowed: sender.allowed.map(({ plugin, type }) => ({ plugin, type })),
      },
    ],
    /** 送り手を取り消す。取り消しは戻せない */
    revoke: (senderId: string) => [{ senderId }],
  }))
  .core(({ repo }) => ({
    /** 1 件の送り手。登録も取り消しも届いていなければ null */
    async getSender(senderId: string): Promise<SenderView | null> {
      const sender = await repo.fetchSender(senderId)
      return sender ? toView(sender) : null
    },
    /** すべての送り手 (取り消し済みを含む)。送り手の ID の順 */
    async listSenders(): Promise<SenderView[]> {
      return (await repo.fetchSenders()).map(toView)
    },
  }))
  .define()
