import { schemaTypes, type Infer } from '@my/util/json/schema.ts'
import { coreFormatVersion, stampedOperationSchema } from './core-format.ts'

/*
 * 送り手の投函の本文の形 (change sender の design の Decision 4・ユーザーが判断する点の 7)。
 * 投函口と配った送り手に残るので戻せない。形は test の drop-body.spec.ts で固定する。
 * - `version`: 本文の形の版
 * - `coreVersion`: operation の外枠 (コアの形式) の版。取り込む端末は、新しい版を保留し、古い版を今の外枠に変える
 * - `plugin`: 1 件の投函は 1 つのプラグインの operation だけを持つ
 */

/** 投函の本文の形の版 */
export const dropBodyVersion = 1

const { literal, integer, string, array, object } = schemaTypes

export const dropBodySchema = object({
  version: literal(dropBodyVersion),
  coreVersion: integer(),
  plugin: string(),
  operations: array(stampedOperationSchema),
})

export type DropBody = Infer<typeof dropBodySchema>

/** 送り手の operation の seq (と lamport) の上限 */
export const senderMaxSeq = 2 ** 32

/** 今のコアの形式の版で、1 つのプラグインの operation の本文を作る */
export function createDropBody(
  plugin: string,
  operations: DropBody['operations']
): DropBody {
  return {
    version: dropBodyVersion,
    coreVersion: coreFormatVersion,
    plugin,
    operations,
  }
}
