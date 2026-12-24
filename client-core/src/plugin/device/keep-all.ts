import { findMismatch, schemaTypes, type Infer } from '@my/util/json/schema.ts'
import type { BlobRef, DeviceContext, DeviceValue } from '../type.ts'

const { literal } = schemaTypes

/** 端末ごとの取り方。従量制でないときにすべて取る・いつでもすべて取る・求めたものだけを取る */
const policySchema = literal('unmetered', 'always', 'manual')
export type KeepAllPolicy = Infer<typeof policySchema>

/** 番号ごとの上書き。取る (従量制でないとき)・従量制でも取る・取らない */
const overrideSchema = literal('fetch', 'fetchMetered', 'skip')
type Override = Infer<typeof overrideSchema>

const policyKey = 'policy'
const overridePrefix = 'blob:'

/** 端末固有の値。前か後の版が書いた読めない値は、無いものとして扱う */
function read<T>(
  schema: Parameters<typeof findMismatch>[0],
  value: DeviceValue | undefined
): T | undefined {
  return value !== undefined && !findMismatch(schema, value)
    ? (value as T)
    : undefined
}

/**
 * プラグインの record が使うすべての中身を手元に置く、共通の端末の部分。`.device(keepAll())` と書く。
 *
 * - 取り方の設定 (既定は `unmetered`) と、番号ごとの「取る」「取らない」を、この端末だけに持つ
 * - 同じ番号には、後から呼んだほうが残る。「取らない」は自動で取らないだけで、開いて取ったものは手元に残る
 * - 「取らない」は、使う record が無くなっても残す (作り直しで参照が一時的に空になったときに消すと、消した中身がすべて戻るため)
 */
export function keepAll() {
  return ({
    refs,
    values,
    drop,
  }: Pick<DeviceContext, 'refs' | 'values' | 'drop'>) => {
    const getPolicy = async (): Promise<KeepAllPolicy> =>
      read<KeepAllPolicy>(policySchema, await values.get(policyKey)) ??
      'unmetered'

    async function getOverrides(): Promise<Map<string, Override>> {
      return new Map(
        [...(await values.entries(overridePrefix))].flatMap(([key, value]) => {
          const override = read<Override>(overrideSchema, value)
          return override ? [[key.slice(overridePrefix.length), override]] : []
        })
      )
    }

    async function setOverrides(
      blobs: readonly string[],
      override: Override | undefined
    ) {
      await values.set(
        new Map(blobs.map((blob) => [overridePrefix + blob, override]))
      )
    }

    return {
      /** 求めたものを先に、同じ組の中は小さいものから */
      async wants() {
        const [policy, overrides, all] = await Promise.all([
          getPolicy(),
          getOverrides(),
          refs(),
        ])
        const bySize = [
          ...new Map(all.map((ref: BlobRef) => [ref.blob, ref])).values(),
        ].sort((a, b) => a.size - b.size)
        const requested: { blob: string; allowMetered: boolean }[] = []
        const automatic: { blob: string; allowMetered: boolean }[] = []
        for (const { blob } of bySize) {
          const override = overrides.get(blob)
          if (override === 'fetch' || override === 'fetchMetered') {
            requested.push({
              blob,
              allowMetered: policy === 'always' || override === 'fetchMetered',
            })
          } else if (override === undefined && policy !== 'manual') {
            automatic.push({ blob, allowMetered: policy === 'always' })
          }
        }
        return [...requested, ...automatic]
      },
      actions: {
        /** 中身を取る。取り終える前に閉じても、次に開いたときに続きを取る。`allowMetered` が真なら、従量制の回線でも取る */
        async fetch(blobs: string[], options: { allowMetered: boolean }) {
          await setOverrides(
            blobs,
            options.allowMetered ? 'fetchMetered' : 'fetch'
          )
          return null
        },
        /** `fetch` で求めた分をやめる。取れた分は残る。設定で自動的に取るものは、取り続ける */
        async cancel(blobs: string[]) {
          const overrides = await getOverrides()
          await setOverrides(
            blobs.filter((blob) => {
              const override = overrides.get(blob)
              return override !== undefined && override !== 'skip'
            }),
            undefined
          )
          return null
        },
        /**
         * 中身をこの端末から消し、自動では取り直さない。ほかの端末には聞かないので、どの端末にも無くなることがある。
         * ほかのプラグインが要ると言っているので残した番号を `kept` で返す
         */
        async evict(blobs: string[]) {
          await setOverrides(blobs, 'skip')
          return await drop(blobs)
        },
        getPolicy,
        async setPolicy(policy: KeepAllPolicy) {
          if (findMismatch(policySchema, policy)) {
            throw new Error(`invalid policy: ${String(policy)}`)
          }
          await values.set(new Map([[policyKey, policy]]))
          return null
        },
      },
    }
  }
}
