## 0. 先に確かめる前提 (moto g24 と Windows はユーザーの承認と手が要る)

- [ ] 0.1 moto g24: 試作の版 (net.f482.nomie.spike) で、予約を作ってから再起動してロックを解き、時刻に鳴るか (再起動はユーザーにしてもらう)
- [ ] 0.2 moto g24: 予約を作ってから同じ識別子の新しい版を入れ、時刻に鳴るか
- [ ] 0.3 moto g24: 残り時間の通知の Chronometer の逆算がロック画面で進むか、スワイプで消せるか。裏の同期の 1 回から、`setAlarmClock` に今の時刻で入れた予約が鳴るか (試作に足して確かめる)
- [ ] 0.4 Windows と Linux: 開いたばかりの小さな常に前面の窓で、Web Audio の音が鳴るか (利用者の操作なし)、フォーカスを取らずに窓を出せるか。断られたら Decision 4 の分岐をユーザーに聞く
- [ ] 0.5 moto g24: 外に出した受け手を外した版を入れ直しても、セキュリティのアプリが同じ画面を出すか。新しい識別子で入れたときに、全画面の通知の許可が既定で有るか。前面のサービスの種類 `systemExempted` で鳴らせるか
- [ ] 0.6 moto g24: `:ring` のプロセスでアプリの Rust のライブラリを読む時間と、読んで JNI の関数を 1 つ呼べるか (Tauri の初期化が走らないか)。だめなら決まりだけの小さなライブラリか、Kotlin に決まりを書く (ユーザーが判断する点の 11 の (a))

## 1. 決まりと場合の表

- [ ] 1.1 `client-core/src/firing/firing-rules.ts` と `firing-cases.json`。`firing-book.ts` を決まりの外側にし、5 分の上限・まとめて止める・`notify` の扱いを web 版に入れる。境の `stopFiring` をまとめて止める形に、`notice` の知らせとページの通知 (`tag`)
- [ ] 1.2 Rust の crate `src-tauri/firing` (Tauri に依らない) と、表を読む `cargo test -p nomie-firing`
- [ ] 1.3 Rust の決まりを JNI で呼ぶ口 (`:ring` から。状態と答えは JSON)

## 2. Android の `plugins/ring`

- [ ] 2.1 プラグインを作る (`:ring` のプロセス、どれも `exported=false`、依存は `androidx.core` だけ)。試作のアラームの部分を写して書き直す。debug の source set に、裏の同期の 1 回を今すぐ動かす受け手
- [ ] 2.2 SQLite (予約・鳴っている・出来事・覚えた `(id, at)`、版が違えば作り直す)、口の 6 つの method と lock、`notifyChange` の URI に scope
- [ ] 2.3 鳴らす (`alarm`・`notify`。全画面の通知の許可が無いとき、通知の許可が無いとき 30 秒)、作り直す前の予約を鳴らさない、まとめて止める、5 分で止める、残り時間の通知と通知から止める、すぐ鳴らすものを `setAlarmClock` で
- [ ] 2.4 予約し直し (起動の後・更新の後・時計・許可。受け手は manifest で無効にし、予約がある間だけ有効)、`replace` の後に全予約を入れ直す
- [ ] 2.5 `request_notification_permission` の invoke (通知の許可と全画面の通知の設定)。画面を開いているときに `alarm` が初めて入ったら 1 回だけ求める

## 3. Rust と本体

- [ ] 3.1 `firing.rs` (PC。データのフォルダの `id` ごとのメモリの状態と 1 本の thread、終了の確かめが済んだら止める)、`firing_android.rs` (JNI の `call`・`RingWatcher`)、`firing_*` のコマンド (データのフォルダを呼んだ本体から決める)、`ToHost::Firing`
- [ ] 3.2 `ring` の窓 (ラベル・capability・`ring_list`・`ring_stop`・フォーカスを取らずに出す)、`ring.html` (vueutil の部品)、トレイとタブの保存と終了が `ring` を数えないこと
- [ ] 3.3 `client-core/firing/rust-firing-port.ts` と答えの検査 (確かめ: メモリの `call` で firing のシナリオを流す)、`rust-host.ts` と `host-runner.ts` のメッセージの分岐を網羅の検査に、Rust の `ToHost` の種類と TypeScript の型を照らすテスト
- [ ] 3.4 `engine-host.ts` (Android。Linux の確かめの口では `firing: null`) と `tauri-host.ts` に口を渡す。Tauri 版は `ringer` を渡さない
- [ ] 3.5 UI プラグインの `requestRingPermission`

## 4. 確かめと締め

- [ ] 4.1 `pnpm run check`・`test:yield`・`mutate --since`・`browser-check.ts` (境と web の本体を変えるため)。Rust のビルド環境で `cargo test -p nomie-firing` (WSL は作業のフォルダを git にしてから `nix develop` する)
- [ ] 4.2 moto g24 (ユーザーの承認の後): spec の Android のシナリオ (裏の同期の書き換えは debug の版の受け手で起こす)
- [ ] 4.3 Windows (ユーザーの承認の後) と Linux: PC のシナリオ (2 つのデータのフォルダ、トレイに隠している間、`notify`、終了)
- [ ] 4.4 architecture.md (PC の予約は Rust、Android の `:ring`、決まりの場合の表、データのフォルダの境) と backlog (direct boot・PC の自動起動・終了をまたぐ覚え・OS の通知・好きな音・裏の再生)
- [ ] 4.5 change `device-local-timer` を archive してから、この change を archive する
