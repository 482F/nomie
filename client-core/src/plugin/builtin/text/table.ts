import type { ExtractRecordType } from '@my/util/sql-store/interface.ts'
import { createIndexTableDef } from '../../definer/index.ts'

// source 列 (元のプラグインの名前) と主キー (source, id) は createIndexTableDef が足す
export const records = createIndexTableDef('textRecords', ({ string }) => ({
  id: {
    type: string(),
    notNull: true,
  },
  /** そろえた本文 (`normalizeText`) */
  text: {
    type: string(),
    notNull: true,
  },
}))
// contains は 3 文字以上の語を全文索引で、それ未満を LIKE で引く (client-core/src/search.ts)
records.setFullTextIndex(records.columns.text, { tokenize: 'trigram' })

export type TextRecord = ExtractRecordType<typeof records.columns>
