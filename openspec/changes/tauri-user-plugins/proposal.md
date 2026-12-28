# Proposal: Tauri 版でユーザーのプラグインを読み込む

## Why

ユーザーのプラグイン (change `user-plugins`・`user-plugin-build`・`plugin-shared-libs`) は web 版でだけ動き、ふだん使う Windows と Android の Tauri 版では写しを読まず、プラグインの画面も「まだ使えない」と出していた。
音楽のプレイヤー (`482f/nomie-plugins` の `plugins/music`、`f482.music`) と、この後に作るタイマー (`f482.clock`) を Windows と Android で使うために、Tauri 版にも写しの置き場所と読み込みが要る
(2026-12-28 にユーザーが「Tauri 対応を進めてください」と頼んだ)。

## What Changes

- 写しの置き場所を、データのフォルダの直下の暗号化した DB (`plugins.db`、鍵はフォルダの鍵) に置く。画面のウィンドウと本体 (PC の本体のウィンドウ、Android の QuickJS) が Rust のコマンドで読み書きする
- PC の本体のウィンドウの Worker は blob: の module で、Android の QuickJS の本体は名前を付けて宣言した module で、写しの core を読む。写しを読み込む関数 (`ImportModule`) は URL と名前空間を返す形にする (写しを作る側に変わりは無い)
- 画面のウィンドウは、データのフォルダを開いてから外枠を描く前に、写しの ui と見た目を読む
- プラグインの画面に「写しを読んで開き直す」「写しを読まずに開き直す」を足し、写しを変えた後の「再読み込み」は本体を始め直してからページを読み直す
- Tauri の CSP を web 版と同じ中身にし、IPC の通り道を足す
- Linux の Tauri の確かめに `plugins.mjs` を足す

## Capabilities

- 新しい `tauri-user-plugin` (下の spec)。change `user-plugins` の `user-plugin` の「Tauri 版では、写しを読まず、プラグインの画面を出さない」は、archive のときにこの change の要件で置き換える

## Impact

- データのフォルダに `plugins.db` が増える (前の版の nomie は読まない。消しても写しを入れ直せば戻る)
- Rust: `nomie-store` の `shelf.rs`、`data_folder.rs` のコマンド (`shelf_ui`・`shelf_host`・`folder_restart_host`、QuickJS の `shelf_host`・`host_safe`)、capabilities、`nomie-engine` の `importModule`
- TS: `client-core/src/user-plugin/load.ts`・`blob-module.ts`・`rust-shelf-storage.ts`、client-web の本体の入口・ページの読み込み・プラグインの画面
