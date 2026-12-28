# Design

## Context

- 裏での同期の外側は change android-background-sync でできた。Kotlin の `SyncEngine` (`runOnce(maxMillis)`・`startContinuous`・`stopContinuous`) は、今は何もしない `NotConnectedEngine`
- 保存先は change tauri-data-folder で決まった: DB は Rust (crate `nomie-store`、sqlcipher)、本体の JS は Rust の DB のコマンドを呼ぶ (`client-core/src/rust-sql.ts`)。
  Android は 1 つのウィンドウ `main` が画面と本体を兼ね、本体はそのページの Worker にある (同 change の Decision 8)。データのフォルダはアプリの中の `<app_local_data>/data-folder` で、フォルダの鍵は端末の秘密 (`data-folder-wrap-v1`、Keystore) と合言葉で包んである
- ユーザーの決定 (2026-12-27、案 1): 本体は Rust の側の QuickJS で動かし、画面のページは UI だけにしてつなぐ。鍵は端末の秘密から。データのフォルダのすべてのワークスペースを同期し、定期の 1 回は最長 3 分か追いつくまで
- 試作 (2026-12-27): rquickjs 0.15 (AsyncRuntime) と tokio の current_thread、tokio-tungstenite で、client-core の端末の層がそのまま動いた。足りない Web の API は JS (EventTarget など) と Rust (暗号・WebSocket・timer) で補った。bundle は esbuild の iife で 419 KB
- Android の制約: WorkManager と端末の起動の知らせは、Activity を作らずにアプリのプロセスを起こす。そのとき tao の `onCreate` は走らず、`ndk_context` (保管庫と端末の印の JNI が使う) は入らない。
  tao は `onCreate` で `ndk_context::initialize_android_context` を 1 回だけ呼び、2 回目の初期化は assert で落ちる

## Goals / Non-Goals

**Goals:**

- アプリを閉じていても、定期 (15 分ごと) と常時の設定どおりに、データのフォルダのすべてのワークスペースが中継サーバの相手と同期する
- 画面を開いている間も、同じ本体を使う (画面と裏で本体を 2 つ動かさない。同じ DB を 2 つの本体が開かない)
- 本体の JS は client-core のまま (QuickJS 用に書き換えない)。足りない API は外から補う
- Linux で、本体の JS と Rust の部分を Android 抜きで確かめられる

**Non-Goals:**

- PC 版の本体を QuickJS に移すこと (PC は今の見えない本体のウィンドウのまま。確かめのための切り替えだけ置く)
- プッシュで起こすこと、pinipi の生存確認の間隔を変えること
- 合言葉しか無いフォルダ (端末の包みが無いか、保管庫を読めない) を裏で開くこと。合言葉は画面で入れる
- 共有ストレージのデータのフォルダ (change tauri-data-folder の tasks 3.3)。今のアプリの中のフォルダと、使う人の決めた既定のフォルダだけを裏で開く
- 従量制の回線の判定を本体に渡すこと (本体の `metering` は今の `unknown` のまま。中身の取り寄せの方針で要るときに足す)

## Decisions

### Decision 1: QuickJS の本体は crate `nomie-engine` に置き、Tauri から離す (戻せる)

- `client-tauri/engine` に crate `nomie-engine` を置く。依存は rquickjs・tokio (current_thread)・tokio-tungstenite・暗号の crate (aes-gcm・sha2・hkdf・pbkdf2・getrandom) で、Tauri にも `nomie-store` にも依存しない
- 外との境は trait 1 つ: `Backend` (`call(cmd, args) -> Result<Value, (code, message)>`、`send_ui(to, text)`、`closed()`)。DB とフォルダのコマンドは `Backend` の実装 (src-tauri の `data_folder.rs`) が今の DB のコマンドと同じ本体で行う
- 本体は 1 本の OS の thread で動く: tokio の current_thread の runtime の上で、rquickjs の `AsyncRuntime` を回す。外から本体へのメッセージ (今の `tauri-host.ts` の約束と同じ JSON: 起動、`reassign`、`relay`、`close`) は mpsc で渡し、JS は native の `recv` を待って受け取る
- `Backend::call` は重い (DB の文) ので、tokio の blocking の pool で呼ぶ。1 つの接続の文の順は、TS の実行役が前の文を待つことで保たれる (change tauri-data-folder の Decision 2 と同じ)
- 確かめは Linux で: `cargo test -p nomie-engine` (polyfill の振る舞い、暗号の既知の値)、例のプログラム `cargo run -p nomie-engine --example peer` (試作の形: 中継サーバと node の相手で tag を交換する)
- 比べた案: Hermes・V8 (Android 向けのビルドと大きさが重い)、画面に付けない WebView (Tauri の Android で 2 つ目の WebView に IPC を付けられるかが未確認で、Activity 無しで作れない)

### Decision 2: 足りない Web の API は、JS の polyfill と Rust の native で補う (戻せる)

- JS (crate の `js/polyfill.js`、bundle の前に評価): `EventTarget`・`Event`・`CustomEvent`、`AbortController`・`AbortSignal` (`any`・`timeout` を含む)、`setTimeout`・`setInterval`・`queueMicrotask`、`TextEncoder`・`TextDecoder` (UTF-8 だけ)、
  `TransformStream` の最小形 (tsutil の `binary-message-codec` が使う形だけ)、`Blob`・`File` の空のクラス (`instanceof` のため)、`CryptoKey` のクラス、`performance.now`、`console`、`self = globalThis`、`WebSocket` (`binaryType` は `arraybuffer`)
- Rust (native): timer の sleep、WebSocket の接続と送受信、乱数、SHA-256、AES-GCM、PBKDF2、HKDF、UTF-8 の変換。`crypto.subtle` は client-core と tsutil が使う種類 (`importKey` raw、`encrypt`・`decrypt` AES-GCM、`deriveBits`・`deriveKey` PBKDF2/HKDF、`digest` SHA-256) だけを作り、ほかは `NotSupportedError` を投げる
- 使う種類が増えたら足す。抜けは本体の起動か同期の失敗として出る (黙って違う値を返さない)
- 確かめ: 暗号の既知の値 (Node の WebCrypto で出した値) を cargo test で比べる

### Decision 3: 本体の入口を 2 つにし、共通の部分を 1 つの module に分ける (戻せる)

- `client-web/src/host-side/tauri-host.ts` から、Rust の保存先の口と通り道の扱いを `host-side/rust-host.ts` に分ける。`startRustHost({ call, post })` が、受けたメッセージを渡す `receive` を返す
  - `tauri-host.ts` (PC の Worker): `call` はページへの `{ kind: 'call' }` と返事、`post` は `self.postMessage`
  - `engine-host.ts` (QuickJS): `call` は native の `call`、`post` は native の `post`。起動の引数は自分で決める (`decideHostStart` に `device_mark` と `secret_get_or_create` のコマンドを渡す)
- 本体の入口を守る eslint の規則と `tsconfig.host.json` を、新しい 2 つのファイルにも広げる
- bundle は esbuild で `client-web/dist-engine/engine.js` に出す (`build:engine`。iife、es2023、`import.meta.env.DEV` は false)。Tauri の `beforeBuildCommand` で client-web の build と一緒に作る
- `nomie-engine` の build.rs は bundle を埋め込む。無ければ警告を出して空の bundle を埋め、本体を始めると「bundle が無い」で失敗する (`cargo test` を JS の build 無しでも回せるように)

### Decision 4: データのフォルダの状態をプロセスに 1 つにし、本体の種類を 2 つにする (戻せる)

- `data_folder::State` を Tauri の管理する状態から、プロセスに 1 つの値 (`static`) に移す。Tauri のコマンドも、画面の無い起動の JNI も同じ値を使う
- フォルダ (`Slot`) の本体は 2 種類: 本体のウィンドウ (PC、今のまま) と、QuickJS の本体 (Android)。どちらも世代を持ち、世代が終わると DB の接続を閉じる (今のまま)
- 本体を開いたままにする理由を、フォルダごとに数える: 画面のウィンドウ (今の `ui`) と、裏の処理の持ち分 (`holds`: 定期の 1 回ごとの印と、常時の印)。
  QuickJS の本体は、両方が空になったら閉じる (本体に `close` を送り、`closed` を受けたら世代を終え、フォルダを落としてロックを放す)
- 画面のウィンドウが壊れたとき (Android で戻るボタン)、QuickJS の本体はほかの持ち分があれば閉じない
- 本体を QuickJS で動かすかは、Android では常に、PC では環境変数 `NOMIE_ENGINE_HOST=1` のときだけ (Linux で確かめるため。配る PC 版では使わない)
- 保管庫の鍵を作り直したとき (`end_all_hosts`) は、QuickJS の本体の世代も終える。画面は「開き直す」を出し、裏の持ち分は落とす (次の定期の回で開き直す)

### Decision 5: Android の画面のページは UI だけにし、Rust の中継でつなぐ (change tauri-data-folder の Decision 8 を上書きする。戻せる)

- Android の 1 つのウィンドウ `main` は、PC の画面のウィンドウと同じく `connectRelayTerminal` (`relay_connect_ui`・`relay_send_ui`) でつなぐ。ページに本体の Worker を作らない
- `main` は本体のウィンドウでなくなる: `is_host_label` は Android でも `host-*` だけを本体とし、Android の capability から DB のコマンドを外す (画面のページは DB を直接触れない)
- 本体が裏で先に動いていたら、アプリを開いた画面はそのフォルダに足されるだけ (今の「同じ場所が開いていれば窓を足す」と同じ)。同じ DB を 2 つの本体が開くことは無い

### Decision 6: 裏の処理の入口は JNI に置く (戻せる)

- Kotlin のプラグインに `NativeSyncEngine` を置き、`System.loadLibrary("nomie_lib")` で同じライブラリを読み、JNI の関数を呼ぶ。`SyncEngines.current` をこれにする
  - `nativeInit(context, dataDir)`: アプリの context を Rust に渡し、データのフォルダの場所の元 (アプリのデータのディレクトリ) を覚える。プロセスで 1 回
  - `nativeRunOnce(maxMillis)`: 定期の 1 回。終わるまで呼んだ thread (WorkManager の thread) を止め、結果の文字列を返す
  - `nativeStartContinuous()`・`nativeStopContinuous()`: 常時の持ち分を足す・外す
- 開く場所は、画面の Android と同じ: 使う人の決めた既定のフォルダ、無ければ `<アプリのデータ>/data-folder`。合言葉は渡さない (端末の包みで開けなければ `needs-passphrase`)
- 結果: `synced` (追いついた)、`time-limit` (3 分で切り上げた)、`no-folder` (まだフォルダを作っていない)、`needs-passphrase`、`failed` (誤りの種類を足す)。最後の結果は今の SharedPreferences に残り、画面が出す
- 定期の 1 回の長さ: 最長 3 分 (ユーザーの決定)。WorkManager の 10 分の打ち切りより十分短い。今の `SyncWorker` の 8 分の上限は 3 分に下げる

### Decision 7: 「追いついた」は、DB への書き込みが止まったことで決める (戻せる)

- 端末の層には「相手と追いついた」の知らせが無い。だから Rust が本体の `db_run` を数え、つないでから 20 秒たち、かつ最後の書き込みから 10 秒たったら追いついたとみなす (中継サーバに相手がいなければ 20 秒で終わる)
- 比べた案: client-core に追いついた知らせを足す (operation-sync の取り寄せの終わり)。正確だが core の約束が増えるので、今は外から見る。足りなければ後で足す

### Decision 8: アプリの context は、どちらの起動でも入る 1 つの場所に置く (戻せる)

- `android_context` の module に、プロセスの JavaVM とアプリの context (GlobalRef) を 1 つ持つ。入れるのは `nativeInit` (JNI) と、Tauri の setup (tao が入れた `ndk_context` を写す)。先に入った方を使う
- 保管庫 (`android-native-keyring-store` の `new_with_context`・`delete_with_context`) と端末の印 (`ANDROID_ID`) は、ここから context を取る。`ndk_context` を自分で初期化しない (tao の 2 回目の初期化が assert で落ちるため)

### Decision 9: 同じプロセスの画面と裏の処理 (確かめていない前提に乗る)

- WorkManager の処理とフォアグラウンドサービスは、既定でアプリと同じプロセスで動く。だから Decision 4 の 1 つの状態で、画面と裏が同じ本体を使える
- 未確認: tao が Activity を壊すときにプロセスを落とす件 (change tauri-data-folder の tasks 0.9。実機の戻るボタン)。落ちると、常時の本体も止まる (サービスは START_STICKY で起こし直され、本体を開き直す)。エミュレーターと実機で確かめる
- 未確認: Activity の無いプロセスで、Keystore の鍵 (`user-auth-required=false`) を読めること。読めなければ `needs-passphrase` になる

## Risks / Trade-offs

- [QuickJS の速さ] 試作では PBKDF2 60 万回を Rust に置いて 77 ms。JS で重いのは操作の検証と DB の文の組み立てで、大きなワークスペースの最初の取り寄せは Worker より遅い見込み → 定期の 1 回は 3 分で切り、次の回で続ける
- [API の抜け] client-core か tsutil が新しい Web の API を使うと、QuickJS の本体だけが落ちる → `cargo run --example peer` と Android の確かめで見つける。Linux の確かめを `pnpm run check` に入れるかは後で決める
- [大きさ] rquickjs と bundle の分だけ APK が大きくなる → 測って tasks に書く
- [画面の無いプロセスの電池] 常時は今の設計どおり (通知とサービス)。定期は 15 分ごとに最長 3 分
