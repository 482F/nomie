import type { AllyId } from '@pinipi/client/type/ally-id.ts'
import type { C2cConnection } from './interface.ts'

export const defaultResponseTimeoutMs = 30_000

export type Sender = ReturnType<C2cConnection['getSender']>

/** 上限の時間内に決着しなければ reject する */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${timeoutMs}ms`)),
      timeoutMs
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * ally に 1 件の RPC を送り、その ally の応答の値を返す。失敗の応答・応答が無いこと・時間切れは例外にする。
 * 応答待ちは、ally が抜けたときと自身の接続が終わったときに pinipi が終える (relay のエラーと `SessionEndedError`)。
 * ここでは、それでも決着しない場合 (接続を保ったまま応答しない ally やサーバ) のために、上限の時間だけを足す。
 * 応答の値は型のとおりとは限らないので、受け取った側が版と形を検査してから使う
 */
export async function requestAlly(
  { id, connection }: { id: AllyId; connection: C2cConnection },
  call: (sender: Sender) => Promise<{
    responses: { [allyId in AllyId]: unknown }
  }>,
  timeoutMs: number
): Promise<unknown> {
  const { responses } = await withTimeout(
    call(connection.getSender([id])),
    timeoutMs
  )
  const result = responses[id] as
    | { succeeded: true; value: unknown }
    | { succeeded: false; error: string }
    | undefined
  if (!result) {
    throw new Error('no response')
  }
  if (!result.succeeded) {
    throw new Error(result.error)
  }
  return result.value
}
