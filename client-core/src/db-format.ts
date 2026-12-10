/*
 * DB ごとの、テーブルの持ち主ごとの形式の記録と、今の形式との照合
 */

/** DB を新しく作ったか (`create`)、既存の DB を開いたか (`open`)。開く経路では、内部の表を作らない */
export type DbOpenMode = 'create' | 'open'
