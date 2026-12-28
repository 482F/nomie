import type { Json } from '@my/util/json/index.ts'
import { checkStampedOperation, coreFormatVersion } from './core-format.ts'
import type { StampedOperation } from './core-format.ts'
import { dropBodyVersion, senderMaxSeq } from './drop-body.ts'
import type { SenderView } from './plugin/builtin/sender/index.ts'

/*
 * 投函の照らし合わせ (change sender の design の Decision 4)。取り込む端末が、投函の本文を operation にしてよいかを決める。
 * 投函から来たことはログに入ったあとには残らないので、確かめられるのはこの時点だけ
 */

/** pinipi が署名・封・中の ID を確かめた投函 */
export type DroppedEntry = {
  /** 投函口の番号 */
  seq: number
  dropperId: string
  dropperPublicKey: string
  dropId: string
  body: Json
}

/** 投函ごと捨てる理由 */
export type DropRejectReason =
  /** pinipi が署名・封・中の ID のどれかを確かめられなかった */
  | 'unverified'
  /** 本文の形が違う (版、外枠、1 つのプラグインでない) */
  | 'invalidBody'
  /** 送り手が取り消されている (取り消しの前に投函されたものも捨てる) */
  | 'revoked'
  /** 投函者の公開鍵が、送り手の登録と違う */
  | 'publicKeyMismatch'
  /** operation の actor が、送り手の登録の actor でない */
  | 'actorMismatch'
  /** operation の user が、送り手の登録の handle でない */
  | 'userMismatch'
  /** (plugin, type) が、送り手の登録の `allowed` に無い */
  | 'typeNotAllowed'
  /** lamport が seq と等しくないか、seq が上限 (2^32) を超える */
  | 'lamportMismatch'

/** 保留する理由。照らし直しで取り込めるようになりうる */
export type DropPendingReason =
  /** 送り手の登録がまだ届いていない */
  | 'unknownSender'
  /** (plugin, type) は `allowed` にあるが、読み込んでいないか、読み込んだ定義が送ってよいと宣言していない */
  | 'unknownType'
  /** 本文の外枠の版 (`coreVersion`) が手元より新しい */
  | 'newerCore'

export type DropCheckResult =
  | { result: 'accepted'; operations: StampedOperation[] }
  | { result: 'pending'; reason: DropPendingReason }
  | { result: 'rejected'; reason: DropRejectReason }

/** 照らし合わせが読むもの */
export type DropCheckContext = {
  /** 送り手の一覧の、その投函者の行 (無ければ null) */
  sender: SenderView | null
  /** 読み込んだ定義が、その type を送ってよいと宣言しているか */
  isSendable(plugin: string, type: string): boolean
}

function bodyOperations(
  body: Json
): DropCheckResult | { plugin: string; operations: StampedOperation[] } {
  const rejected = { result: 'rejected', reason: 'invalidBody' } as const
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return rejected
  }
  const { version, coreVersion, plugin, operations } = body
  if (
    version !== dropBodyVersion ||
    typeof coreVersion !== 'number' ||
    !Number.isSafeInteger(coreVersion) ||
    coreVersion < 1 ||
    typeof plugin !== 'string' ||
    !Array.isArray(operations)
  ) {
    return rejected
  }
  if (coreFormatVersion < coreVersion) {
    // 外枠の形を知らないので、中を見ずに保留する
    return { result: 'pending', reason: 'newerCore' }
  }
  // コアの形式の版は 1 だけなので、古い外枠を今の外枠に変える関数はまだ無い (drop-body.spec.ts が版を固定する)
  const checked: StampedOperation[] = []
  for (const value of operations) {
    const result = checkStampedOperation(value)
    if (!result.succeeded || result.value.plugin !== plugin) {
      return rejected
    }
    checked.push(result.value)
  }
  return { plugin, operations: checked }
}

/** 投函を照らし合わせる */
export function checkDrop(
  drop: DroppedEntry,
  context: DropCheckContext
): DropCheckResult {
  const body = bodyOperations(drop.body)
  if ('result' in body) {
    return body
  }
  const { sender } = context
  if (sender?.revoked) {
    return { result: 'rejected', reason: 'revoked' }
  }
  if (!sender?.registered) {
    return { result: 'pending', reason: 'unknownSender' }
  }
  if (sender.publicKey !== drop.dropperPublicKey) {
    return { result: 'rejected', reason: 'publicKeyMismatch' }
  }
  let unknownType = false
  for (const operation of body.operations) {
    if (operation.actor !== sender.actor) {
      return { result: 'rejected', reason: 'actorMismatch' }
    }
    if (operation.user !== sender.handle) {
      return { result: 'rejected', reason: 'userMismatch' }
    }
    if (
      !sender.allowed?.some(
        ({ plugin, type }) =>
          plugin === operation.plugin && type === operation.type
      )
    ) {
      return { result: 'rejected', reason: 'typeNotAllowed' }
    }
    if (operation.lamport !== operation.seq || senderMaxSeq < operation.seq) {
      return { result: 'rejected', reason: 'lamportMismatch' }
    }
    if (!context.isSendable(operation.plugin, operation.type)) {
      unknownType = true
    }
  }
  // 捨てる理由を先に見る (保留したものが、照らし直しで捨てる投函だったと分かるより、すぐに知らせる)
  if (unknownType) {
    return { result: 'pending', reason: 'unknownType' }
  }
  return { result: 'accepted', operations: body.operations }
}
