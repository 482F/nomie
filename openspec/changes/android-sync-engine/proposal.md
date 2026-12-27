# Proposal

## Why

Android 版の裏での同期は、外側 (定期・常時の予定、サービス、通知、権限、設定の画面) だけができていて、本体 (端末の層・DB・接続) はつながっていない (change android-background-sync の tasks 3.1)。
本体は今、画面の WebView のページの Worker で動くので、アプリを閉じると何も動かない。

ユーザーは 2026-12-27 に方式の案 1 を選んだ (「1 でお願いします」):

- 本体は Rust の側の QuickJS で動かし、画面のページは UI だけにしてそれにつなぐ
- 鍵は今と同じく端末の秘密から取る
- データのフォルダのすべてのワークスペースを同期する。定期の 1 回は最長 3 分か、追いつくまで

試作 (2026-12-27、`/mnt/project-files/nomie-proto-qjs`) で、client-core の本体が rquickjs 0.15 の中で動き、Linux で中継サーバの相手と tag を交換できた (相手の tag が届くまで約 230 ms、JS のヒープ 1.7 MiB)。aarch64 の Android 向けのビルドも通った。

## What Changes

- client-tauri に crate `nomie-engine` を足す。QuickJS (rquickjs) の上で本体の JS の bundle を動かし、Web の API の足りない分 (timer・EventTarget・AbortController・TextEncoder・crypto の一部・WebSocket・TransformStream の最小形) を JS と Rust で補う
- client-web に本体の新しい入口 `host-side/engine-host.ts` を足し、`tauri-host.ts` と共通の部分 (Rust の保存先の口・通り道の扱い) を 1 つの module に分ける。esbuild で 1 つの JS にまとめ (`pnpm --filter @nomie/client-web run build:engine`)、`nomie-engine` が埋め込む
- Android では、データのフォルダを開くと本体を QuickJS で動かす。画面のページは本体の Worker を作らず、PC の画面のウィンドウと同じ Rust の中継 (`relay_connect_ui`・`relay_send_ui`) で本体につなぐ
- データのフォルダの状態 (`data_folder::State`) を、Tauri の管理する状態からプロセスに 1 つの値に移し、画面の無いプロセス (WorkManager・端末の起動) からも同じフォルダを開けるようにする
- 裏での同期の Kotlin の `SyncEngine` を JNI で実装する: 定期の 1 回は、アプリの中のデータのフォルダを端末の秘密で開き、本体を動かし、追いついたか 3 分で閉じる。常時はサービスが動く間、本体を開いたままにする
- 画面と裏の処理が同じプロセスで同じ本体を共有する。どちらかが使っている間は閉じず、両方が手を離したら閉じる
- 保管庫と端末の印の JNI は、tao の入れる `ndk_context` の代わりに、どちらの起動でも入るアプリの context を使う

## Capabilities

### New Capabilities

(無し)

### Modified Capabilities

- `background-sync`: 本体の口が本体につながる (「本体の口と最後の結果」を書き直す)
- `tauri-app`・`tauri-host`・`device-mark`: Android の本体の置き場所が、画面のページの Worker から Rust の QuickJS に変わる (change tauri-data-folder の Decision 8 を上書きする)。
  その change はまだ閉じておらず、これらの spec はその change の中にあるので、この change に差分を置かず、その change を閉じるときに書き直す (その change の作業と取り決める)

## Impact

- client-tauri: 新しい crate `nomie-engine`、`data_folder.rs` (状態をプロセスに 1 つに、本体の種類を 2 つに)、`secret_store.rs`・`device_mark.rs` (アプリの context)、JNI の入口
- client-web: `host-side/` の分け方、`tauri/ui-terminal.ts` (Android も中継でつなぐ)、bundle の build の手順
- plugins/background-sync: `SyncEngine` の実装と、ライブラリの読み込み
- アプリの大きさ: rquickjs と本体の bundle の分 (試作の Android 向けのバイナリは 10.8 MB。既存の分との差は測る)
- Tauri の `beforeBuildCommand` に bundle の build を足す
