import type { SearchTree } from '../search.ts'

/*
 * 中身 (blob) の口の、画面と本体の両方が使う型。境を越えるので JSON の値だけで作る
 */

/** 中身の、この端末での状態。上から順に、当てはまる最初のもの */
export type BlobState =
  /** 手元に全部ある */
  | { status: 'stored' }
  /** 取る予定が無い (どのプラグインも要ると言っておらず、画面も開こうとしていない) */
  | { status: 'notRequested' }
  /** 容量が足りずに止まっている */
  | { status: 'storageFull' }
  /** 取っている途中。受け取った量と全体の大きさ (バイト) */
  | { status: 'fetching'; received: number; size: number }
  /** この端末が従量制の回線なので待っている */
  | { status: 'metered' }
  /** つながっている端末のどれも渡せない (持っていないか、従量制の回線)。渡せるようになったら取る */
  | { status: 'noHolder' }
  /** 順番を待っている */
  | { status: 'queued' }

/** 選ぶ record。検索の条件に合うものか、record の ID の一覧 */
export type BlobRecords = { search: SearchTree } | { records: string[] }

/** 進捗を求める範囲。`wanted` は、その名前のプラグインがこの端末に要ると言っている中身の全体 */
export type BlobTarget = BlobRecords | { wanted: string }

/** 種類での絞り込み。`image/png` か `image/*` の形。省略か空ならすべて */
export type BlobFilter = { mediaTypes?: string[] }

/** record が使っている中身 1 つ */
export type BlobListItem = {
  blob: string
  /** 登録したプラグインの名前 */
  plugin: string
  recordId: string
  mediaType: string
  /** 大きさ (バイト) */
  size: number
  state: BlobState
}

/** まとまりの数と量 (バイト)。同じ中身は 1 つに数える */
export type BlobAmount = { count: number; bytes: number }

/** 進捗。`stored` の `count` は全部そろった中身の数で、`bytes` は取っている途中の分を含む */
export type BlobProgress = { stored: BlobAmount; total: BlobAmount }
