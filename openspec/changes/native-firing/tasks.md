## 0. 先に確かめる前提 (moto g24 と Windows はユーザーの承認と手が要る)

- [ ] 0.1 moto g24: 試作の版 (net.f482.nomie.spike) で、予約を作ってから再起動してロックを解き、時刻に鳴るか (再起動はユーザーにしてもらう)
- [ ] 0.2 moto g24: 予約を作ってから同じ識別子の新しい版を入れ、時刻に鳴るか
- [ ] 0.3 moto g24: 残り時間の通知の Chronometer の逆算がロック画面で進むか、スワイプで消せるか (試作に足して確かめる)
- [ ] 0.4 Windows と Linux: 開いたばかりの小さな常に前面の窓で、Web Audio の音が鳴るか (利用者の操作なし)。断られたら Decision 4 の分岐をユーザーに聞く
- [ ] 0.5 moto g24: 試作の版を消して入れ直しても、セキュリティのアプリが同じ画面を出すか (外に出した受け手を外した版で)

## 1. 決まりと場合の表

- [ ] 1.1 `client-core/src/firing/firing-cases.json` と、`firing-book.ts` が表を読むテスト。5 分の上限とまとめて止めることを `firing-book.ts` に足す (web 版)
- [ ] 1.2 Rust の `firing_rules.rs` と、表を読む `cargo test`。`pnpm run check` に Rust のテストを入れる
- [ ] 1.3 Kotlin の `FiringRules.kt` (Android の API に触れない) と、表を読む JUnit のテスト

## 2. Android の `plugins/ring`

- [ ] 2.1 プラグインを作る (`:ring` のプロセス、どれも `exported=false`、依存は `androidx.core` だけ)。試作のアラームの部分を写して書き直す
- [ ] 2.2 SQLite (予約・出来事・覚えた `(id, at)`、版が違えば作り直す)、口の 6 つの method と lock、`notifyChange` の URI に scope
- [ ] 2.3 鳴らす (`alarm`・`notify`)、まとめて止める、5 分で止める、残り時間の通知と通知から止める
- [ ] 2.4 予約し直し (起動の後・更新の後・時計・許可。受け手は manifest で無効にし、予約がある間だけ有効)、`replace` で全予約を入れ直す
- [ ] 2.5 `request_notification_permission` の invoke

## 3. Rust と本体

- [ ] 3.1 `firing.rs` (PC。メモリの予約と 1 本の thread)、`firing_android.rs` (JNI の `call`・`RingWatcher`)、`firing_*` のコマンド、`ToHost::Firing { scope }`
- [ ] 3.2 `ring` の窓 (ラベル・capability・`ring_list`・`ring_stop`)、`ring.html` (vueutil の部品)、トレイとタブの保存が `ring` を数えないこと
- [ ] 3.3 `client-core/firing/rust-firing-port.ts` と答えの検査 (確かめ: メモリの `call` で firing のシナリオを流す)、`rust-host.ts` のメッセージの分岐を網羅の検査に
- [ ] 3.4 `engine-host.ts` (Android。Linux の確かめの口では `firing: null`) と `tauri-host.ts` に口を渡す。Tauri 版は `ringer` を渡さない。データのフォルダを外すときの `firing_retain`
- [ ] 3.5 UI プラグインの `requestRingPermission`

## 4. 確かめと締め

- [ ] 4.1 `pnpm run check` (Rust のテストを含む)・`test:yield`・`mutate --since`、WSL で Kotlin のテスト
- [ ] 4.2 moto g24 (ユーザーの承認の後): spec の Android のシナリオ
- [ ] 4.3 Windows (ユーザーの承認の後) と Linux: PC のシナリオ (2 つのデータのフォルダ、トレイに隠している間を含む)
- [ ] 4.4 architecture.md (PC の予約は Rust、Android の `:ring`、決まりの場合の表) と backlog (direct boot・PC の自動起動・OS の通知・好きな音・裏の再生)
- [ ] 4.5 change `device-local-timer` を archive してから、この change を archive する
