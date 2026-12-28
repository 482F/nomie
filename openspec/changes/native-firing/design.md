## ユーザーが判断する点

1. **PC は Rust の予約を作らず、本体の Worker の時計 (web 版と同じ口) で鳴らす** (Decision 3)。change `device-local-timer` の Decision 6 は「Rust の予約 (トレイのプロセスの 1 本の thread)」としていたが、
   予約を持つのはどちらもメモリだけで、本体のウィンドウはトレイがある間ずっと残るので、同じ TypeScript の口 (`createTimerFiringPort`。二度鳴らさない・`missed` の扱いを含む) を使う方が、3 つの言語で同じ決まりを書かずに済む
2. **PC の鳴り方は、小さな常に前面の窓と音だけにし、OS の通知は出さない** (Decision 4)。OS の通知には依存 (`tauri-plugin-notification`) が要る。窓だけで足りなければ後で足す
3. **Android のアラームは、試作 `plugins/media` から新しいプラグイン `plugins/ring` (プロセス `:ring`) に移し、試作のアラームの口 (予約 1 つ・画面の invoke) は外す** (Decision 1)。裏の再生 (音楽) は `plugins/media` に残す
4. **鳴っているものは、止めるボタン 1 つでまとめて止め、5 分鳴ったら自然に止めて `fired` にする** (Decision 5)。止めずに離れていても、タイマーは「鳴った」扱いで消える
5. **再起動の後、最初にロックを解くまでは鳴らない** (Decision 6)。予約はロックを解くまで読めない場所に置く。ロック前にも鳴らす (direct boot) のは backlog に残す
6. **音は端末の既定のアラーム音 (Android) と、短い電子音 (PC。Web Audio)** (Decision 4・5)。好きな mp3 にするのは backlog に残す

## 前提を確かめたこと (2026-12-28、moto g24、Android 14、枝 `claude-duet/native-firing-spike`)

- 画面を作らないプロセス (adb の broadcast で起こし、`SyncWorker` を動かした。Activity は無い) の Rust (`nativeRunOnce`) から JNI で `ContentResolver.call` を呼び、別のプロセス (`:media`) の ContentProvider で予約を 10 分後 → 2 分半後に書き換えられた。前の予約は外れた (`dumpsys alarm`)
- 呼び出しの時間: 相手のプロセスが冷えているときは 0.9〜1.7 秒、温まっていれば 5〜80 ms
- アプリの両方のプロセスを落とし、画面を消してロックした状態で、予約の時刻 (18:27:37.477) の 0.03 秒後に `:media` が冷えた起動で `AlarmReceiver` を受け、ロック画面の上に止める画面を出して既定のアラーム音を鳴らした
- 止めると、`:media` が出来事を書いて `notifyChange` を出し、生きている本体のプロセスの `ContentObserver` (アプリの class loader で引いた Kotlin の class を JNI で登録) が 2 ms 後に受け、JNI のネイティブ関数から `peek` できた
- 気づいたこと: 実機では WorkManager の定期の処理を時計を進めずに早められない (`cmd jobscheduler run` は定期の待ちで弾かれる)。force-stop の後は adb の broadcast が届かない。
  鍵のかかった画面の後ろで前面のまま残った Activity は、プロセスを裏で起こすと作り直される (Tauri の setup が走る。試し方の問題だが、使う人が nomie を前面のまま画面を消したときも起こりうる)
- 確かめていない: 再起動の後・アプリの更新の後・残り時間の通知の Chronometer の逆算・本物の定期の時機・PC (tasks の 0)

## Context

- 鳴らす土台の口 (`FiringPort`: `replace`・`peek`・`ack`・`retain`・`retainPlugins`・`clearWorkspace`・`subscribe`) と、本体の写し (scope ごとの列、`peek` → `settle` → `ack` → `firings` → `replace`)、
  web 版の時計の口 (`createTimerFiringPort`) と、二度鳴らさない・`missed` の決まり (`firing-book.ts`) は、change `device-local-timer` で作った
- Android の本体は Rust の中の QuickJS (change `android-sync-engine`)。画面のある起動も裏の同期も、同じアプリのプロセスの中で本体を動かす。Rust のコマンドは `data_folder.rs` の `exec` が受ける
- PC の本体は、データのフォルダごとの見えない本体のウィンドウ (`host-N`) の Worker (`tauri-host.ts`)。トレイに常駐し、画面のウィンドウを閉じても残る (change `tauri-tray`)
- PC の Worker と Android の QuickJS の本体は、`rust-host.ts` を共に使う
- 試作 `plugins/media` (change は無い。枝 `claude-duet/media-alarm-proto`) は、アラーム 1 つを画面の invoke で予約し、`:media` のプロセスで鳴らす。`:media` に移したのは、戻るボタンで画面のプロセスが落ちても裏の再生を続けるため

## Goals / Non-Goals

**Goals**

- Android: アプリを閉じていても、ロック中でも、時刻に鳴る。止めたことは、次に本体が動いたとき (動いていればすぐ) に端末の部分の `settle` に渡る
- Android: 再起動 (ロックを解いた後)・アプリの更新・時計やタイムゾーンの変更・正確なアラームの許可の変化の後も鳴る
- PC: nomie がトレイに常駐している間は、画面の窓を閉じていても鳴る
- どの版でも、二度鳴らさない・60 秒より遅れて気づいたら鳴らさずに `missed`、の決まりが同じ

**Non-Goals**

- PC で nomie が動いていない間に鳴らすこと (自動起動は backlog)
- Android の direct boot (再起動の後、ロックを解く前に鳴らすこと)
- 好きな音 (mp3)、スヌーズ
- iOS

## Decisions

### 1. Android の口は `plugins/ring` の ContentProvider (`:ring` のプロセス) に 1 つ (戻せる。ユーザーが判断する点の 3)

- 新しい Tauri プラグイン `client-tauri/plugins/ring` (Kotlin)。`RingProvider` (`exported=false`、authority `${applicationId}.ring`)・受け手・鳴っている間のサービス・止める画面・予約し直しの受け手を、すべて `:ring` のプロセスに置く
- 予約・出来事・覚えた `(id, at)` は、`:ring` のプロセスだけが読み書きする (書く場所が 1 つなので、プロセスをまたぐ SharedPreferences の古い読みが起きない)
- 本体 (アプリのプロセス) は `ContentResolver.call(uri, method, arg, null)` だけを使う。`method` は `replace`・`peek`・`ack`・`retain`・`retainPlugins`・`clearWorkspace`。引数と答えは JSON のテキスト (`Bundle` の `result`)
- 試作 `plugins/media` のアラームの部分 (`AlarmScheduler`・`AlarmStore`・`AlarmReceiver`・`AlarmService`・`AlarmActivity`・`alarm_set`・`alarm_cancel`) は `plugins/ring` に移して書き直し、試作の口は外す。裏の再生 (`PlaybackService`) は `plugins/media` と `:media` に残す
- 考え直す条件: 音楽プレイヤーと鳴らす部分で同じプロセスを使いたくなったとき (アラームで曲を止める調整など)

### 2. Android の予約は `:ring` の SQLite に持ち、本体からは Rust の JNI で呼ぶ (戻せる。置き場所は 2026-12-28 に承認済みの「暗号化しない小さな DB」)

- `noBackupFilesDir` の SQLite (`android.database.sqlite`)。表は 3 つ: 予約 (`data_folder`, `workspace`, `plugin`, `id`, `at`, `title`, `body`, `ring`, `countdown`, `request_code`)・
  出来事 (`data_folder`, `workspace`, `plugin`, `kind`, `id`, `at`, `seq`)・覚えた `(id, at)` (`data_folder`, `workspace`, `plugin`, `id`, `at`)。覚えたものは `at` から 1 日で消す
- `replace(scope, firings)` は 1 つのトランザクションで scope の予約を置き換え、外れた予約の PendingIntent を外し、新しい予約を入れる。覚えた `(id, at)` と同じものは入れない。`at` が 60 秒より前のものは入れずに `missed` を溜める
- PendingIntent の request code は、予約の行ごとに SQLite で振る (scope と id の組から作るハッシュはぶつかりうるため)
- 本体の側: Rust の `firing_android.rs` が `firing_replace` などのコマンドを受け、JNI で `call` する (試作で確かめた形。最初の呼び出しはプロセスの起動で 1 秒ほどかかる)。JSON は TypeScript の `rust-firing-port.ts` が作る
- 出来事の知らせ: `:ring` が出来事を書いたら `notifyChange(content://<package>.ring/<data_folder の符号>)` を出す。本体の側は、Rust が JNI で `RingWatcher.start(context)` を呼んで `ContentObserver` を登録し、
  `onChange` で Rust の関数を呼ぶ。Rust は、動いている本体 (QuickJS) に `{ kind: 'firing' }` のメッセージを渡し、`rust-firing-port.ts` の `subscribe` のリスナに伝わる
- 本体が動いていない間の出来事は SQLite に残り、次に本体が動いたとき (画面か裏の同期) の写しで `peek` される

### 3. PC は本体の Worker の時計の口で鳴らす (戻せる。ユーザーが判断する点の 1)

- `tauri-host.ts` (本体のウィンドウの Worker) は、web 版と同じ `createTimerFiringPort` を作り、データのフォルダのパスを `dataFolder` にする。予約はメモリだけ (本体のウィンドウが閉じたら消える)
- 本体のウィンドウはトレイがある間残る (change `tauri-tray`)。見えないウィンドウの Worker の timer が遅れないことを Windows と Linux で確かめる (tasks の 0.4)。遅れるなら Tauri の `background_throttling` を切る
- 考え直す条件: nomie を閉じている間も鳴らしたくなったとき (Rust の予約と自動起動、か OS の予約に写す)

### 4. PC の鳴り方は、データのフォルダの画面の小さな窓 (戻せる。ユーザーが判断する点の 2・6)

- 時計の口の `ringer` (鳴っている一覧の変化) を本体の Worker が受け、鳴っているものが 1 つ以上になったら Rust のコマンド `ring_window_open` を呼ぶ
- Rust は、そのデータのフォルダの画面の窓 (`ui-N`) を、ルート `#/ringing` で、小さく常に前面・フォーカスありで開く (開いていれば前に出す)。窓は通り道で本体につながる普通の画面の窓なので、
  change `device-local-timer` の鳴っている帯 (`RingingBanner`・`useRinging`) をそのまま使う。音は Web Audio の短い電子音を繰り返す
- 止めると `terminal.firing.stop()` で本体に伝わり、窓は閉じる (ルート `#/ringing` の窓だけ)
- 開いたばかりの窓は、利用者の操作が無いので音を断られうる (自動再生の決まり)。WebView2 と WebKitGTK で確かめ (tasks の 0.4)、断られるなら、その窓だけ自動再生を許す設定にする (WebView2 の `--autoplay-policy=no-user-gesture-required` など)
- OS の通知は出さない (依存を足さない)。考え直す条件: 窓だけでは気づかないとき

### 5. Android の鳴り方 (戻せる。ユーザーが判断する点の 4・6)

- `alarm`: `setAlarmClock`。時刻に `:ring` のサービスが前面のサービスとして、端末の既定のアラーム音 (`USAGE_ALARM`) を繰り返し鳴らし、全画面の通知でロック画面の上に止める画面を出す
- 鳴っているものが複数あれば、止める画面にそれぞれの `title` を並べ、止めるボタン 1 つでまとめて止め、それぞれに `fired` を溜める
- 5 分鳴っても止められなければ自然に止め、`fired` を溜める (`missed` にしない。鳴らしたので)
- `notify`: `setExactAndAllowWhileIdle`。時刻に通知だけを出し、`fired` を溜める
- `countdown`: 予約したときに消えない通知を出す (`setUsesChronometer`・`setChronometerCountDown`・`setWhen(at)`。アプリが動いていなくても残り時間が進む)。
  通知の「止める」は予約を外し、`cancelled` を溜める (本体がいなくても止まる)。鳴ったら、残り時間の通知を消して鳴っている通知に替える
- 通知の許可 (Android 13 以降) は、画面の側の口 (Decision 7) で求める。許されなくても `alarm` は鳴る (通知の欄と残り時間が出ないだけ)

### 6. Android の予約し直し (戻せる。ユーザーが判断する点の 5)

- `BOOT_COMPLETED`・`MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED`・`SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED` で、SQLite から予約をすべて入れ直し、残り時間の通知を出し直す。
  そのとき、`at` を 60 秒より過ぎたものは外して `missed`、60 秒以内のものはすぐ鳴らす
- 受け手は、予約が 1 つ以上ある間だけ有効にする (試作と同じ。予約が無いのに起動のたびにプロセスを起こさない)
- SQLite は資格情報で守られる場所 (通常の `noBackupFilesDir`) に置くので、再起動の後、最初にロックを解くまでは読めず、鳴らない。`BOOT_COMPLETED` はロックを解いた後に届く
- 考え直す条件: 朝のアラームなど、再起動の後のロック前にも鳴らしたい用途が出たとき (`LOCKED_BOOT_COMPLETED` と device protected storage)

### 7. 画面の側の、鳴らす許可を求める口 (戻せる)

- UI プラグインの口に `requestRingPermission()` を足す (Promise で `'granted' | 'denied' | 'unneeded'`)。web は `Notification.requestPermission()`、Android は `plugins/ring` の invoke `request_notification_permission`、PC は `'unneeded'`
- タイマーを初めて始めるときなど、使うプラグインが呼ぶ。nomie から勝手には求めない

### 8. Rust のコマンドと TypeScript の口 (戻せる)

- コマンド: `firing_replace` (`{ scope, firings }`)・`firing_peek` (`{ scope }`)・`firing_ack` (`{ scope, events }`)・`firing_retain` (`{ dataFolder, workspaces }`)・`firing_retain_plugins`・`firing_clear_workspace`。
  Android は JNI で `:ring` に渡し、PC は使わない (PC は Worker の時計の口)。Linux の確かめの口 (`NOMIE_ENGINE_HOST=1`) では、メモリの口を Rust に置かずに `unsupported` を返す
- `client-core/firing/rust-firing-port.ts` は、呼ぶ関数 (`call`) と、知らせを受ける関数を受け取って `FiringPort` を作る。答えの JSON は境の検査と同じく形を確かめ、合わなければ例外にする (`peek` の出来事は `kind`・`id`・`at` を検査)
- `engine-host.ts` (Android) は `rust-firing-port.ts` を、`tauri-host.ts` (PC) は `createTimerFiringPort` を、`startHostSide` に渡す

### 9. 片付け (戻せる)

- 端末の層の用意のとき `retain(dataFolder, folders)`、登録を外すとき `clearWorkspace`、ワークスペースを開いたとき `retainPlugins` (change `device-local-timer` の決まりのまま)
- Android の `dataFolder` は、アプリの中の既定のフォルダのパス。データのフォルダを外したら、その `dataFolder` の予約は、次の用意で `retain` されずに残る。
  データのフォルダを外す操作のときに、Rust が `firing_retain(dataFolder, [])` を呼んで消す

## Risks / Trade-offs

- **PC は nomie を閉じると鳴らない**: トレイから終了したら、その間のタイマーは鳴らず、次に開いたときに `missed` になる (Non-Goals)
- **Android は再起動の後、ロックを解くまで鳴らない** (ユーザーが判断する点の 5)
- **Android の止める画面は WebView でない**: nomie の見た目 (vueutil) と揃わない。全画面の通知から出す画面は、アプリの WebView を起こさずに速く出すため Kotlin で書く
- **鳴っていたことに気づかなかった場合**: 5 分で止まり、タイマーは鳴った扱いで消える (ユーザーが判断する点の 4)
- **セキュリティのアプリが試作を「マルウェア」と出した** (moto g24 の Avast/Norton。2026-12-28)。外に出した受け手 (試作だけの `SpikeRunReceiver`) か、端末の外から入れた debug 版のためと思われる。本番の `plugins/ring` は何も外に出さない (`exported=false`)。同じ画面が出るかを tasks の 0 で見る
- **JNI の呼び出しは同期で、最初の 1 回は 1 秒ほど止まる**: 本体の QuickJS の thread を止めないよう、Rust のコマンドは別の thread で呼ぶ (`exec` の作り方に合わせる)

## Migration Plan

- 試作 `plugins/media` のアラームで予約していた時刻は移さない (試作の予約は moto g24 の debug 版に 1 つも残っていない前提。tasks で確かめる)
- `apiVersion` は変えない (プラグインの口は change `device-local-timer` のまま。`requestRingPermission` は足すだけ)

## Open Questions

- (なし。ユーザーが判断する点に挙げた)
