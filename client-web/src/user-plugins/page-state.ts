import { invoke, isTauri } from '@tauri-apps/api/core'
import type { CopyResult } from '@nomie/client-core/user-plugin/admit.ts'
import { createOpfsShelfStorage } from '@nomie/client-core/user-plugin/opfs-storage.ts'
import { createRustShelfStorage } from '@nomie/client-core/user-plugin/rust-shelf-storage.ts'
import {
  createPluginShelf,
  type PluginShelf,
} from '@nomie/client-core/user-plugin/shelf.ts'

/*
 * ページの、ユーザーのプラグインの写しの置き場所と、mount の前に読んだ結果 (change user-plugins)。
 * 結果はアプリの組み立て (main.ts、Tauri 版はデータのフォルダを開いた画面) が描く前に 1 回だけ置き、プラグインの画面が読む
 */

let shelf: PluginShelf | null = null

/**
 * ページの写しの置き場所。web 版は OPFS の /nomie/plugins (初めて使うときに作る)。
 * Tauri 版は、開いたデータのフォルダの暗号化した置き場所 (Rust が持つ。change tauri-user-plugins)
 */
export function pageShelf(): PluginShelf {
  shelf ??= createPluginShelf(
    isTauri()
      ? createRustShelfStorage((op, path, data) =>
          invoke('shelf_ui', { op, path, data })
        )
      : createOpfsShelfStorage()
  )
  return shelf
}

let results: ReadonlyMap<string, CopyResult> | null = null

/** mount の前に読んだ、写しの ui の結果を置く */
export function setPageLoadResults(value: ReadonlyMap<string, CopyResult>) {
  results = value
}

/** 写しの ui の結果 (読まなかった起動では null) */
export function pageLoadResults(): ReadonlyMap<string, CopyResult> | null {
  return results
}
