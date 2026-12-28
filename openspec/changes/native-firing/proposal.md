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
- PC (Windows・Linux): 本体のウィンドウの Worker が web 版と同じ時計の口 (`createTimerFiringPort`) を使う。鳴ると、Rust のコマンドで小さな常に前面の窓 (そのデータのフォルダの画面の窓) を開き、窓が音を鳴らして止めるボタンを出す
- 試作 `plugins/media` のアラームの部分 (1 つだけの予約・invoke のコマンド) を外す (裏の再生の部分は残す)
- 画面の側に、鳴らす許可を求める口を足す (web は通知の許可、Android は通知の許可、PC は何もしない)

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `firing` (change `device-local-timer` で足すもの): Android と PC の保存先の口の要件を足す
- `tauri-app`: Android の `ring` プラグインと、PC の鳴っている窓を足す

## Impact

- client-core: `firing/rust-firing-port.ts` (Rust のコマンドを呼ぶ保存先の口。PC の Worker と Android の QuickJS の本体が共に使う)
- client-web: `host-side/rust-host.ts`・`engine-host.ts`・`tauri-host.ts`、画面の鳴っている窓のルート
- client-tauri: `plugins/ring` (Kotlin)、`src/firing_android.rs`、`src/data_folder.rs` のコマンドと本体へのメッセージ、鳴っている窓を開くコマンド、`capabilities`
- 前提の枝: `claude-duet/tauri-user-plugins` (トレイ・タブ・Android の本体・端末ごとの設定を合わせ済み) と `claude-duet/media-alarm-proto`
- 依存を足さない (Android は SQLite を `android.database.sqlite` で、PC は既存の Tauri の窓で)
