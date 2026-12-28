import { findMismatch, schemaTypes, type Infer } from '@my/util/json/schema.ts'
import type {
  BlobRef,
  BlobWant,
  DeviceReadContext,
  DeviceWriteContext,
} from '../type.ts'

const { literal } = schemaTypes

/** 端末ごとの取り方。従量制でないときにすべて取る・いつでもすべて取る・頼んだものだけを取る */
const policySchema = literal('unmetered', 'always', 'manual')
export type KeepAllPolicy = Infer<typeof policySchema>

/** `keepAll` が使う端末固有の設定の宣言。プラグインの `.deviceLocal` に入れる */
const keepAllDeviceLocal = {
  'keep-all-policy': {
    schema: policySchema,
    reason:
      'この端末で中身 (ファイル) をどこまで自動で取るか (従量制の回線でも取るか、頼んだものだけを取るか)',
  },
} as const

type Decls = typeof keepAllDeviceLocal

/**
 * プラグインの record が使うすべての中身を手元に置く、共通の端末の部分。
 * `.deviceLocal((types) => ({ ...keepAll.deviceLocal }))` と `.device(keepAll())` を書く。
 *
 * - 取り方の設定だけを、この端末の端末固有の設定に持つ。設定していない端末は `defaultPolicy` (省くと `unmetered`) で取る
 * - `fetch` で頼んだ中身は、本体の記憶に持つ (本体を閉じると消える。閉じたら、残りはもう一度頼む)
 * - `evict` (手元から消す) は、取り方が `manual` のときだけできる (ほかの取り方では自動で取り直すため)
 */
export function keepAll(defaultPolicy: KeepAllPolicy = 'unmetered') {
  async function getPolicy(
    context: DeviceReadContext<Decls, true>
  ): Promise<KeepAllPolicy> {
    // device-local: 端末ごとの取り方を読む (端末によって回線と空き容量が違うため)
    return (await context.deviceLocal.get('keep-all-policy')) ?? defaultPolicy
  }
  return (_: { core: unknown }) => {
    /** 頼んだ中身 (番号 → 従量制でも取るか)。本体の記憶だけに持つ */
    const requested = new Map<string, boolean>()

    return {
      /** 頼んだものを先に、同じ組の中は小さいものから */
      async wants(
        context: DeviceReadContext<Decls, true>
      ): Promise<BlobWant[]> {
        const [policy, all] = await Promise.all([
          getPolicy(context),
          context.refs(),
        ])
        const bySize = [
          ...new Map(all.map((ref: BlobRef) => [ref.blob, ref])).values(),
        ].sort((a, b) => a.size - b.size)
        const first: BlobWant[] = []
        const automatic: BlobWant[] = []
        for (const { blob } of bySize) {
          const allowMetered = requested.get(blob)
          if (allowMetered !== undefined) {
            first.push({
              blob,
              allowMetered: policy === 'always' || allowMetered,
            })
          } else if (policy !== 'manual') {
            automatic.push({ blob, allowMetered: policy === 'always' })
          }
        }
        return [...first, ...automatic]
      },
      actions: {
        /** 中身を取る。本体を閉じるまで取り続ける。`allowMetered` が真なら、従量制の回線でも取る */
        async fetch(
          _: DeviceWriteContext<Decls, true>,
          blobs: string[],
          options: { allowMetered: boolean }
        ) {
          for (const blob of blobs) {
            requested.set(blob, options.allowMetered)
          }
          return null
        },
        /** `fetch` で頼んだ分をやめる。取れた分は残る。設定で自動的に取るものは、取り続ける */
        async cancel(_: DeviceWriteContext<Decls, true>, blobs: string[]) {
          for (const blob of blobs) {
            requested.delete(blob)
          }
          return null
        },
        /**
         * 中身をこの端末から消す。取り方が `manual` のときだけできる。ほかの端末には聞かないので、どの端末にも無くなることがある。
         * ほかのプラグインが要ると言っているので残した番号を `kept` で返す
         */
        async evict(context: DeviceWriteContext<Decls, true>, blobs: string[]) {
          if ((await getPolicy(context)) !== 'manual') {
            throw new Error(
              'blobs can be evicted only when the policy is manual (other policies fetch them again)'
            )
          }
          for (const blob of blobs) {
            requested.delete(blob)
          }
          return await context.drop(blobs)
        },
        async setPolicy(
          context: DeviceWriteContext<Decls, true>,
          policy: KeepAllPolicy
        ) {
          if (findMismatch(policySchema, policy)) {
            throw new Error(`invalid policy: ${String(policy)}`)
          }
          // device-local: 端末ごとの取り方を書く (使う人がこの端末の設定として選ぶ)
          await context.deviceLocal.set('keep-all-policy', policy)
          return null
        },
      },
      reads: { getPolicy },
    }
  }
}

/** `keepAll` が使う端末固有の設定の宣言。`.deviceLocal` に `...keepAll.deviceLocal` で入れる */
keepAll.deviceLocal = keepAllDeviceLocal
