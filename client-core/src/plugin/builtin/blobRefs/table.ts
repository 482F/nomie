import { createIndexTableDef } from '../../definer/define-index.ts'

// source 列 (元のプラグインの名前) と主キー (source, id) は createIndexTableDef が足す
export const refs = createIndexTableDef('blobRefs', ({ string, integer }) => ({
  /** record の ID と番号の組の JSON のテキスト (1 つの record が複数の中身を使うため) */
  id: { type: string(), notNull: true },
  recordId: { type: string(), notNull: true },
  /** 使っている中身の番号。書式に合わないもの (後の版のもの) も入る */
  blob: { type: string(), notNull: true },
  /** 種類 (`image/png` など) */
  mediaType: { type: string(), notNull: true },
  /** 大きさ (バイト)。元のプラグインが書いた値で、取る前の表示に使う */
  size: { type: integer(), notNull: true },
}))
refs.setIndexes(refs.columns.recordId).setIndexes(refs.columns.blob)
