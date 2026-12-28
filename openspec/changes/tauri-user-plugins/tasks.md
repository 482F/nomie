## 1. 置き場所

- [x] 1.1 `nomie-store` の `shelf.rs` (パスの検査・暗号化・重なり) と cargo test
- [x] 1.2 `data_folder.rs` のコマンド (`shelf_ui`・`shelf_host`・`folder_restart_host`、QuickJS の `shelf_host`・`host_safe`、`folder_state` と `host_hello` の `safe`) と capabilities

## 2. 読み込み

- [x] 2.1 `ImportModule` を URL と名前空間を返す形にする (blob・data・QuickJS)
- [x] 2.2 `rust-shelf-storage.ts` と、`rust-host.ts`・`tauri-host.ts`・`engine-host.ts`・`host-runner.ts` の読み込み
- [x] 2.3 `nomie-engine` の `importModule` と cargo test
- [x] 2.4 画面のウィンドウの読み込み (`DataFolderRoot.vue`・`page-boot.ts`・`page-state.ts`) と、プラグインの画面の始め直し

## 3. CSP と確かめ

- [x] 3.1 Tauri の CSP と `config.spec.ts`
- [x] 3.2 Linux の Tauri の台本 `plugins.mjs` (本体のウィンドウと QuickJS)
- [ ] 3.3 Windows の実機で音楽のプレイヤーを取り込んで鳴らす
- [ ] 3.4 Android の実機 (moto g24) で同じく確かめる
- [ ] 3.5 change `user-plugins` を archive してから、この change を archive する (`user-plugin` の Tauri の一文を置き換える)
