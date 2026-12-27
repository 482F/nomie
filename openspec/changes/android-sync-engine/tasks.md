## 1. 本体を QuickJS で動かす (Linux)

- [ ] 1.1 crate `nomie-engine` を作り、試作の native と polyfill を移す。`Backend` の trait と mpsc の入口を置く (確かめ: `cargo test -p nomie-engine` で polyfill と暗号の既知の値)
- [ ] 1.2 `host-side/rust-host.ts` を分け、`tauri-host.ts` と `engine-host.ts` から使う。`build:engine` と eslint・tsconfig (確かめ: `pnpm run check`)
- [ ] 1.3 `data_folder` の状態をプロセスに 1 つにし、本体の種類 (ウィンドウ・QuickJS) と持ち分を足す。DB とフォルダのコマンドの本体を `Backend` から呼べるようにする (確かめ: cargo test、`NOMIE_ENGINE_HOST=1` の Linux の版で、画面からフォルダを開いて投稿し、node の相手と同期する)
- [ ] 1.4 例のプログラム `peer` で、中継サーバと node の相手で tag を交換する (確かめ: `cargo run -p nomie-engine --example peer`)

## 2. Android につなぐ

- [ ] 2.1 アプリの context の module (Decision 8)。保管庫と端末の印をそこから取る (確かめ: エミュレーターで画面から開き直せ、印が前と同じ)
- [ ] 2.2 Android の画面を中継でつなぎ、`main` を本体のウィンドウから外す (確かめ: エミュレーターで開く・投稿・開き直し)
- [ ] 2.3 JNI の入口と `NativeSyncEngine`。`SyncWorker` の上限を 3 分に (確かめ: Kotlin の単体テスト、エミュレーターで `adb shell cmd jobscheduler run -f` を動かし、閉じたアプリに PC で書いたものが届く)
- [ ] 2.4 常時のサービスで本体を開いたままにする (確かめ: エミュレーターで画面を閉じた後も届く)
- [ ] 2.5 APK の大きさの差を測る

## 3. 実機 (ユーザーに入れ直してよいかを聞いてから)

- [ ] 3.1 moto g24 に入れ直し、定期と常時で、閉じたアプリに PC で書いたものが届くことを確かめる
