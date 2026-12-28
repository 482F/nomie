## Why

change `device-local-timer` で、端末の部分の `firings` を本体が保存先の口 (`FiringPort`) に写す鳴らす土台と、web 版 (本体の Worker の timer) を作った。
Tauri 版 (Android・PC) には保存先の口がまだ無く、タイマー (ユーザーのプラグイン `f482.clock`) を作っても Tauri 版では鳴らない。
Tauri でユーザーのプラグインを読む change (`tauri-user-plugins`) が済んだので、Android と PC の保存先の口を作る。

2026-12-28 に moto g24 (Android 14) で前提を確かめた (枝 `claude-duet/native-firing-spike`): 画面の無いプロセス (裏の同期の 1 回) の Rust から JNI で、
別のプロセスの ContentProvider を呼んで予約を書き換えられ、アプリのプロセスを落としてロックした状態で時刻どおりに鳴り、止めたことが生きている本体のプロセスに `notifyChange` で 2 ms で届いた。

## What Changes

- Android: Kotlin の Tauri プラグイン `client-tauri/plugins/ring` を足す。予約と出来事を `:ring` のプロセスの小さな SQLite に持ち、ContentProvider (外に出さない) を通して読み書きする。
  `setAlarmClock` (音と止める画面) と `setExactAndAllowWhileIdle` (通知だけ) で予約し、起動の後・更新の後・時計の変更・許可の変化で予約し直す。`countdown` の予約は残り時間の通知を出し、通知から止められる
- Android の本体 (QuickJS) は、Rust のコマンド `firing_*` から JNI で ContentProvider を呼ぶ。出来事を溜めた知らせ (`notifyChange`) は、Rust が本体にメッセージで渡す
- PC (Windows・Linux): 予約を Rust のアプリのプロセスに持つ (メモリだけ)。データのフォルダの窓を閉じて本体が閉じても、nomie が動いている間は鳴る。鳴ると、鳴らす専用の小さな常に前面の窓 `ring` を開き、音を鳴らして止めるボタンを出す
- Android も PC も、本体は同じ Rust のコマンド (`firing_*`) と TypeScript の口 (`rust-firing-port.ts`) を使い、出来事の知らせは `ToHost::Firing` で受ける
- 鳴らす決まり (二度鳴らさない・60 秒・まとめて止める・5 分で止める・`notify` はすぐ `fired`) を、TypeScript と Rust の 2 つの実装が 1 つの場合の表で守る (Android の `:ring` は Rust の決まりを JNI で呼ぶ)。web 版の振る舞いもこれに合わせる (帯はまとめて止める)
- Rust の `firing_*` のコマンドは、データのフォルダを呼んだ本体から決める (引数で受け取らない)
- 試作 `plugins/media` (枝 `claude-duet/media-alarm-proto`) は本線に入れない。アラームの部分だけを `plugins/ring` に写して書き直す
- 画面の側に、鳴らす許可を求める口を足す (web は通知の許可、Android は通知の許可、PC は何もしない)

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `firing` (change `device-local-timer` で足すもの): 60 秒の決まりの当て方と `fired` の範囲を直し、Android と PC の保存先の口・鳴り方の共通の決まり・データのフォルダの境を足す
- `tauri-app`: Android の `ring` プラグインと、PC の鳴っている窓を足す

## Impact

- client-core: `firing/rust-firing-port.ts`、`firing/firing-rules.ts` と `firing/firing-cases.json` (決まりと場合の表)、`firing-book.ts` (決まりの外側に。5 分の上限・まとめて止める・`notify` を鳴っている一覧に入れない)
- client-web: `host-side/rust-host.ts`・`engine-host.ts`・`tauri-host.ts`、鳴らす専用の窓のページ `ring.html`、UI プラグインの `requestRingPermission`
- client-tauri: `plugins/ring` (Kotlin)、Tauri に依らない crate `src-tauri/firing` (決まり)、`src/firing.rs`・`src/firing_android.rs`、`src/data_folder.rs` のコマンドと `ToHost::Firing`、`ring` の窓と capability
- 前提の枝: `claude-duet/tauri-user-plugins` (トレイ・タブ・Android の本体・端末ごとの設定を合わせ済み)。試作の枝は合わせない
- 依存を足さない (Android は SQLite を `android.database.sqlite` で、PC は既存の Tauri の窓で)
