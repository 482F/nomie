## ユーザーが判断する点

1. **PC の予約は Rust (アプリのプロセス) に持つ** (Decision 3)。本体のウィンドウは、そのデータのフォルダの画面の窓がすべて閉じると閉じる (トレイに隠すのは、ほかに見えている窓が無いときだけ) ので、
   本体の Worker に予約を持つと、窓を閉じたら鳴らない。Rust に持てば、nomie が動いている間 (トレイか、ほかの窓がある間) は、そのデータのフォルダの窓を閉じていても鳴る。
   トレイが作れない Linux で窓をすべて閉じると、nomie が終わるので鳴らない (Non-Goals)。予約はメモリだけで、nomie を終えたら消える
2. **PC の鳴り方は、鳴らす専用の小さな常に前面の窓と、短い電子音。OS の通知は出さない** (Decision 4)。今の画面の窓の鳴っている帯は、Tauri 版では出さない (web 版だけ)。OS の通知には依存が要るので、窓だけで足りなければ後で足す
3. **Android の鳴らす部分は新しいプラグイン `plugins/ring` (プロセス `:ring`) に作り、試作 `plugins/media` は本線に入れない** (Decision 1)。
   試作のアラームの部分だけを写して書き直す。裏の再生 (media3 の依存、外に出したサービス) は、音楽プレイヤーの change で別に決める
4. **鳴っているものは、止めるボタン 1 つでまとめて止め、5 分鳴ったら自然に止めて `fired` にする。web・PC・Android のすべてで同じ** (Decision 5)。
   web 版は今は止めるまで鳴り続けるので、この change で 5 分の上限を足す。止めずに離れていても、タイマーは「鳴った」扱いで消える
5. **Android は再起動の後、最初にロックを解くまで鳴らない** (Decision 6)。ロック前にも鳴らす (direct boot) のは backlog に残す
6. **音は端末の既定のアラーム音 (Android) と、短い電子音 (PC・web)**。好きな mp3 にするのは backlog に残す
7. **Android の残り時間の通知は、Android 14 以降では利用者がスワイプで消せる** (Decision 5)。消しても鳴るが、アプリを開かずに止める手段は無くなる
8. **鳴らす決まりを 3 つの言語 (TypeScript・Rust・Kotlin) に書き、場合の表 (JSON) を 3 つのテストが読む** (Decision 7)。Rust のテストは `check` に入れ、Kotlin のテストは Android のビルド環境で手で回す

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
- 試作 `plugins/media` (change は無い。枝 `claude-duet/media-alarm-proto` にだけあり、本線には無い) は、アラーム 1 つを画面の invoke で予約し、`:media` のプロセスで鳴らす。裏の再生 (media3) も持つ
- PC の本体のウィンドウは、そのデータのフォルダの画面の窓がすべて閉じると閉じる (`data_folder.rs` の `on_window_destroyed`)。トレイは、ほかに見えている画面の窓が無いときだけ、閉じる代わりに隠す (`tray.rs` の `hide_instead_of_close`)。
  Rust から本体へは `ToHost` のメッセージで送る (PC は Worker の Channel、Android は QuickJS の `recv`)
- 鳴らす決まり (二度鳴らさない・60 秒の `missed`・1 日覚える・鳴っている予約が一覧から外れたら止める) は、今は TypeScript の `firing-book.ts` だけにある

## Goals / Non-Goals

**Goals**

- Android: アプリを閉じていても、ロック中でも、時刻に鳴る。止めたことは、次に本体が動いたとき (動いていればすぐ) に端末の部分の `settle` に渡る
- Android: 再起動 (ロックを解いた後)・アプリの更新・時計やタイムゾーンの変更・正確なアラームの許可の変化の後も鳴る
- PC: nomie が動いている間 (トレイか、ほかの窓がある間) は、そのデータのフォルダの画面の窓を閉じていても鳴る
- どの版でも、二度鳴らさない・60 秒より遅れて気づいたら鳴らさずに `missed`、の決まりが同じ

**Non-Goals**

- PC で nomie が動いていない間に鳴らすこと (自動起動は backlog)。トレイが作れない Linux で窓をすべて閉じたとき (nomie が終わる)
- Android の direct boot (再起動の後、ロックを解く前に鳴らすこと)
- 好きな音 (mp3)、スヌーズ
- iOS

## Decisions

### 1. Android の口は新しい `plugins/ring` の ContentProvider (`:ring` のプロセス) (戻せる。ユーザーが判断する点の 3)

- 新しい Tauri プラグイン `client-tauri/plugins/ring` (Kotlin)。`RingProvider` (`exported=false`、authority `${applicationId}.ring`)・受け手・鳴っている間のサービス・止める画面・予約し直しの受け手を、すべて `:ring` のプロセスに置く。どれも外に出さない
- 試作 `plugins/media` のアラームの部分を写して書き直す。試作の枝は合わせない (media3 の依存と裏の再生を持ち込まない)。依存は `androidx.core` だけ (Tauri のプラグインの既定と同じ)
- 予約・出来事・覚えた `(id, at)` は `:ring` のプロセスだけが読み書きする。プロセスの中では、口の呼び出し (binder の複数の thread) と受け手 (main thread) を 1 つの lock で直列にする
- 本体 (アプリのプロセス) は `ContentResolver.call(uri, method, arg, null)` だけを使う。`method` は `replace`・`peek`・`ack`・`retain`・`retainPlugins`・`clearWorkspace`。引数と答えは JSON のテキスト (`Bundle` の `result`)
- 考え直す条件: 音楽プレイヤーと鳴らす部分で同じプロセスを使いたくなったとき

### 2. Android の予約は `:ring` の SQLite に持ち、本体からは Rust の JNI で呼ぶ (戻せる。置き場所は 2026-12-28 に承認済みの「暗号化しない小さな DB」)

- `noBackupFilesDir` の SQLite (`android.database.sqlite`)。表は 3 つ: 予約 (`data_folder`, `workspace`, `plugin`, `id`, `at`, `title`, `body`, `ring`, `countdown`, `request_code`)・
  出来事 (`data_folder`, `workspace`, `plugin`, `kind`, `id`, `at`, `seq`)・覚えた `(id, at)`。覚えたものは `at` から 1 日で消す
- 形式の版は `SQLiteOpenHelper` の version に持ち、版が違えば表を捨てて作り直す (端末の中の写しなので、本体の次の写しで予約は戻る。溜まっていた出来事は失われ、端末の部分の状態は次の写しで `missed` として整う)
- `replace(scope, firings)` は 1 つのトランザクションで scope の予約を置き換え、**scope のすべての予約を AlarmManager に入れ直す** (設定の「強制停止」で AlarmManager の予約が消えても、本体が起動して写すと戻る)。
  鳴っている予約が一覧から外れたら、その音を止める (出来事は溜めない。`firing-book.ts` と同じ)。決まり (覚えた `(id, at)`・60 秒) は Decision 7 の `FiringRules` が決める
- PendingIntent の request code は、予約の行ごとに SQLite で振る
- 本体の側: Rust の `firing_android.rs` が `firing_*` のコマンドを JNI で `call` に渡す (試作で確かめた形。最初の呼び出しは `:ring` の起動で 1 秒ほど)。JNI は本体の QuickJS の thread の外 (コマンドを受ける thread) で呼ぶ
- 出来事の知らせ: `:ring` が出来事を書いたら `notifyChange(content://<package>.ring/scope/<scope の JSON の base64url>)` を出す。本体の側は、Rust が JNI で `RingWatcher.start(context)` を呼んで `ContentObserver` を登録し、
  `onChange(uri)` で Rust の関数に URI を渡す。Rust は URI から scope を読み、`ToHost::Firing { scope }` をそのデータのフォルダの本体に送る
- 本体が動いていない間の出来事は SQLite に残り、次に本体が動いたとき (画面か裏の同期) の写しで `peek` される

### 3. PC の予約は Rust のアプリのプロセスに持つ (戻せる。ユーザーが判断する点の 1。change `device-local-timer` の Decision 6 のとおり)

- Rust の `firing.rs`: アプリのプロセスに 1 つ。scope ごとの予約と出来事と覚えた `(id, at)` をメモリに持ち、1 本の thread が次の時刻 (長くても 60 秒ごと) に起きて見直す。決まりは Decision 7 の `firing_rules.rs`
- データのフォルダの本体が閉じても予約は残り、鳴る。出来事は、そのデータのフォルダの本体が開いていれば `ToHost::Firing { scope }` で知らせ、開いていなければ次に開いたときの写しで `peek` される
- 本体は、PC も Android も同じ `firing_*` のコマンドと同じ TypeScript の口 (`rust-firing-port.ts`) を使う (Decision 8)
- 考え直す条件: nomie を閉じている間も鳴らしたくなったとき (自動起動か、OS の予約に写す)

### 4. PC の鳴り方は、鳴らす専用の窓 `ring` (戻せる。ユーザーが判断する点の 2・6)

- 鳴っているものが 1 つ以上になったら、Rust が鳴らす専用の窓 (ラベル `ring`。画面の窓 `ui-N` でも本体の窓 `host-N` でもない) を、小さく常に前面・フォーカスありで開く (開いていれば前に出す)
- 窓のページは client-web の `ring.html` (vueutil の部品)。端末の層にはつながらず、Rust のコマンド `ring_list` (鳴っているものの title) と `ring_stop` (まとめて止める) と、Rust からの知らせだけを使う。capability は `ring` の窓だけに出す
- ラベルが `ui-` で始まらないので、トレイ・タブの保存・「終了」の確かめの対象にならない。止めたら Rust が窓を閉じる
- 音は窓の Web Audio の短い電子音の繰り返し。開いたばかりの窓は利用者の操作が無いので、音を断られうる (自動再生の決まり)。tasks の 0.4 で WebView2 と WebKitGTK を確かめ、
  断られたら、`ring` の窓だけ別の WebView2 の環境 (データの置き場所と引数を分ける) で自動再生を許すか、Rust で音を鳴らす (依存が増えるのでユーザーに聞く)
- Tauri 版の画面の窓には鳴っている帯を出さない (`serveTerminal` に `ringer` を渡さない)。web 版だけが帯と音と通知を出す

### 5. 鳴り方の共通の決まりと Android の鳴り方 (戻せる。ユーザーが判断する点の 4・6・7)

- すべての版: 鳴っているものは 1 つの操作でまとめて止め、それぞれに `fired` を溜める。5 分鳴っても止められなければ自然に止め、`fired` を溜める (`missed` にしない)。web 版の `firing-book.ts` にも 5 分の上限を足す
- 60 秒の決まりは、口が「すでに過ぎた予約」を知ったとき (`replace`・予約し直し・PC の thread の見直し) に当てる。Android の OS が予約を遅れて届けた (Doze) ときは当てずに鳴らす (`setAlarmClock` は遅れないが、`notify` の `setExactAndAllowWhileIdle` は Doze で数分遅れうるため)
- Android の `alarm`: `setAlarmClock`。時刻に `:ring` のサービスが前面のサービスとして、端末の既定のアラーム音 (`USAGE_ALARM`) を繰り返し鳴らし、全画面の通知でロック画面の上に止める画面 (鳴っているもの全部の title) を出す
- Android の `notify`: `setExactAndAllowWhileIdle`。時刻に通知だけを出し、`fired` を溜める
- Android の `countdown`: 予約したときに消えない通知 (ongoing) を出す (`setUsesChronometer`・`setChronometerCountDown`・`setWhen(at)`)。通知の「止める」は予約を外し、`cancelled` を溜める (本体がいなくても止まる)。
  Android 14 以降は利用者がスワイプで消せる。消しても予約は残って鳴る。鳴ったら、残り時間の通知を消して鳴っている通知に替える
- 通知の許可 (Android 13 以降) は、画面の側の口 (Decision 9) で求める。許されなくても `alarm` は鳴る

### 6. Android の予約し直し (戻せる。ユーザーが判断する点の 5)

- `BOOT_COMPLETED`・`MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED`・`SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED` で、SQLite から予約をすべて入れ直し、残り時間の通知を出し直す。
  そのとき、`at` を 60 秒より過ぎたものは外して `missed`、60 秒以内のものはすぐ鳴らす
- 受け手は manifest で `android:enabled="false"` にし、予約が 1 つ以上ある間だけ有効にする (試作は manifest で有効のままで、予約が無くても起動のたびに受けていた)
- SQLite は資格情報で守られる場所に置くので、再起動の後、最初にロックを解くまでは読めず、鳴らない。`BOOT_COMPLETED` はロックを解いた後に届く
- 考え直す条件: 朝のアラームなど、再起動の後のロック前にも鳴らしたい用途が出たとき (`LOCKED_BOOT_COMPLETED` と device protected storage)

### 7. 鳴らす決まりは 3 つの実装を 1 つの場合の表で縛る (戻せる。ユーザーが判断する点の 8)

- 決まり (`replace` で覚えた `(id, at)` を入れない・60 秒より過ぎたものを `missed`・鳴っている予約が一覧から外れたら止める・まとめて止める・5 分で止める・`ack` の照らし方・1 日で忘れる) を、
  時刻と操作の列と、期待する出来事・鳴っている一覧の組の表 `client-core/src/firing/firing-cases.json` に書く
- TypeScript の `firing-book.ts` (web)・Rust の `firing_rules.rs` (PC)・Kotlin の `FiringRules.kt` (Android。Android の API に触れない純粋な class。SQLite と AlarmManager はその外側) は、決まりだけを持つ同じ形の部品にし、それぞれのテストが同じ表を読む
- vitest と Rust のテスト (`cargo test`) は `pnpm run check` に入れる。Kotlin のテストは素の JUnit で、Android のビルド環境 (WSL の `nix develop .#android`) で `gradlew test` を回す (`check` に入らない)
- SQLite と AlarmManager と JNI の部分は、実機のシナリオ (tasks 3.2) で確かめる (Robolectric を足さない)

### 8. Rust のコマンドと TypeScript の口 (戻せる)

- コマンド: `firing_replace` (`{ scope, firings }`)・`firing_peek` (`{ scope }`)・`firing_ack` (`{ scope, events }`)・`firing_retain` (`{ dataFolder, workspaces }`)・`firing_retain_plugins`・`firing_clear_workspace`。
  Android は JNI で `:ring` に、PC は `firing.rs` に渡す
- `client-core/firing/rust-firing-port.ts` は、呼ぶ関数 (`call`) と、`ToHost::Firing` を受ける登録の関数を受け取って `FiringPort` を作る。答えの JSON は形を確かめ、合わなければ例外にする
- `rust-host.ts` の、外から来るメッセージの分岐は、`kind` ごとの網羅を型で検査する (知らない `kind` を起動の引数として扱わない)
- `engine-host.ts` (Android) と `tauri-host.ts` (PC) は `rust-firing-port.ts` を `startHostSide` に渡す。Linux の確かめの口 (`NOMIE_ENGINE_HOST=1`、`__nomie.platform` が `desktop`) では鳴らす土台を渡さない (`firing: null`)

### 9. 画面の側の、鳴らす許可を求める口 (戻せる)

- UI プラグインの口に `requestRingPermission()` を足す (Promise で `'granted' | 'denied' | 'unneeded'`)。web は `Notification.requestPermission()`、Android は `plugins/ring` の invoke `request_notification_permission`、PC は `'unneeded'`
- タイマーを初めて始めるときなど、使うプラグインが呼ぶ。nomie から勝手には求めない

### 10. 片付け (戻せる)

- 端末の層の用意のとき `retain(dataFolder, folders)`、登録を外すとき `clearWorkspace`、ワークスペースを開いたとき `retainPlugins` (change `device-local-timer` の決まりのまま)
- データのフォルダを外す操作のときに、Rust が `firing_retain(dataFolder, [])` を呼んで消す (そのデータのフォルダの本体は、もう `retain` しないため)

## Risks / Trade-offs

- **PC は nomie を終えると鳴らない**: トレイから終了したら (トレイが作れない Linux では窓をすべて閉じたら)、その間のタイマーは鳴らず、次に開いたときに `missed` になる (Non-Goals)
- **Android は再起動の後、ロックを解くまで鳴らない** (ユーザーが判断する点の 5)
- **Android の止める画面は WebView でない**: nomie の見た目 (vueutil) と揃わない。全画面の通知から出す画面は、アプリの WebView を起こさずに速く出すため Kotlin で書く
- **鳴っていたことに気づかなかった場合**: 5 分で止まり、タイマーは鳴った扱いで消える (ユーザーが判断する点の 4)
- **セキュリティのアプリが試作を「マルウェア」と出した** (moto g24 の Avast/Norton。2026-12-28)。試作は外に出した受け手 (`SpikeRunReceiver`) と、試作 `plugins/media` の外に出したサービス (`PlaybackService`) を持つ。
  本番の `plugins/ring` は何も外に出さない。同じ画面が出るかを tasks の 0.5 で見る
- **決まりを 3 つの言語に書く** (ユーザーが判断する点の 8): 場合の表で縛るが、表に無い場合の食い違いは残りうる。Kotlin のテストは `check` に入らない
- **Android の強制停止**: 設定の「強制停止」で AlarmManager の予約が消える。次に本体が動いて写すと戻る (Decision 2) が、それまでは鳴らない
- **JNI の呼び出しは同期で、最初の 1 回は 1 秒ほど止まる**: 本体の QuickJS の thread を止めないよう、コマンドを受ける thread で呼ぶ

## Migration Plan

- 試作 `plugins/media` のアラームで予約していた時刻は移さない (試作の予約は moto g24 の debug 版に 1 つも残っていない前提。tasks で確かめる)
- `apiVersion` は変えない (プラグインの口は change `device-local-timer` のまま。`requestRingPermission` は足すだけ)
- この change は change `device-local-timer` (と、その前の `user-plugins`) を archive してから archive する (`firing` の spec がその change で入るため)

## Open Questions

- (なし。ユーザーが判断する点に挙げた)
