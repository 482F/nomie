## 0. 先に確かめる前提 (moto g24 と Windows はユーザーの承認と手が要る)

- [ ] 0.1 moto g24: 試作の版 (net.f482.nomie.spike) で、予約を作ってから再起動してロックを解き、時刻に鳴るか (再起動はユーザーにしてもらう)
- [ ] 0.2 moto g24: 予約を作ってから同じ識別子の新しい版を入れ、時刻に鳴るか
- [ ] 0.3 moto g24: 残り時間の通知の Chronometer の逆算が、ロック画面で進むか (試作に足して確かめる)
- [ ] 0.4 Windows と Linux: 見えない本体のウィンドウの Worker の timer が、画面を閉じて 30 分置いても遅れないか。開いたばかりの窓で Web Audio の音が鳴るか
- [ ] 0.5 moto g24: 試作のアラーム (`plugins/media` の予約 1 つ) が debug 版に残っていないか。セキュリティのアプリが試作を出した理由 (外に出した受け手か)

## 1. Android の `plugins/ring`

- [ ] 1.1 プラグインを作り、試作のアラームの部分を移す (`:ring` のプロセス、`exported=false`)。`plugins/media` からアラームの口を外す
- [ ] 1.2 SQLite (予約・出来事・覚えた `(id, at)`)、`replace`・`peek`・`ack`・`retain`・`retainPlugins`・`clearWorkspace`、`notifyChange` (確かめ: Kotlin の単体テスト。決まりは `firing-book` のテストと同じ場合を通す)
- [ ] 1.3 鳴らす (`alarm`・`notify`)、まとめて止める、5 分で止める、残り時間の通知と通知から止める
- [ ] 1.4 予約し直し (起動の後・更新の後・時計・許可)、60 秒の決まり
- [ ] 1.5 `request_notification_permission` の invoke

## 2. 本体と Rust

- [ ] 2.1 `client-core/firing/rust-firing-port.ts` と答えの検査 (確かめ: メモリの `call` で firing のシナリオを流す)
- [ ] 2.2 Rust: `firing_android.rs` (JNI の `call`・`RingWatcher`・本体へのメッセージ `{ kind: 'firing' }`)、`exec` のコマンド、JNI を本体の thread の外で呼ぶ
- [ ] 2.3 `engine-host.ts` に Android の口、`tauri-host.ts` に時計の口と `ringer`、`ring_window_open` のコマンドと窓、データのフォルダを外すときの `firing_retain`
- [ ] 2.4 画面の側の `#/ringing` のルート (鳴っている帯と音。vueutil の部品を使う) と、UI プラグインの `requestRingPermission`

## 3. 確かめと締め

- [ ] 3.1 `pnpm run check`・`test:yield`・`mutate --since`
- [ ] 3.2 moto g24 (ユーザーの承認の後): spec の Android のシナリオ (閉じて鳴る・書き換え・知らせ・まとめて止める・5 分・再起動・更新・過ぎる・通知から止める・ほかのアプリから呼べない)
- [ ] 3.3 Windows (ユーザーの承認の後) と Linux: PC のシナリオ
- [ ] 3.4 architecture.md (PC は Worker の時計の口、Android の `:ring`) と backlog (direct boot・PC の自動起動・OS の通知・好きな音)
