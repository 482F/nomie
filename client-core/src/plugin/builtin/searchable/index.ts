import { defineIndex } from '../../definer/index.ts'
import type { AnyTableDef } from '../../store.ts'
import * as table from './table.ts'

/**
 * 検索対象のレコードの索引の提供者。元のプラグインが consume の中で、書き口の `put` / `remove` で登録する。
 * operation を持たず、プラグインの名前の一覧と同期に現れない
 */
export const searchableIndexDef = defineIndex()
  .name('searchable')
  .table(table)
  .writer(({ store, source, meta }) => ({
    /**
     * 元のプラグインのレコードを登録する。`type` は `tableDef` (元のプラグインの `table` の定義) の名前。
     * `createdAt` の既定は consume している operation の作成時刻
     */
    async put(
      tableDef: AnyTableDef,
      recordId: string,
      opt?: { createdAt?: number }
    ) {
      await store.table(table.records).saveAll([
        {
          id: table.records.columns.id.as(recordId),
          type: source.typeOf(tableDef),
          createdAt: opt?.createdAt ?? meta.time,
        },
      ])
    },
    /** 元のプラグインが登録したレコードを消す。無ければ何もしない */
    async remove(recordId: string) {
      await store.table(table.records).delete`id = ${recordId}`
    },
  }))
  .query(() => ({
    /** 元のプラグインの、名前が `typeName` のテーブル定義のレコード (`put` の `tableDef` の名前) */
    type: (typeName: string) => [
      {
        idColumn: table.records.columns.id,
        condition: {
          column: table.records.columns.type,
          operator: 'equal',
          value: typeName,
        },
      },
    ],
    /** 名前が `typeName` のテーブル定義の、ID が `id` の 1 件 (source をまたいで名前は重ならないので、1 件に決まる) */
    record: (typeName: string, id: string) => [
      {
        idColumn: table.records.columns.id,
        condition: {
          connection: 'and',
          conditions: [
            {
              column: table.records.columns.type,
              operator: 'equal',
              value: typeName,
            },
            { column: table.records.columns.id, operator: 'equal', value: id },
          ],
        },
      },
    ],
    createdAt: (datetime: string) => [
      {
        idColumn: table.records.columns.id,
        condition: {
          column: table.records.columns.createdAt,
          operator: 'less_than',
          value: new Date(datetime).getTime(),
        },
      },
    ],
  }))
  .define()
