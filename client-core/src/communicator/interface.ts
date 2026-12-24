import { createCommunicatorI } from '@pinipi/client/communicator/interface.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { BlobMessages } from '../blob/blob-format.ts'
import type { Messages } from '../core-format.ts'

/**
 * 端末間でやりとりする c2c の RPC。要求と応答の型は、コアの形式のメッセージのスキーマ (`core-format.ts`) と、
 * 中身の取り寄せのメッセージのスキーマ (`blob/blob-format.ts`) から導く。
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
  /** 渡せる中身を聞く */
  getHeldBlobs: (
    request: BlobMessages['getHeldBlobs']['request']
  ) => BlobMessages['getHeldBlobs']['response']
  /** 中身の manifest を、位置を指定して一部ずつ取る */
  getBlobManifest: (
    request: BlobMessages['getBlobManifest']['request']
  ) => BlobMessages['getBlobManifest']['response']
  /** 中身のかたまりを 1 つ取る */
  getBlobChunk: (
    request: BlobMessages['getBlobChunk']['request']
  ) => BlobMessages['getBlobChunk']['response']
  /** 渡せる中身が増えたかもしれないと知らせる */
  blobsMayBeAvailable: (
    request: BlobMessages['blobsMayBeAvailable']['request']
  ) => BlobMessages['blobsMayBeAvailable']['response']
}>()

/** c2c communicator の `connect` が返す接続。接続中だけのメンバ (`hac`・`loginServer`・`getSender` など) を持つ */
export type C2cConnection = Awaited<
  ReturnType<
    ExtractAnnotatedPropTypes<typeof c2cCommunicatorI>['instance']['connect']
  >
>
