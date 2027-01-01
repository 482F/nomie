import type { MessagePort } from 'node:worker_threads'

/*
 * DOM のテストの本体の側の Worker (host-worker.ts) と、それを起こす helper/dom.ts の間でやりとりする値の型。
 * 型だけを置く (dom.ts が host-worker.ts を import すると、本体の側の module を画面の側のスレッドに引き込むため)
 */

/**
 * 最初に作っておく登録。`missing` ならワークスペース DB を消した登録にする (開けなかった項目になる)。
 * `localMissing` なら端末固有の DB を消したフォルダにする (登録を読めない項目になる)
 */
export type InitialEntry = {
  server: { url: string; pass: string }
  workspace: { name: string; pass: string }
  missing?: boolean
  localMissing?: boolean
}

/** workerData の形 */
export type HostWorkerData = {
  /** 境につなぐ通り道 (画面の側の port の相手) */
  port: MessagePort
  /** 立てる中継サーバの番号 (省略すると立てない) */
  relayPort?: number
  /** 作る要求で接続を切るサーバを立てる */
  droppingServer?: boolean
  /** 開けるプラグインに、送り手に送らせてよい type を宣言したテスト用のもの (helper/sendable-plugin.ts) を足す */
  sendablePlugin?: boolean
  /** 最初に作っておく登録 (登録した順) */
  entries?: InitialEntry[]
  /**
   * 登録のパスワードの扱い (省略すると平文)。`unavailable` は保管庫を使えない扱い。
   * `changed` は、最初の登録を鍵 a で作り、本体を鍵 b で用意する (保存したパスワードを読めない項目になる)
   */
  secret?: 'unavailable' | 'changed'
}

/** 親への知らせ */
export type HostWorkerReady = {
  type: 'ready'
  /** 立てた中継サーバの URL とパスワード */
  relay: { url: string; pass: string } | null
  /** 作る要求で接続を切るサーバの URL */
  droppingUrl: string | null
}

/** 親からの指示。close: 本体の端末の層を閉じる、end: 境の本体の側を終える、dispose: すべてを片付けて `disposed` を返す */
export type HostWorkerCommand =
  | { type: 'close' }
  | { type: 'end' }
  | { type: 'dispose' }

/** 片付けた知らせ */
export type HostWorkerDisposed = { type: 'disposed' }
