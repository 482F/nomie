# Review

## 結論

直してから進める。Android で通知の許可が無いときに、音だけが鳴って止める手段が出ない場合が design と spec に無い。web の `notify` を鳴っている一覧から外した後に、ページへ届ける道も決まっていない。
あわせて、決まりを 3 つの言語に書く判断 (ユーザーが判断する点の 11) は、実装の数を減らす案と比べずにユーザーに出している。

## 指摘

### Android で通知の許可が無いと、音だけが鳴り、止める画面も止めるボタンも出ない (`notify` は黙って `fired` になる)

- 根拠: Decision 9 と spec「鳴らす許可を求める口」は、許可を求めるのを UI プラグインに任せ、「nomie 自身は求めない」とする。
  Decision 5 の逃げ道は、全画面の通知の許可が無いときに「音と、止めるボタンを持つ鳴っている通知」を出すことだけ。止める画面は全画面の通知から出し、止めるボタンも通知の上にある。
  Android 13 以降、通知の許可 (POST_NOTIFICATIONS) は新しく入れたアプリでは無く、許可が無ければ通知は出ない。全画面の通知も通知の一種なので出ない (推測。Android の振る舞い。実機では試していない)。
  今のアプリで通知の許可を求めるのは、裏の同期を常時に切り替えるときだけ (`client-tauri/plugins/background-sync/android/src/main/java/net/f482/nomie/backgroundsync/BackgroundSyncPlugin.kt:76-79`)。既定は定期なので、許可が無いままの端末はありうる。
  試作は許可を求めてから試している (`claude-duet/native-firing-spike` の `plugins/media` の `request_notification_permission`)
- 確かさ: 推測 (Android の許可の振る舞い)。design と spec に、この場合が無いことは確かめた
- 放置した場合: 許可を求めないプラグインか、許可を断った人の端末で、`alarm` は前面のサービスの音だけが鳴り、止める手段が無いまま 5 分鳴り続ける (ロック中なら画面も出ない)。
  `notify` は表示されないのに `fired` になり、プラグインは「出した」と扱う。
  直し方は、許可が無い場合の鳴り方を決めて spec のシナリオ (全画面の通知の許可が無い、と並べて「通知の許可が無い」) を足すこと

### web で `notify` を鳴っている一覧から外すと、ページがブラウザの通知を出す道が無くなる

- 根拠: 今のページは、境の `ringing` の一覧に新しく入った項目を見て通知を出す (`client-web/src/shell/use-ringing.ts:49-56`。`notify` もここを通る)。本体の Worker からページへ鳴らす土台が知らせるのは、この一覧だけ (`client-core/src/terminal-channel/serve.ts:281`・`:292-294` の `ringing`)。
  Decision 5 は「web: 帯は `alarm` だけを出し…`notify` はブラウザの通知だけ」、Decision 7 の決まりの答えは「溜めた出来事と、鳴っている一覧と、OS に入れる予約の一覧と、次に起きる時刻」で、`notify` を出したことは答えに無い (`ring` の外側が自分で知る形)。
  web で、出した `notify` を誰が (Worker か、どのページか、ページが複数あるときにどれか) ブラウザの通知にするか、境のメッセージをどう足すかが書かれていない。tasks 1.1 も「`notify` の扱いを web 版に入れる」だけ
- 確かさ: 確かめた (今の道)。Worker で直接 `new Notification` を出せるかは確かめていない
- 放置した場合: 実装の途中で境のメッセージの形が決まる (design に書いていない判断)。そのまま一覧から外すだけにすると、web の `notify` は何も出ないまま `fired` になる

### 決まりを 3 つの言語に書く判断を、実装を減らす案と比べずに出している

- 根拠: ユーザーが判断する点の 11 と Decision 7 は、TypeScript・Rust・Kotlin の 3 つに同じ決まりを書き、場合の表で縛る案だけを示す。`check` に入るのは TypeScript だけで、Rust (`cargo test -p nomie-firing`) と Kotlin (`gradlew test`) は手で回す (Decision 7、tasks 4.1)。
  ルートの CLAUDE.md の「1 つの判断は 1 箇所に閉じる」「同じ定義を 2 箇所に書くことを避ける」と「規模の違う案を 2 つ以上」に当たるのに、次のような案と得失を比べていない:
  - `:ring` の Kotlin が、Rust の決まりの crate を JNI で呼ぶ (Rust を PC と Android で共に使い、2 つにする)。`:ring` は同じアプリのプロセスなので、アプリのネイティブのライブラリか、決まりだけの小さなライブラリを読める (推測。読み込みの時間と、Tauri のライブラリを `:ring` で読んでよいかは確かめていない)
  - PC は、予約を持つ間は本体を閉じず、web と同じ TypeScript の時計の口を使う (Rust の決まりが要らなくなる。代わりに、窓を閉じてもデータのフォルダが開いたままになる)
- 確かさ: 確かめた (design に比べた案が無いこと)。代わりの案が成り立つかは推測
- 放置した場合: ユーザーは「3 つに書く」しか見ずに承認する。決まりを直すたびに 3 か所を直し、2 か所の食い違いは `check` で落ちない (表に無い場合は design 自身が「残りうる」と書く)

### PC で `ToHost::Firing` を足しても、本体のページの中継が黙って捨てる。Decision 8 の網羅の検査はこの道を見ない

- 根拠: PC の本体のページは、Rust の `ToHost` を `close` 以外すべて `{ kind: 'relay', ...message }` にして Worker に渡す (`client-web/src/tauri/host-runner.ts:98-104`)。
  `rust-host.ts` の `relay` の分岐は `t` が `open`・`msg`・`closed` 以外なら何もしない (`client-web/src/host-side/rust-host.ts:177-196`)。
  `host-runner.ts` の `ToHost` の型に `{ t: 'firing' }` を足しても、`deliver` の else の枝はそのまま型検査を通る。Rust の enum (`data_folder.rs:29`) と TypeScript の型は別々に書いてあり、照らす仕組みは無い。
  Decision 8 が足す「`kind` ごとの網羅を型で検査」は `rust-host.ts` の外側の分岐だけで、PC ではそこに `relay` として着く
- 確かさ: 確かめた (今のコード)
- 放置した場合: PC で鳴らす窓から止めても、開いている本体はすぐには `peek` せず、次の別のきっかけまで `settle` が遅れる (spec「PC の保存先の口」の「開いていればすぐ知らせ」が破れる)。`check` では落ちず、tasks 4.3 の手の確かめでしか気づけない

### 「終了」を選んだ時点で鳴らす thread を止めると、終了を取り消したときに鳴らなくなる

- 根拠: Decision 3 は「『終了』を選んだら、Rust は thread を止め、鳴らす窓を閉じる」。今の終了は、各ページに保存していない編集を確かめ、1 つでもやめたら終えずに戻る (`client-tauri/src-tauri/src/tray.rs:143-155` の `confirm_quit` と `cancel_quit`)
- 確かさ: 取り消しの道があることは確かめた。thread を止める時機は design の文からの推測
- 放置した場合: 終了を取り消した後、nomie は動き続けるのに、次に起動するまで何も鳴らない。止めるのは確かめが済んだ後 (`confirm_quit` が真の後) に、と書けば済む

### PC の予約の鍵をデータのフォルダのパスにすると、動かしたフォルダの古い予約が終了まで鳴り続ける

- 根拠: Decision 8 は Rust の中の鍵を正規化したパス (`canonical`) にする。データのフォルダは、場所に依らない `id` (UUID) を持つ (`client-tauri/src-tauri/store/src/folder.rs:305`)。
  nomie を動かしたまま、閉じたデータのフォルダを別の場所に移して開き直すと、新しい鍵に予約ができ、古い鍵の予約は `retain` の対象にならない (`retain` は呼んだ本体の鍵だけを見る)
- 確かさ: 鍵とフォルダの `id` は確かめた。重なって鳴ることは推測
- 放置した場合: 同じタイマーが 2 回鳴り、古い鍵で止めた出来事は本体に渡らない。複製したフォルダを同時に開く場合との得失 (`id` だと重なる) を書いて、どちらかに決める

### Android の表を版の違いで作り直すと、AlarmManager に残った予約を外せない

- 根拠: Decision 2 は、PendingIntent の request code を行ごとに SQLite で振り、版が違えば表を捨てて作り直す。捨てた表の request code は分からなくなるので、前に入れた `setAlarmClock` の予約は外せずに残る (推測)
- 確かさ: 推測
- 放置した場合: 古い予約が時刻に受け手を起こす。受け手が知らない予約を無視することを決めておかないと、作り直した後の別の行と取り違えるか、鳴らしてしまう。ステータスバーの目覚ましの印も、その時刻まで残る

### tasks に web の確かめ (`browser-check.ts`) が無い

- 根拠: この change は境の `stopFiring` (まとめて止める) と、web の本体の時計の口 (5 分・`notify`) を変える (tasks 1.1)。nomie の CLAUDE.md は「client-web の本体・保存先・境を変えたら」`browser-check.ts` を走らせると書くが、tasks 4.1 は `check`・`test:yield`・`mutate` だけ
- 確かさ: 確かめた
- 放置した場合: `check` に入らない web の本体の回帰に気づかない (`browser-check.ts` に鳴らす土台のシナリオは無いので、見つけられるのは回帰だけ)

## ユーザーが判断すべきなのに、design に載っていない点

- Android で通知の許可が無いときの鳴り方 (1 つ目の指摘)。nomie が許可を求めないなら、許可の無い端末でタイマーをどう鳴らすか
- Android の権限: 試作は `USE_EXACT_ALARM` (入れると自動で許可され、利用者は取り消せない) と、前面のサービスの種類 `mediaPlayback` を使っている (`claude-duet/native-firing-spike` の `plugins/media/android/src/main/AndroidManifest.xml`)。design は `plugins/ring` の権限を書いていない
- Android の `setAlarmClock` は、待っている `alarm` の時刻を、ステータスバーの目覚ましの印とロック画面などの「次のアラーム」に出す (推測)。タイマーの時刻が OS の「次のアラーム」として見える
- PC で、閉じた (パスフレーズのある) データのフォルダのタイマーの題名が、そのフォルダを開かないまま鳴らす窓に出る。ユーザーが判断する点の 1 は「鳴る」とだけ書く

## 確かめられなかったこと

- Android の許可の振る舞い (通知の許可が無いときの全画面の通知と前面のサービスの通知)。実機では試していない
- WebView2 と WebKitGTK の、開いたばかりの窓の自動再生とフォーカス (tasks 0.4 で確かめる予定のもの)
- 「apiVersion 2 はまだ出していない」(ユーザーが判断する点の 5) の前提: ユーザーのメモリには、apiVersion 2 の Windows のインストーラーを本番として渡したとある (12-28)。鳴らす土台を使うユーザーのプラグインはまだ無いと読めるので影響は小さいが、出したかどうかは確かめていない
- Rust と Kotlin のビルドとテスト (この環境で走らせていない)
- 試作の実機の結果 (design の「前提を確かめたこと」) は、枝のコード (`firing_android.rs` の JNI の `call` と class loader、`engine-host.ts` から `exec` を通る呼び出し) が書かれたとおりの形であることだけを確かめた
