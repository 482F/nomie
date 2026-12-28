import type { Firing, FiringEvent } from '../plugin/type.ts'

export type { Firing, FiringEvent }

/** 予約の範囲。web はデータのフォルダを 1 つとして扱う */
export type FiringScope = {
  /** データのフォルダ (PC 版は複数を同時に開ける) */
  dataFolder: string
  /** ワークスペースのフォルダ (登録の識別子) */
  workspace: string
  plugin: string
}

/**
 * 鳴らす土台の保存先の口。版 (web・Android・PC) ごとに実装する。本体は scope ごとに、
 * `peek` → (端末の部分の `settle`) → `ack` → (端末の部分の `firings`) → `replace` の順で呼ぶ。
 * - 鳴らして止めたものを `fired`、鳴る前に通知から止めたものを `cancelled`、時刻を 60 秒より過ぎてから気づいたものを鳴らさずに `missed` として溜める
 * - 溜めた `(id, at)` は `at` から 1 日覚え、その間に `replace` で同じ `(id, at)` が届いても鳴らさない
 */
export type FiringPort = {
  /** scope の予約を、渡した一覧に置き換える */
  replace(scope: FiringScope, firings: readonly Firing[]): Promise<void>
  /** scope に溜まった出来事 (消さない) */
  peek(scope: FiringScope): Promise<FiringEvent[]>
  /** 渡した出来事を消す (`settle` が書き終えた後) */
  ack(scope: FiringScope, events: readonly FiringEvent[]): Promise<void>
  /** データのフォルダの、渡したワークスペースのフォルダに無いものの予約と出来事を消す (端末の層の用意のとき) */
  retain(dataFolder: string, workspaces: readonly string[]): Promise<void>
  /** ワークスペースの、渡したプラグインに無いものの予約と出来事を消す (ワークスペースを開いたとき) */
  retainPlugins(
    dataFolder: string,
    workspace: string,
    plugins: readonly string[]
  ): Promise<void>
  /** ワークスペースの予約と出来事を消す (登録を外すとき) */
  clearWorkspace(dataFolder: string, workspace: string): Promise<void>
  /** 出来事を溜めたことを知らせるリスナを足し、外す関数を返す */
  subscribe(listener: (scope: FiringScope) => void): () => void
}
