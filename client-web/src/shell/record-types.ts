import { messages } from '@nomie/client-core/plugin/builtin/message/table.ts'

/*
 * 1 件へのリンク `r/<type>/<id>` にできる type の一覧 (record のテーブル定義)。
 * 宣言の `useLink().record` の引数はこの一覧の要素に限り、外枠の表 (ui-plugins.ts の `recordScreens`) はこの一覧の type をちょうど覆う。
 * UI プラグインを import しない (define-ui.ts が import するので、ここが UI プラグインを import すると循環する)
 */

export const recordTypes = [messages] as const

/** 1 件へのリンクにできる record のテーブル定義 */
export type RecordTable = (typeof recordTypes)[number]

/** 1 件へのリンクにできる type (テーブル定義の名前) */
export type RecordType = RecordTable['name']
