import { createCommunicatorI } from '@pinipi/client/communicator/interface.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { Messages } from '../core-format.ts'

/**
 * 端末間でやりとりする c2c の RPC。要求と応答の型は、コアの形式のメッセージのスキーマ (`core-format.ts`) から導く。
 * 受信した値は型のとおりとは限らないので、受け取った側が版と形を検査してから使う
 */
export const c2cCommunicatorI = createCommunicatorI<{
  /** 読み込んでいるプラグインの名前の一覧 */
  getPluginNames: () => Messages['getPluginNames']['response']
  /** 要求した側のプラグインの一覧と summary を受け取り、要求した側が持っていない operation を返す */
  getOperationsAfter: (
    request: Messages['getOperationsAfter']['request']
  ) => Messages['getOperationsAfter']['response']
  /** 生成された operation を受け取って適用する */
  operate: (request: Messages['operate']['request']) => null
}>()

/** c2c communicator の `connect` が返す接続。接続中だけのメンバ (`hac`・`loginServer`・`getSender` など) を持つ */
export type C2cConnection = Awaited<
  ReturnType<
    ExtractAnnotatedPropTypes<typeof c2cCommunicatorI>['instance']['connect']
  >
>
