## 1. 本体を QuickJS で動かす (Linux)

- [x] 1.1 (2026-12-27: polyfill・暗号・timer・コマンド・受け口の 4 本の cargo test が通った) crate `nomie-engine` を作り、試作の native と polyfill を移す。`Backend` の trait と mpsc の入口を置く (確かめ: `cargo test -p nomie-engine` で polyfill と暗号の既知の値)
- [x] 1.2 (2026-12-27: bundle は 410 KB。`pnpm run check` の 1632 件と lint が通った) `host-side/rust-host.ts` を分け、`tauri-host.ts` と `engine-host.ts` から使う。`build:engine` と eslint・tsconfig (確かめ: `pnpm run check`)
- [x] 1.3 (2026-12-27: linux-check の full・close・two・default・passphrase を、QuickJS の本体と本体のウィンドウの両方で流して通った。PC の確かめでは最後のウィンドウを閉じても本体が DB を閉じ終えるまでアプリを終えない) `data_folder` の状態をプロセスに 1 つにし、本体の種類 (ウィンドウ・QuickJS) と持ち分を足す。DB とフォルダのコマンドの本体を `Backend` から呼べるようにする (確かめ: cargo test、`NOMIE_ENGINE_HOST=1` の Linux の版で、画面からフォルダを開いて投稿し、node の相手と同期する)
- [x] 1.4 例のプログラムの代わりに linux-check の `background.mjs` (画面を閉じたフォルダ A に、フォルダ B の画面の投稿が `nomie --background-run-once` で届く。2026-12-27: 20.1 秒で synced、中継サーバを止めてから A に見えた)

## 2. Android につなぐ

- [x] 2.1 (2026-12-27: エミュレーターで、画面の無いプロセスでも保管庫を読んでフォルダを開けた) アプリの context の module (Decision 8)。保管庫と端末の印をそこから取る (確かめ: エミュレーターで画面から開き直せ、印が前と同じ)
- [x] 2.2 (2026-12-27: エミュレーターで作る・投稿・開き直し。戻るボタンで Activity が壊れた後に開き直すと、同じ場所を選び直して動いている本体に足す) Android の画面を中継でつなぎ、`main` を本体のウィンドウから外す (確かめ: エミュレーターで開く・投稿・開き直し)
- [x] 2.3 (2026-12-27: `android-check/background.mjs`。アプリのプロセスを落として相手が投稿し、時計を進めて予約を動かすと 23 秒で synced、中継サーバを止めてから開いて見えた。Kotlin の単体テスト 10 件) JNI の入口と `NativeSyncEngine`。`SyncWorker` の上限を 3 分に (確かめ: Kotlin の単体テスト、エミュレーターで `adb shell cmd jobscheduler run -f` を動かし、閉じたアプリに PC で書いたものが届く)
- [x] 2.4 (2026-12-27: 戻るボタンの後もプロセスが残り、落ちた記録は無く、30 秒の間に相手が書いたものが届いた) 常時のサービスで本体を開いたままにする (確かめ: エミュレーターで画面を閉じた後も届く)
- [x] 2.5 (2026-12-28: aarch64 の release (署名なし) で、main (97eeeb0) の 23.1 MB に対しこの変更は 27.9 MB (+4.9 MB)。ほぼ `libnomie_lib.so` の増え (21.4 MB → 26.2 MB、QuickJS・WebSocket と TLS・暗号の crate と埋め込んだ本体の bundle)) APK の大きさの差を測る (debug の版はデバッグの情報で大きく、比べられない。release で測る)

## 3. 実機 (ユーザーに入れ直してよいかを聞いてから)

- [x] 3.1 (2026-12-28: 定期は戻るボタンで閉じた後、予約どおり 20 秒で synced し、Windows の投稿が届いた。常時も届いた。電池が「制限」だと予約自体が入らない。
  戻るボタンで画面が閉じると Tauri が終える求めを出す。裏の同期が本体を持っている間にプロセスを残すと、開き直した画面に Tauri がつながらず命令が返らないので、待たずに終え、常時のサービスは OS が 1 秒ほどで始め直す。
  debug の版は QuickJS・暗号の crate と `nomie-engine` を最適化しないと接続の時間切れを越えた (PBKDF2 が 8.6 秒、最適化して 0.7 秒)) moto g24 に入れ直し、定期と常時で、閉じたアプリに PC で書いたものが届くことを確かめる
- [ ] 3.2 常時で戻るボタンの後もプロセスを終えずに済むよう、Activity を同じプロセスで作り直したときに Tauri の画面をつなぎ直せるか調べる (今は終えて、OS が落ちたサービスとして始め直す)
