import {
  createTableDef,
  type ExtractRecordType,
} from '@my/util/sql-store/interface.ts'

/**
 * チャンネル (change channels の Decision 1)。1 行が 1 チャンネル。
 * 作った人・プライベートか・作成時刻は、ログの順で最初の `create` のもので変わらない。設定 (名前・query・タグ) は `create` と `update` の後勝ち
 */
export const channels = createTableDef(
  'channels',
  ({ string, integer, boolean }) => ({
    id: { type: string(), notNull: true },
    /** 作った人 (最初の `create` の operation の user) */
    owner: { type: string() },
    /** プライベートか (作った人の画面にだけ出す) */
    private: { type: boolean(), notNull: true },
    /** 作成時刻 (最初の `create` の operation の作成時刻) */
    createdAt: { type: integer(), notNull: true },
    /** 最初の `create` の operation の id と lamport (重なった `create` から前のものを残すのに使う) */
    createId: { type: string(), notNull: true },
    createLamport: { type: integer(), notNull: true },
    name: { type: string(), notNull: true },
    /** 検索の文字列 (query-language) */
    query: { type: string(), notNull: true },
    /** 投稿時に付けるタグ。`{ name, displayName }` の配列の JSON (body のスキーマで検査した値だけを書く) */
    tags: { type: string(), notNull: true },
    /** 今の設定を書いた operation (`create` か `update`) の id と lamport (後勝ちの比較に使う) */
    settingsId: { type: string(), notNull: true },
    settingsLamport: { type: integer(), notNull: true },
    /** 削除済みか。取り消しは無い */
    deleted: { type: boolean(), notNull: true },
  })
)
export type ChannelRow = ExtractRecordType<typeof channels.columns>
