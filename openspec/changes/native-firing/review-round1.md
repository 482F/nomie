# Review

## 結論

直してから進める。PC の前提「本体のウィンドウはトレイがある間ずっと残る」がコードと合わず、spec の「画面の窓を閉じていても鳴る」が複数の場面で破れる。鳴っている窓を普通の画面の窓 (`ui-N`) にする案も、トレイ・タブ・タブの保存の仕組みと噛み合っていない。
加えて、「裏の再生は `plugins/media` に残す」は、本線に無い試作 (新しい Gradle の依存と外に出したサービスを持つ) を持ち込むことになるのに、そう書かれていない。ユーザーがこの点を知らずに承認しうる。

## 指摘

### PC: 本体のウィンドウはトレイがある間ずっと残るわけではない (Decision 3 と spec「PC の保存先の口」の前提が崩れている)

- 根拠: `client-tauri/src-tauri/src/tray.rs:72-92` の `hide_instead_of_close` は、**ほかに見えている画面のウィンドウが 1 つも無いとき**だけ閉じずに隠す (データのフォルダを問わず全ウィンドウで数える)。それ以外は普通に閉じる。
  `src/data_folder.rs:446-466` の `on_window_destroyed` は、データのフォルダの `slot.ui` が空になると本体に `Close` を送る (本体のウィンドウが閉じる)。トレイが作れなければ (`tray.rs:33-39`。Linux で appindicator が無いとき) 隠さない
- 確かさ: 確かめた (コードを読んだ)
- 放置した場合: 次のどれでも、そのデータのフォルダの本体が閉じ、予約 (メモリだけ) が消えて鳴らない。
  (a) 2 つのデータのフォルダを開いていて、片方の窓を閉じる (もう片方が見えているので閉じられる)。
  (b) 鳴っている窓 (下の指摘。これも `ui-N`) が見えている間に元の窓を閉じると、元の窓は隠されずに閉じ、鳴っている窓を閉じた時点でそのデータのフォルダの `slot.ui` が空になって本体も閉じる。
  (c) Linux でトレイが作れない環境。
  spec のシナリオ「画面の窓を閉じて鳴る」は、窓が 1 つ・データのフォルダが 1 つのときしか通らない。tasks の 0.4 は timer の遅れと音だけを見ており、この前提を確かめるタスクが無い

### PC: 鳴っている窓を普通の画面の窓 (`ui-N`) で開くと、トレイ・タブ・タブの保存の仕組みに巻き込まれる (Decision 4)

- 根拠:
  - Tauri の画面の窓は必ず `DataFolderRoot.vue:553` → `ShellRoot` の `tabbed` で、`TabbedShell.vue` がタブの一覧を Rust に預けた保存 (`tabSessionStoreKey`) から読む。`router.ts` に `#/ringing` の route は無く、タブの中で route を描くので、窓の URL を `#/ringing` にしても「鳴っている帯だけの小さな窓」にはならない
  - `create_ui_window_with_state` (`data_folder.rs:292-317`) は、どの `ui-N` も `ui_session::bind_with_state` でタブの保存に結び付け、大きさ 1000x750 で作る。鳴っている窓のタブが次の起動に残りうる (推測: 保存の中身までは追っていない)
  - `tray.rs` の `ui_windows`・`hidden_ui_windows`・`hide_instead_of_close` は `ui-` で始まるラベルをすべて画面の窓として扱う。止めて窓を `close` すると、ほかに見えている窓が無ければ (元の窓をトレイに隠している、まさに想定の場面) 閉じずに**隠される**。隠れた鳴っている窓は、トレイの「nomie を表示」や 2 回目の起動で、ほかの窓と一緒に出てくる
  - 「終了」の確かめ (`ui_session::confirm_quit`) も鳴っている窓を 1 つのページとして待つ
- 確かさ: 確かめた (タブの保存に残るかだけは推測)
- 放置した場合: 実装の途中で、ラベルの種類 (`is_ui_label`)・トレイ・タブの保存・capabilities・`DataFolderRoot` の分岐を足すことになり、design に書いていない判断が複数の箇所に広がる (`../CLAUDE.md` の「実装の途中で止める」に当たる)。直すなら、鳴っている窓を別のラベルの種類として先に design に書く

### PC: 今の鳴っている帯は、つながっている画面の窓のすべて (隠した窓を含む) で音と OS の通知を出す

- 根拠: `client-web/src/shell/ConnectedShell.vue:22` がどの窓にも `RingingBanner` を置き、`use-ringing.ts` の `update` が窓ごとに `startSound` (Web Audio の繰り返し) と `new Notification(...)` (許可があれば) を呼ぶ。`RingingBanner.vue` は `Notification.permission === 'default'` なら「通知を許可する」を出して `Notification.requestPermission()` を呼ぶ。
  `run-host.ts` の `serveTerminal(setup, { ringer })` は、ringer をつながっている通り道すべてに渡す
- 確かさ: 確かめた (コード。WebView2・WebKitGTK で `Notification` が実際に OS の通知になるかは確かめていない)
- 放置した場合: PC で窓が 3 つあれば、鳴っている窓と合わせて 4 か所で音が鳴り、止めるまで重なる。design の「OS の通知は出さない」「PC は許可を求めない (`'unneeded'`)」と、既存の帯の振る舞いが食い違ったまま実装に入る

### 「裏の再生は `plugins/media` に残す」は、本線に無い試作を持ち込むことになる (ユーザーが判断する点の 3、proposal の「依存を足さない」)

- 根拠: 本線 (`claude-duet/native-firing` の HEAD) に `client-tauri/plugins/media` は無い (`ls client-tauri/plugins` は `background-sync` だけ、`Cargo.toml` にも無い)。試作は枝 `b-media-alarm-proto/claude-duet/media-alarm-proto` にだけある。
  試作の `plugins/media/android/build.gradle.kts` は `androidx.media3:media3-exoplayer:1.11.1`・`media3-session:1.11.1` に依存し、`AndroidManifest.xml` は `PlaybackService` を `android:exported="true"` で置き、`FOREGROUND_SERVICE_MEDIA_PLAYBACK` などの権限を足す
- 確かさ: 確かめた
- 放置した場合: tasks 1.1「`plugins/media` からアラームの口を外す」を行うには、まず試作の枝を合わせる必要があり、change も spec も無い裏の再生と、lockfile が無く `scan:deps` で調べられない Gradle の依存 (CLAUDE.md の「Gradle の依存は lockfile が無いので調べられない」) が、この change に紛れて本線に入る。
  proposal の「依存を足さない」とも食い違う。また Risks の「セキュリティのアプリが試作をマルウェアと出した」の推定理由に、外に出した `PlaybackService` が入っておらず、「本番は何も外に出さない」は `plugins/media` を残すなら成り立たない。
  ユーザーに見せる判断は「試作から移す」ではなく「裏の再生 (と media3) をこの change で本線に入れるか、入れずに `plugins/ring` だけ作るか」であるべき

### 鳴らす決まりと口の形が TypeScript と Kotlin の 2 か所に書かれ、Kotlin の側を守る仕組みが `check` に無い

- 根拠: 二度鳴らさない・60 秒の `missed`・1 日覚える・`replace` で鳴っているものを残す、の決まりは `client-core/src/firing/firing-book.ts` にあり、design の Decision 2 は同じ決まりを `:ring` の Kotlin に書き直す。tasks 1.2 の守りは「Kotlin の単体テスト。決まりは firing-book のテストと同じ場合を通す」で、同じ場合を通すことを機械が確かめる仕組みが無い。
  `replace`・`peek`・`ack` の JSON の形も、`rust-firing-port.ts` (TypeScript) と `RingProvider` (Kotlin) の 2 か所に書かれ、tasks 2.1 の確かめは「メモリの `call`」(3 つ目の実装) を相手にする。
  Kotlin のテストは `pnpm run check` に入らない (`package.json:12`)。既存の Kotlin のテスト (`plugins/background-sync/android/src/test`) は素の JUnit (`testImplementation("junit:junit:4.13.2")`) で、素の JUnit では `android.database.sqlite` は動かない (android.jar の stub が例外を投げる) ので、SQLite を通すテストには Robolectric (依存の追加) か実機の計装テストが要る
- 確かさ: 2 か所に書かれること・check に入らないこと・素の JUnit であることは確かめた。素の JUnit で `android.database.sqlite` が動かないことは Android の一般の振る舞いで、このリポジトリでは試していない
- 放置した場合: 片方だけ直した食い違い (例: 60 秒の境の `<` と `<=`、`ack` の照らし方) に気づけない。CLAUDE.md の「同じ定義を 2 箇所に書くことを避ける」「規約は型・lint・実行時の検査・テストで守る」に当たる。
  場合と期待 (入力の列と出来事) を JSON の固定ファイルにして、vitest と Kotlin のテストの両方が読む形なら、2 つの実装を同じ表で縛れる。Robolectric を足すか、決まりを SQLite から切り離した純粋な Kotlin にするかは、design に書く

### 予約し直しの受け手を「予約がある間だけ有効にする (試作と同じ)」は、試作では働いていない

- 根拠: 試作の `AndroidManifest.xml` の `RescheduleReceiver` に `android:enabled` が無く (既定で有効)、`AlarmScheduler.setRescheduleEnabled(false)` は `COMPONENT_ENABLED_STATE_DEFAULT` を書く。DEFAULT は manifest の値 (有効) に戻すことなので、試作では受け手が常に有効
- 確かさ: 確かめた (manifest と Kotlin を読んだ。DEFAULT の意味は Android の API の決まり)
- 放置した場合: 「試作と同じ」に作ると、予約が無くても起動・更新・時計の変更のたびに `:ring` のプロセスを起こす。直すなら manifest に `android:enabled="false"` を置く

### 「5 分で自然に止めて `fired`」は Android だけで、PC と web は止めるまで鳴り続ける (ユーザーが判断する点の 4)

- 根拠: ユーザーが判断する点の 4 は版を限らずに書かれているが、Decision 5 と spec は Android だけ。PC が使う `createTimerFiringPort` (`timer-firing-port.ts`)・`firing-book.ts` に鳴っている時間の上限は無く、`use-ringing.ts` の音は `stopSound` まで 1 秒ごとに鳴る
- 確かさ: 確かめた
- 放置した場合: PC で席を外していると、止めるまで電子音が鳴り続ける (ユーザーは「5 分で止まる」と読んで承認しうる)。版ごとに違えてよいなら、そう書く

### Android の `replace` の振る舞いが、強制停止・鳴っている最中・並行の呼び出しについて書かれていない

- 根拠: Decision 2 は「外れた予約の PendingIntent を外し、新しい予約を入れる」とだけ書く。
  (a) 設定の「強制停止」では AlarmManager の予約が消え、試作でも「force-stop の後は broadcast が届かない」と記録している。`replace` が変わらない行を入れ直さないなら、強制停止の後は、本体が新しい一覧を渡すまで鳴らない (本体の写しは起動直後に必ず 1 回 `replace` するので、`replace` が全行を入れ直すなら直る)。Risks に強制停止が無い。
  (b) 鳴っている最中の予約が一覧から外れたとき (定義を消した、別の端末で同期した結果) に音を止めるか。TypeScript の帳面 (`firing-book.ts` の `replace`) は止める。
  (c) `ContentProvider.call` は binder の複数の thread で呼ばれ、`AlarmReceiver` は main thread で動く。「書く場所が 1 つ」はプロセスが 1 つという意味で、thread の間の直列化は書かれていない (試作の `RingSchedule` も同期していない)
- 確かさ: (a) の強制停止で予約が消えることは Android の一般の振る舞い (試作の記録とも合う)。(b)(c) は design に書かれていないことを確かめた
- 放置した場合: 実装の途中で判断することになり、TypeScript の帳面と食い違いうる (上の「2 か所」の指摘と同じ種類)

### `{ kind: 'firing' }` に scope が無いが、`FiringPort.subscribe` のリスナは scope を要る

- 根拠: `firing/type.ts` の `subscribe(listener: (scope: FiringScope) => void)`、`firing-mirror.ts:109-116` は知らせの `dataFolder`・`workspace`・`plugin` で写しの対象を決める。Decision 2 の URI は `<data_folder の符号>` まで、本体へのメッセージは `{ kind: 'firing' }` だけ
- 確かさ: 確かめた
- 放置した場合: `rust-firing-port.ts` が、どの scope に知らせるかを決められない (全部に知らせるなら、それを design に書く)。また `rust-host.ts` の `receive` は知らない `kind` を起動の引数として `receiveStart` に流す (`rust-host.ts:191-194`) ので、新しい `kind` の分岐を足し忘れても型も lint も落とさず、知らせが黙って捨てられる

### 残り時間の通知は Android 14 では「消えない」にできない (推測)

- 根拠: Android 14 から、`FLAG_ONGOING_EVENT` の通知も (ロック中などを除き) 利用者がスワイプで消せる (前面のサービスの通知も 13 から消せる)。moto g24 は Android 14。tasks 0.3 は Chronometer の逆算だけを確かめる
- 確かさ: 推測 (Android の振る舞いの変更として知っているが、この端末で試していない)
- 放置した場合: 消された後は、アプリを開かずにタイマーを止める手段が無くなる。spec の「消えない通知」は満たせない。0.3 で併せて確かめる

### WebView2 の自動再生の設定を「その窓だけ」にできるか (推測)

- 根拠: Decision 4 は、断られたら「その窓だけ自動再生を許す設定にする (WebView2 の `--autoplay-policy=no-user-gesture-required` など)」とする。WebView2 のブラウザの引数は環境 (同じユーザーデータのフォルダを使うウィンドウの全体) に効き、同じ保存場所で違う引数の環境を作ると作成に失敗する
- 確かさ: 推測 (WebView2 の決まりとして知っているが、このアプリで試していない。incognito の窓でどうなるかも未確認)
- 放置した場合: 0.4 で断られたとき、窓ごとの設定ができず、全ウィンドウの自動再生を許すか、別の鳴らし方に変えることになる。0.4 の結果次第の分岐を design に書いておく

### `notify` を `setExactAndAllowWhileIdle` で予約すると、Doze で 60 秒より遅れて `missed` になりうる (推測)

- 根拠: `setExactAndAllowWhileIdle` は Doze の間、アプリごとに回数が制限される (数分に 1 回)。spec は「どの版も、時刻を 60 秒より過ぎてから気づいた予約は鳴らさずに `missed`」。受け手がこの決まりを当てるかは Decision 5 に書かれていない
- 確かさ: 推測 (制限の正確な間隔と、`USE_EXACT_ALARM` を持つアプリでの緩み方は確かめていない)
- 放置した場合: 同じ時刻の近くに `notify` が複数あると、後のものが黙って `missed` になりうる (将来のリマインダーで効く)。受け手で 60 秒の決まりを当てるかを書く

### `:ring` の SQLite の形式の版と、更新の後の読み方が書かれていない

- 根拠: Decision 2 は表の列を挙げるが、形式の版 (`SQLiteOpenHelper` の version と `onUpgrade`) に触れない。予約し直しの受け手は `MY_PACKAGE_REPLACED` で、新しい版のコードが古い形式の表を読む
- 確かさ: 確かめた (design に無いこと)
- 放置した場合: 後で列を変えると、更新の後の予約し直しが `:ring` で例外になり、予約が鳴らなくなる。端末の中だけのデータなので「形式が違えば捨てて、本体の次の写しで作り直す」で足りるが、それを決めて書く

### Linux の確かめの口 (`NOMIE_ENGINE_HOST=1`) で `engine-host.ts` が Android の口を使うと、写しのたびに失敗する

- 根拠: Decision 8 は Linux の確かめの口では `firing_*` が `unsupported` を返すとし、同じ Decision で `engine-host.ts` (Android と Linux の確かめの両方の入口。`__nomie.platform` が `android` か `desktop`) は `rust-firing-port.ts` を渡すとする
- 確かさ: 確かめた (design の記述どうしの食い違い)
- 放置した場合: Linux の確かめで、写しのたびに例外がコンソールに出る。`desktop` のときは鳴らす土台を渡さない (`firing: null`) と書けば済む

### 土台の change (`device-local-timer`) がまだ閉じておらず、spec の差分の行き先が無い

- 根拠: `openspec/specs/` に `firing` は無く、`openspec/changes/device-local-timer/tasks.md` の 4.3 (`check`・`test:yield`・`mutate`) が未完了。この change の `specs/firing/spec.md` は、その change の `firing` に ADDED する。tasks に archive の順の記載が無い
- 確かさ: 確かめた
- 放置した場合: 土台の `check`・変異テストが通っていないまま上に積む。archive の順を誤ると spec の差分を当てる先が無い

## ユーザーが判断すべきなのに、design に載っていない点

- PC で「画面の窓を閉じていても鳴る」を、データのフォルダが複数のとき・窓が複数のとき・トレイが作れないときにも求めるか。求めるなら、窓を閉じても本体を残す (トレイの決まりを変える) ことになり、change `tauri-tray` の振る舞いが変わる
- 裏の再生 (`plugins/media`、media3 の依存、外に出したサービス) を、この change で本線に入れるか
- PC で、今ある画面の窓の鳴っている帯も音を鳴らし続けるか (鳴っている窓だけにするか)
- PC と web でも 5 分で自然に止めるか
- Kotlin の決まりのテストのために Robolectric を足すか (依存の追加)、決まりを SQLite から切り離すか、実機だけで確かめるか
- 残り時間の通知を利用者が消せること (Android 14) を受け入れるか

## 確かめられなかったこと

- design の「前提を確かめたこと」(moto g24 での JNI の呼び出し・時間・ロック中に鳴ること・`notifyChange` が 2 ms で届くこと)。枝 `claude-duet/native-firing-spike` のコード (`firing_android.rs`・`RingProvider.kt`・`background.rs` から `spike` を呼ぶこと) が記述と合うことは確かめたが、実機の結果は確かめていない。
  なお試作は予約を SharedPreferences に持ち、知らせは Rust のログに書くだけで、QuickJS の本体へのメッセージ (`{ kind: 'firing' }`) までは通していない
- 見えない本体のウィンドウの Worker の timer の遅れ (WebView2・WebKitGTK)、開いたばかりの窓の Web Audio (tasks 0.4 のまま)
- WebView2・WebKitGTK で `Notification` が OS の通知を出すか
- 鳴っている窓のタブが次の起動に残るか (タブの保存の中身までは追っていない)
