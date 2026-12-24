import type { SqlStore } from '@my/util/sql-store/interface.ts'
import type { ExtractAnnotatedPropTypes } from '@my/util/type/prop-types-annotation.ts'
import type { operationLogI } from '../operation-log.ts'
import { blobRefsIndexDef } from '../plugin/builtin/blobRefs/index.ts'
import type { pluginManagerI } from '../plugin-manager.ts'
import type { pluginRuntimeI } from '../plugin-runtime.ts'
import type { BlobRef } from '../plugin/type.ts'
import { blobIdPrefix, findBlobIds } from './blob-id.ts'

/** どのプラグインの登録かを付けた、中身の参照 */
export type OwnedBlobRef = BlobRef & { plugin: string }

export type BlobReferences = ReturnType<typeof createBlobReferences>

/**
 * どの record がどの中身を使っているかを読む (索引の提供者 `blobRefs` の表)。どの読み取りも、公開面の core と同じ列で行う。
 * `blobRefs` を宣言したプラグインを 1 つも読み込んでいなければ、表が無いので、参照が無いときと同じに扱う
 */
export function createBlobReferences({
  sqlStore,
  pluginManager,
  pluginRuntime,
  operationLog,
}: {
  sqlStore: SqlStore
  pluginManager: ExtractAnnotatedPropTypes<typeof pluginManagerI>['instance']
  pluginRuntime: ExtractAnnotatedPropTypes<typeof pluginRuntimeI>['instance']
  operationLog: ExtractAnnotatedPropTypes<typeof operationLogI>['instance']
}) {
  const available =
    pluginManager.getIndexByName(blobRefsIndexDef.name)?.table ===
    blobRefsIndexDef.table

  function read<T>(empty: T, fn: () => Promise<T>): Promise<T> {
    return available ? pluginRuntime.inSequence(fn) : Promise.resolve(empty)
  }

  /** 渡した番号のうち、使っている record があるもの。列の中で呼ぶ */
  async function selectReferenced(blobs: readonly string[]) {
    if (!available) {
      return new Set<string>()
    }
    const rows = await sqlStore.sql`
      SELECT DISTINCT blob FROM blob_refs
      WHERE blob IN (SELECT value FROM json_each(${JSON.stringify(blobs)}))
    `.fetch<{ blob: string }>()
    return new Set(rows.map(({ blob }) => blob))
  }

  return {
    /** 索引の提供者 `blobRefs` を宣言した、読み込んだプラグインの名前 */
    plugins: new Set(
      pluginManager
        .getPluginNames()
        .filter((name) =>
          pluginManager.getDeclaredIndexes(name).includes(blobRefsIndexDef.name)
        )
    ) as ReadonlySet<string>,
    /** 使われている中身すべての、番号と大きさ (登録の値がまちまちなら、いちばん大きいもの) */
    sizes(): Promise<Map<string, number>> {
      return read(new Map(), async () => {
        const rows = await sqlStore.sql`
          SELECT blob, MAX(size) AS size FROM blob_refs GROUP BY blob
        `.fetch<{ blob: string; size: number }>()
        return new Map(rows.map(({ blob, size }) => [blob, size]))
      })
    },
    /** プラグインが登録した参照すべて */
    ofPlugin(plugin: string): Promise<BlobRef[]> {
      return read<BlobRef[]>([], () =>
        sqlStore.sql`
          SELECT record_id, blob, media_type, size FROM blob_refs
          WHERE source = ${plugin} ORDER BY record_id, blob
        `.fetch<BlobRef>()
      )
    },
    /** record が使っている中身 (どのプラグインの登録でも)。record の順に返す */
    async ofRecords(recordIds: readonly string[]): Promise<OwnedBlobRef[]> {
      return await read<OwnedBlobRef[]>([], () =>
        sqlStore.sql`
          SELECT r.source AS plugin, r.record_id, r.blob, r.media_type, r.size
          FROM json_each(${JSON.stringify(recordIds)}) AS i
          INNER JOIN blob_refs AS r ON r.record_id = i.value
          ORDER BY i.key, r.source, r.blob
        `.fetch<OwnedBlobRef>()
      )
    },
    /**
     * 使われなくなってから長く経った中身を、消してよいか確かめて、`settle` に渡す。確かめてから `settle` が終わるまで、
     * 新しい参照は記録されない (列の中で行う)。使っている record があるものと、適用していない operation の body に番号が現れるものは残す
     */
    confirmUnused<T extends { blob: string }, R>(
      candidates: readonly T[],
      settle: (result: { unused: T[]; used: T[] }) => Promise<R>
    ): Promise<R> {
      return pluginRuntime.inSequence(async () => {
        const referenced = await selectReferenced(
          candidates.map(({ blob }) => blob)
        )
        const mentioned = new Set(
          (await operationLog.getUnappliedBodies(blobIdPrefix)).flatMap(
            findBlobIds
          )
        )
        const isUsed = ({ blob }: T) =>
          referenced.has(blob) || mentioned.has(blob)
        return await settle({
          unused: candidates.filter((c) => !isUsed(c)),
          used: candidates.filter(isUsed),
        })
      })
    },
  }
}
