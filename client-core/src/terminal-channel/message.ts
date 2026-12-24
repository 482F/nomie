import {
  findNonJson,
  isPlainObject,
  type JsonPath,
} from '@my/util/json/index.ts'
import { NotJsonError } from '../errors.ts'
import type { JsonValue } from '../plugin/type.ts'
import type { HostMessage, RequestMessage } from './type.ts'

/*
 * 境の両側が通り道に送る形。メッセージはすべて JSON のテキストにして送り、受け手は読み戻す
 * (通り道が構造化複製で運べても、Date や Map を通さない。どの通り道でも同じ値が届き、検査を呼び忘れる経路が無い)。
 * 中身 (blob) のかたまりを入れる要求と読む応答だけは、テキストに、バイト列を 1 つ添えて送る。
 * テキストしか運べない通り道になったら、ここで base64 に替える
 */

/** 通り道に送る形。JSON のテキストか、それにバイト列を 1 つ添えたもの */
type Packet = string | { json: string; bytes: Uint8Array }

/** オブジェクトのプロパティの値の undefined を落とした値 (JSON のテキストにしたときと同じく、受け手にはプロパティが無い)。配列の要素は落とさない */
function dropUndefinedProperties(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(dropUndefinedProperties)
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, dropUndefinedProperties(item)])
    )
  }
  return value
}

/**
 * 値が境を越えられなければ (JSON の値でなければ)、その位置を返す。
 * オブジェクトのプロパティの undefined は落としてから調べる。一番外の undefined と、配列の中の undefined は外れ
 */
export function findNonJsonValue(value: unknown): JsonPath | undefined {
  return findNonJson(dropUndefinedProperties(value))
}

/** 値が境を越えられるか (`findNonJsonValue` が位置を返さないか) */
export function isJsonValue(value: unknown): value is JsonValue {
  return findNonJsonValue(value) === undefined
}

/** 値が境を越えられなければ (`findNonJsonValue`)、位置を持つ `NotJsonError` を投げる */
export function assertJsonValue(value: unknown): asserts value is JsonValue {
  const path = findNonJsonValue(value)
  if (path) {
    throw new NotJsonError({ path })
  }
}

/** 引数の配列が境を越えられなければ、引数の中の位置を持つ `NotJsonError` を投げる */
export function assertJsonArgs(args: unknown[]): asserts args is JsonValue[] {
  assertJsonValue(args)
}

/** メッセージを通り道に送る形にする。JSON の値でなければ `NotJsonError` */
export function encodeMessage(
  message: RequestMessage | HostMessage,
  bytes?: Uint8Array
): Packet {
  assertJsonValue(message)
  const json = JSON.stringify(message)
  return bytes ? { json, bytes } : json
}

/** 通り道から受け取ったものを読み戻す。境の両側は同じ版のコードなので、形は検査しない */
export function decodeMessage<M extends RequestMessage | HostMessage>(
  data: unknown
): { message: M; bytes?: Uint8Array } {
  const packet = data as Packet | null
  if (typeof packet === 'string') {
    return { message: JSON.parse(packet) }
  }
  if (typeof packet?.json !== 'string') {
    throw new Error('the message is not a JSON text')
  }
  return { message: JSON.parse(packet.json), bytes: packet.bytes }
}
