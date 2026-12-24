import { defineIndex } from '../../definer/define-index.ts'
import * as table from './table.ts'

/** record が使っている中身 */
export type BlobUse = { blob: string; mediaType: string; size: number }

/**
 * どの record がどの中身 (blob) を使っているかの索引の提供者。body に `lazy` を持つプラグインが宣言し、consume の中で書き口の `set` で登録する。
 * 行のある中身は、使われていない中身を消す処理の対象にならない。登録しただけでは取り寄せない (何を手元に置くかは、プラグインの端末の部分が決める)
 */
export const blobRefsIndexDef = defineIndex()
  .name('blobRefs')
  .table(table)
  .writer(({ store }) => ({
    /** record が使っている中身の一覧を、丸ごと置き換える。空の一覧なら、どれも使わなくなる */
    async set(recordId: string, uses: readonly BlobUse[]) {
      const { columns } = table.refs
      await store.table(table.refs).delete`record_id = ${recordId}`
      const rows = new Map(
        uses.map(({ blob, mediaType, size }) => [
          blob,
          {
            id: columns.id.as(JSON.stringify([recordId, blob])),
            recordId,
            blob,
            mediaType,
            size,
          },
        ])
      )
      if (0 < rows.size) {
        await store.table(table.refs).saveAll([...rows.values()])
      }
    },
  }))
  .define()
