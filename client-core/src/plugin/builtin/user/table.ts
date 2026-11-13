import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

/**
 * ワークスペースのユーザ。handle が主キーで、`id` 列を持たない (他のプラグインは、ただの文字列で handle を持つ)。
 * 行は常に `register` から作る。表示名は列に持たず、`renamedName ?? registeredName` で求める
 */
export const users = createTableDef(
  'users',
  ({ string, integer }) => ({
    handle: { type: string(), notNull: true },
    /**
     * 登録 (同じ handle の register のうち (lamport, id) が最も先のもの) の表示名・lamport・operation の id。
     * 登録時刻は operation の id (UUIDv7) から導く
     */
    registeredName: { type: string(), notNull: true },
    registerLamport: { type: integer(), notNull: true },
    registerOperationId: { type: string(), notNull: true },
    /** 表示名の変更 (同じ handle の rename のうち (lamport, id) が最も後のもの)。無ければ 3 つとも null */
    renamedName: { type: string() },
    renameLamport: { type: integer() },
    renameOperationId: { type: string() },
  }),
  { primaryKey: ['handle'] }
)
export type User = ExtractRecordType<typeof users.columns>
