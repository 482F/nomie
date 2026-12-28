import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

/**
 * ワークスペースの送り手 (sender-runtime) の一覧。送り手の ID (pinipi の投函者の ID) が主キー。
 * 登録 (同じ送り手の register のうち (lamport, id) が最も先のもの) の列は、取り消しだけが届いた送り手では null。
 * 取り消しは戻せない (一度 true になったら変えない)
 */
export const senders = createTableDef(
  'senders',
  ({ string, integer, boolean, json }) => ({
    senderId: { type: string(), notNull: true },
    /** 投函者の署名の公開鍵 (pinipi の形の文字列) */
    publicKey: { type: string() },
    /** 送り手が作る operation の actor */
    actor: { type: string() },
    /** 送り手が作る operation の user */
    handle: { type: string() },
    displayName: { type: string() },
    /** 送ってよい (plugin, type) の一覧 */
    allowed: { type: json<{ plugin: string; type: string }[]>() },
    registerLamport: { type: integer() },
    registerOperationId: { type: string() },
    revoked: { type: boolean(), notNull: true },
  }),
  { primaryKey: ['senderId'] }
)
export type Sender = ExtractRecordType<typeof senders.columns>
