import { defineIndex } from '../../definer/index.ts'
import { normalizeText, normalizeWord } from './normalize.ts'
import * as table from './table.ts'

/**
 * 本文の索引の提供者。元のプラグインのレコードごとに 1 つの本文を持つ。元のプラグインが consume の中で、
 * 書き口の `put` / `remove` で登録する。operation を持たず、プラグインの名前の一覧と同期に現れない
 */
export const textIndexDef = defineIndex()
  .name('text')
  .table(table)
  .writer(({ store }) => ({
    /** レコードの本文を登録する。同じレコードの本文があれば置き換える */
    async put(recordId: string, text: string) {
      await store.table(table.records).saveAll([
        {
          id: table.records.columns.id.as(recordId),
          text: normalizeText(text),
        },
      ])
    },
    /** レコードの本文を消す。無ければ何もしない */
    async remove(recordId: string) {
      await store.table(table.records).delete`id = ${recordId}`
    },
  }))
  .query(() => ({
    /**
     * そろえた本文が、そろえた語 (`normalizeWord`) を部分に含むレコード。そろえて空になる語はどのレコードにも一致しない
     */
    contains: (word: string) => {
      const value = normalizeWord(word)
      if (value === '') {
        return []
      }
      return [
        {
          idColumn: table.records.columns.id,
          condition: {
            column: table.records.columns.text,
            operator: 'contains' as const,
            value,
          },
        },
      ]
    },
  }))
  .define()
