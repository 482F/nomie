## ユーザーが判断する点

1. **PC の予約は Rust (アプリのプロセス) のメモリに持つ** (Decision 3)。本体のウィンドウは、そのデータのフォルダの画面の窓がすべて閉じると閉じる (トレイに隠すのは、ほかに見えている窓が無いときだけ) ので、
   本体の Worker に予約を持つと、窓を閉じたら鳴らない。Rust に持てば、nomie が動いている間 (トレイか、ほかの窓がある間) は、そのデータのフォルダの窓を閉じていても鳴る。
   トレイが作れない Linux で窓をすべて閉じると、nomie が終わるので鳴らない (Non-Goals)
2. **PC で nomie を終えると、鳴って止めたことは忘れる** (Decision 3)。そのデータのフォルダを開かないまま終えると、次に開いたとき、そのタイマーは「逃した」(`missed`) になる。
   終えてから 60 秒以内に開き直すと、もう一度鳴りうる。PC の予約をファイルに書けば避けられるが、タイマーの名前が暗号化されずに PC に残る (Android は 2026-12-28 に承認済み)
3. **PC の鳴り方は、鳴らす専用の小さな常に前面の窓と、短い電子音。OS の通知は出さない** (Decision 4)。今の画面の窓の鳴っている帯は、Tauri 版では出さない (web 版だけ)。OS の通知には依存が要るので、窓だけで足りなければ後で足す
4. **`notify` (音の無いお知らせ。将来のリマインダー) は、出した時点で `fired` にし、鳴っている一覧に入れない** (Decision 5)。
   Android は通知、PC は鳴らす窓にフォーカスを取らず音も無く出す、web はブラウザの通知。web の帯は `alarm` だけを出す (今は `notify` も帯に出している)
5. **鳴っているもの (`alarm`) は、止めるボタン 1 つでまとめて止め、鳴り始めて 5 分経ったら自然に止める。どちらも `fired`。web・PC・Android のすべてで同じ** (Decision 5)。
   web 版は今は 1 件ずつ止め、止めるまで鳴り続けるので、この change で直す。自然に止めたものを利用者が止めたものと分けない (分けるなら出来事の種類を足すので、プラグインの口が変わる。apiVersion 2 は 12-28 の Windows の版で渡したが、鳴らす土台を使うプラグインはまだ無い)
6. **Android の鳴らす部分は新しいプラグイン `plugins/ring` (プロセス `:ring`) に作り、試作 `plugins/media` は本線に入れない** (Decision 1)。
   試作のアラームの部分だけを写して書き直す。裏の再生 (media3 の依存、外に出したサービス) は、音楽プレイヤーの change で別に決める
7. **Android は再起動の後、最初にロックを解くまで鳴らない** (Decision 6)。ロック前にも鳴らす (direct boot) のは backlog に残す
8. **Android の許可が無いとき** (Decision 5・9): 全画面の通知の許可が無ければ、音と止めるボタンのある通知で鳴らす。**通知の許可が無ければ、止める手段を出せないので、音を 30 秒だけ鳴らして自然に止める** (`fired`)。
   通知の許可は、使うプラグインが UI の口で求めるほかに、Android では、画面を開いているときに `alarm` の予約が初めて入ったところで nomie が 1 回だけ求める (断られたら、また求めない)
9. **Android の残り時間の通知は、Android 14 以降では利用者がスワイプで消せる** (Decision 5)。消しても鳴るが、アプリを開かずに止める手段は無くなる
10. **音は端末の既定のアラーム音 (Android) と、短い電子音 (PC・web)**。好きな mp3 にするのは backlog に残す
11. **鳴らす決まりの実装は TypeScript (web) と Rust (PC と Android) の 2 つにし、Android の `:ring` (Kotlin) は Rust の決まりを JNI で呼ぶ** (Decision 7)。1 つの場合の表を 2 つのテストが読む。
    比べた案: (a) Kotlin にも同じ決まりを書く (3 つになり、Kotlin のテストは `check` に入らない)。(b) PC は予約がある間は本体を閉じず、web と同じ TypeScript の口を使う (Rust の決まりが要らないが、窓を閉じてもデータのフォルダを開いたままにし、トレイの決まりが変わる)。
    推す案には、`:ring` のプロセスでアプリの Rust のライブラリを読む時間と副作用の確かめが要る (tasks 0.6)。だめなら (a) にする。Rust のテストは `check` に入れず (既定の開発環境に Rust が無い。`nomie-store` と同じ扱い)、Rust のビルド環境で回す
12. **Android の権限**: `USE_EXACT_ALARM` (入れると自動で許可され、取り消せない。nomie は Play で配らない)、Android 12 の `SCHEDULE_EXACT_ALARM`、`USE_FULL_SCREEN_INTENT`、`POST_NOTIFICATIONS`、前面のサービス (種類は `systemExempted`。正確なアラームの権限を持つアプリに許される。だめなら `mediaPlayback`)、`WAKE_LOCK`、`RECEIVE_BOOT_COMPLETED`
13. **Android の `alarm` は `setAlarmClock` なので、待っているタイマーの時刻が、ステータスバーの目覚ましの印とロック画面の「次のアラーム」に出る** (Decision 5)。出したくなければ `setExactAndAllowWhileIdle` にできるが、Doze の間に遅れうる
14. **PC で、閉じた (合言葉のある) データのフォルダのタイマーも鳴り、その名前が鳴らす窓に出る** (Decision 3・4)。そのデータのフォルダを開いていなくても見える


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
- どの版でも、二度鳴らさない・口が自分で過ぎた予約に気づいたら (60 秒より遅れていれば) 鳴らさずに `missed`・まとめて止める・5 分で止める、の決まりが同じ。
  版ごとの違い (web はページが無い間は鳴らせない、Android は OS が遅れて届けた予約も鳴らす) は、決まりの外側に置く

**Non-Goals**

- PC で nomie が動いていない間に鳴らすこと (自動起動は backlog)。トレイが作れない Linux で窓をすべて閉じたとき (nomie が終わる)
- Android の direct boot (再起動の後、ロックを解く前に鳴らすこと)
- 好きな音 (mp3)、スヌーズ
- iOS

## Decisions

### 1. Android の口は新しい `plugins/ring` の ContentProvider (`:ring` のプロセス) (戻せる。ユーザーが判断する点の 6)

- 新しい Tauri プラグイン `client-tauri/plugins/ring` (Kotlin)。`RingProvider` (`exported=false`、authority `${applicationId}.ring`)・受け手・鳴っている間のサービス・止める画面・予約し直しの受け手を、すべて `:ring` のプロセスに置く。どれも外に出さない
- 試作 `plugins/media` のアラームの部分を写して書き直す。試作の枝は合わせない (media3 の依存と裏の再生を持ち込まない)。依存は `androidx.core` だけ
- 確かめのための、adb から裏の同期の 1 回を今すぐ動かす受け手 (試作の `SpikeRunReceiver`) は、debug の source set (`src/debug/AndroidManifest.xml`) にだけ置く。release には入らない
- `:ring` のプロセスの中では、口の呼び出し (binder の複数の thread) と受け手・サービス (main thread) を 1 つの lock で直列にする
- 本体 (アプリのプロセス) は `ContentResolver.call(uri, method, arg, null)` だけを使う。`method` は `replace`・`peek`・`ack`・`retain`・`retainPlugins`・`clearWorkspace`。引数と答えは JSON のテキスト (`Bundle` の `result`)
- 考え直す条件: 音楽プレイヤーと鳴らす部分で同じプロセスを使いたくなったとき

### 2. Android の予約は `:ring` の SQLite に持ち、本体からは Rust の JNI で呼ぶ (戻せる。置き場所は 2026-12-28 に承認済みの「暗号化しない小さな DB」)

- `noBackupFilesDir` の SQLite (`android.database.sqlite`)。表は 4 つ: 予約 (`data_folder`, `workspace`, `plugin`, `id`, `at`, `title`, `body`, `ring`, `countdown`, `request_code`)・
  鳴っている (`data_folder`, `workspace`, `plugin`, `id`, `at`, `since`)・出来事 (`data_folder`, `workspace`, `plugin`, `kind`, `id`, `at`, `seq`)・覚えた `(id, at)`。
  決まりの状態 (Decision 7) は、この 4 つの表と同じ形で、`:ring` は呼ばれるたびに表から読んで決まりに渡し、決まりの答えを 1 つのトランザクションで書く
- 形式の版は `SQLiteOpenHelper` の version に持ち、版が違えば表を捨てて作り直す (端末の中の写しなので、本体の次の写しで予約は戻る。溜まっていた出来事は失われ、端末の部分の状態は次の写しで `missed` として整う)。
  受け手は、知らせに載った行の番号と時刻が表に無い予約を鳴らさずに捨てる (作り直す前に入れた AlarmManager の予約が残っていても鳴らない)
- `replace` の後は、**scope のすべての予約を AlarmManager に入れ直す** (設定の「強制停止」で AlarmManager の予約が消えても、本体が起動して写すと戻る)
- すぐ鳴らすもの (予約し直しで 60 秒以内に過ぎていた、`:ring` が鳴っている間に落ちて 5 分経っていない) も、前面のサービスを直接始めず、`setAlarmClock` に今の時刻 (+1 秒) で入れる
  (裏の同期・起動の後の受け手から前面のサービスを始めることは Android 12 以降で制限され、正確なアラームの配達はその例外のため)
- PendingIntent の request code は、予約の行ごとに SQLite で振る
- 本体の側: Rust の `firing_android.rs` が `firing_*` のコマンドを JNI で `call` に渡す (試作で確かめた形。最初の呼び出しは `:ring` の起動で 1 秒ほど)。JNI は本体の QuickJS の thread の外 (コマンドを受ける thread) で呼ぶ
- 出来事の知らせ: `:ring` が出来事を書いたら `notifyChange(content://<package>.ring/scope/<scope の JSON の base64url>)` を出す。本体の側は、Rust が JNI で `RingWatcher.start(context)` を呼んで `ContentObserver` を登録し、
  `onChange(uri)` で Rust の関数に URI を渡す。Rust は URI から scope を読み、`ToHost::Firing { workspace, plugin }` をそのデータのフォルダの本体に送る
- 本体が動いていない間の出来事は SQLite に残り、次に本体が動いたとき (画面か裏の同期) の写しで `peek` される

### 3. PC の予約は Rust のアプリのプロセスのメモリに持つ (戻せる。ユーザーが判断する点の 1・2。change `device-local-timer` の Decision 6 のとおり)

- Rust の `firing.rs`: アプリのプロセスに 1 つ。データのフォルダごとに、決まり (Decision 7) の状態をメモリに持ち、1 本の thread が次の時刻 (長くても 60 秒ごと) に起きて `tick` する
- データのフォルダの本体が閉じても予約は残り、鳴る。出来事は、そのデータのフォルダの本体が開いていれば `ToHost::Firing` で知らせ、開いていなければ次に開いたときの写しで `peek` される
- nomie を終えると、予約・出来事・覚えた `(id, at)` は消える (ユーザーが判断する点の 2)。「終了」の確かめ (`confirm_quit`) が済んで終えると決まったら、Rust は thread を止め、鳴らす窓を閉じる (取り消したときは止めない)
- 本体は、PC も Android も同じ `firing_*` のコマンドと同じ TypeScript の口 (`rust-firing-port.ts`) を使う (Decision 8)
- 考え直す条件: nomie を閉じている間も鳴らしたくなったとき (自動起動か、OS の予約に写す)。終了をまたいで覚えたくなったとき (暗号化したファイル)

### 4. PC の鳴り方は、鳴らす専用の窓 `ring` (戻せる。ユーザーが判断する点の 3・4・10)

- `alarm` が鳴り始めたら、Rust が鳴らす専用の窓 (ラベル `ring`。画面の窓 `ui-N` でも本体の窓 `host-N` でもない) を、小さく常に前面・フォーカスありで開く (開いていれば前に出す)。
  `notify` を出したときは、同じ窓をフォーカスを取らずに開き (開いていればそのまま)、お知らせとして並べる。音は鳴らさない
- 窓のページは client-web の `ring.html` (vueutil の部品)。端末の層にはつながらず、Rust のコマンド `ring_list` (鳴っているものとお知らせの title) と `ring_stop` (鳴っているものをまとめて止める) と、Rust からの知らせだけを使う。
  capability は `ring` の窓だけに出す。お知らせは窓を閉じたら消える (出したときに `fired` にしてあるため)
- ラベルが `ui-` で始まらないので、トレイ・タブの保存・「終了」の確かめの対象にならない。鳴っているものもお知らせも無くなったら Rust が窓を閉じる
- 音は窓の Web Audio の短い電子音の繰り返し。開いたばかりの窓は利用者の操作が無いので、音を断られうる (自動再生の決まり)。tasks の 0.4 で WebView2 と WebKitGTK を確かめ、
  断られたら、`ring` の窓だけ別の WebView2 の環境 (データの置き場所と引数を分ける) で自動再生を許すか、Rust で音を鳴らす (依存が増えるのでユーザーに聞く)
- Tauri 版の画面の窓には鳴っている帯を出さない (`serveTerminal` に `ringer` を渡さない)。web 版だけが帯と音と通知を出す

### 5. 鳴り方の決まりと Android の鳴り方 (戻せる。ユーザーが判断する点の 4・5・8・9・10)

- `alarm`: 鳴り始めてから止めるまで「鳴っている」。1 つの操作でまとめて止め、それぞれに `fired` を溜める。鳴り始めて 5 分経っても止められなければ自然に止め、`fired` を溜める (起点は鳴り始めた時刻)
- `notify`: 出した時点で `fired` を溜め、鳴っている一覧に入れない
- 60 秒の決まり: 口が自分で過ぎた予約に気づいたとき (`replace`・Android の予約し直し・PC の thread の `tick`・web の timer) に、60 秒より遅れていれば鳴らさずに `missed`。
  Android の OS が予約を遅れて届けた (Doze。`notify` の `setExactAndAllowWhileIdle` は数分遅れうる) ときは、決まりの外側 (受け手) が当てずに鳴らす
- Android の `alarm`: `setAlarmClock`。時刻に `:ring` のサービスが前面のサービスとして、端末の既定のアラーム音 (`USAGE_ALARM`) を繰り返し鳴らし、全画面の通知でロック画面の上に止める画面 (鳴っているもの全部の title) を出す。
  全画面の通知の許可が無ければ (Android 14 以降の既定でありうる)、音と、止めるボタンを持つ鳴っている通知だけを出す
- Android の `notify`: `setExactAndAllowWhileIdle`。時刻に通知だけを出す
- Android の `countdown`: 予約したときに消えない通知 (ongoing) を出す (`setUsesChronometer`・`setChronometerCountDown`・`setWhen(at)`)。通知の「止める」は予約を外し、`cancelled` を溜める (本体がいなくても止まる)。
  Android 14 以降は利用者がスワイプで消せる。消しても予約は残って鳴る。鳴ったら、残り時間の通知を消して鳴っている通知に替える
- web: 帯は `alarm` だけを出し、ボタン 1 つでまとめて止める (境の `stopFiring` を「鳴っているものをまとめて止める」にする)。
  `notify` は、時計の口が出したときに、境の新しい知らせ `notice` (`{ scope, id, at, title, body }`) でつながっているページに送り、ページがブラウザの通知を出す。
  通知の `tag` を scope と `(id, at)` にするので、ページが複数あっても通知は 1 つにまとまる。ページが 1 つも無ければ出せないが、`fired` にする (出した時点で `fired` の決まりのとおり)
- Android で通知の許可が無いとき: 前面のサービスの通知も全画面の通知も出ず、止める手段を出せないので、`alarm` は音を 30 秒だけ鳴らして自然に止め (`fired`)、`notify` は出せないまま `fired` にする

### 6. Android の予約し直し (戻せる。ユーザーが判断する点の 7)

- `BOOT_COMPLETED`・`MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED`・`SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED` で、SQLite から決まりの `tick` を通して予約をすべて入れ直し、残り時間の通知を出し直す
- 受け手は manifest で `android:enabled="false"` にし、予約か鳴っているものが 1 つ以上ある間だけ有効にする (試作は manifest で有効のままで、予約が無くても起動のたびに受けていた)
- SQLite は資格情報で守られる場所に置くので、再起動の後、最初にロックを解くまでは読めず、鳴らない。`BOOT_COMPLETED` はロックを解いた後に届く
- 考え直す条件: 朝のアラームなど、再起動の後のロック前にも鳴らしたい用途が出たとき (`LOCKED_BOOT_COMPLETED` と device protected storage)

### 7. 鳴らす決まりは、TypeScript と Rust の同じ形の部品にし、1 つの場合の表で縛る (戻せる。ユーザーが判断する点の 11)

- 決まりの部品は、状態 (scope ごとの予約・鳴っている `(id, at, since)`・溜めた出来事・覚えた `(id, at, 忘れる時刻)`) と、時刻を受け取る操作だけを持つ。保存・時計・音・OS の予約には触れない
- 操作: `replace(scope, firings, now)`・`tick(now)` (過ぎた予約を 60 秒で `missed` か「鳴らす時刻」に分け、5 分経った鳴っているものを止め、1 日過ぎた覚えを忘れる)・
  `ring(scope, id, at, now)` (外側が鳴らせたものを鳴っているにする。`notify` はすぐ `fired`)・`stopAll(now)`・`cancel(scope, id, at)`・`ack(scope, events)`・`retain`・`retainPlugins`・`clearWorkspace`。
  答えは、溜めた出来事と、鳴っている一覧と、OS に入れる予約の一覧と、次に起きる時刻
- 版ごとの違いは外側に置く: web はページが無い間は `ring` を呼ばない (鳴らせるまで待つ)、Android の受け手は OS の配達で `tick` を通さずに `ring` を呼ぶ、PC の thread は `tick` の「鳴らす時刻」をすぐ `ring` する
- 場合の表 `client-core/src/firing/firing-cases.json`: 1 つの場合は、操作と時刻の列と、各段の後に期待する答え。TypeScript (`firing-rules.ts`。`firing-book.ts` はその外側になる) と Rust (Tauri に依らない crate `src-tauri/firing`) のテストが同じ表を読む
- Android の `:ring` は決まりを書かず、Rust の crate を JNI で呼ぶ (状態は JSON で渡して答えを受ける。SQLite への読み書きは Kotlin)。`:ring` のプロセスで、アプリの Rust のライブラリを読むか、決まりだけの小さなライブラリを作るかは、tasks 0.6 の結果で決める
- vitest は `pnpm run check` に入る。Rust (`cargo test -p nomie-firing`) は入れず、Rust のビルド環境で回す (tasks の 4.1)
- SQLite と AlarmManager と JNI の部分は、実機のシナリオ (tasks 4.2) で確かめる (Robolectric を足さない)

### 8. Rust のコマンドと TypeScript の口 (戻せる)

- コマンド: `firing_replace` (`{ workspace, plugin, firings }`)・`firing_peek` (`{ workspace, plugin }`)・`firing_ack` (`{ workspace, plugin, events }`)・`firing_retain` (`{ workspaces }`)・`firing_retain_plugins` (`{ workspace, plugins }`)・`firing_clear_workspace` (`{ workspace }`)。
  **データのフォルダは引数で受け取らず、Rust が呼んだ本体 (PC は本体のウィンドウのラベルと世代、Android は QuickJS の本体の `HostRef`) から決める** (今の `db_*`・`shelf_host` と同じ境。本体の中で動くユーザーのプラグインが、ほかのデータのフォルダの予約を読み書きできないように)
- Rust の中のデータのフォルダの鍵は、データのフォルダの `id` (UUID。場所に依らない)。本体を開き直しても、フォルダを動かしても同じなので、`retain` で前の予約を片付けられ、`ToHost::Firing` の宛先も引ける。
  複製したデータのフォルダ (同じ `id`) を同時に開くと、予約は 1 つの鍵に重なる (後から写した本体の一覧になる)
- `client-core/firing/rust-firing-port.ts` は、呼ぶ関数 (`call`) と、`ToHost::Firing` を受ける登録の関数を受け取って `FiringPort` を作る。`FiringScope.dataFolder` は本体の中だけの値 (`'self'`) にし、Rust には渡さない。答えの JSON は形を確かめ、合わなければ例外にする
- Rust から本体へのメッセージを受ける分岐 (`rust-host.ts` と、PC の本体のページの中継 `host-runner.ts`) は、どちらも種類ごとの網羅を型で検査する (知らない種類を起動の引数として扱ったり、黙って捨てたりしない)。
  Rust の `ToHost` の種類の一覧は、Rust のテストが書き出す JSON と TypeScript の型を vitest で照らす
- `engine-host.ts` (Android) と `tauri-host.ts` (PC) は `rust-firing-port.ts` を `startHostSide` に渡す。Linux の確かめの口 (`NOMIE_ENGINE_HOST=1`、`__nomie.platform` が `desktop`) では鳴らす土台を渡さない (`firing: null`)

### 9. 画面の側の、鳴らす許可を求める口 (戻せる。ユーザーが判断する点の 8)

- UI プラグインの口に `requestRingPermission()` を足す (Promise で `'granted' | 'denied' | 'unneeded'`)。web は `Notification.requestPermission()`、PC は `'unneeded'`。
  Android は `plugins/ring` の invoke で、通知の許可を求め、全画面の通知の許可が無ければその設定の画面を開く (試作の `open_full_screen_settings` と同じ)
- タイマーを初めて始めるときなど、使うプラグインが呼ぶ。nomie から勝手には求めない

### 10. 片付け (戻せる)

- 端末の層の用意のとき `retain(folders)`、登録を外すとき `clearWorkspace`、ワークスペースを開いたとき `retainPlugins` (change `device-local-timer` の決まりのまま)
- データのフォルダを外す操作は今は無い。PC で、開き直さないデータのフォルダの予約は、nomie を終えるまで鳴る (本体を閉じても鳴る、と同じ決まり)。Android のデータのフォルダはアプリの中の 1 つ

## Risks / Trade-offs

- **PC は nomie を終えると鳴らない**: トレイから終了したら (トレイが作れない Linux では窓をすべて閉じたら)、その間のタイマーは鳴らず、次に開いたときに `missed` になる (Non-Goals)
- **Android は再起動の後、ロックを解くまで鳴らない** (ユーザーが判断する点の 7)
- **Android の止める画面は WebView でない**: nomie の見た目 (vueutil) と揃わない。全画面の通知から出す画面は、アプリの WebView を起こさずに速く出すため Kotlin で書く
- **鳴っていたことに気づかなかった場合**: 5 分で止まり、タイマーは鳴った扱いで消える (ユーザーが判断する点の 5)
- **PC で終了をまたぐと「逃した」か、二度鳴る** (ユーザーが判断する点の 2)
- **本番の版で「裏の同期が予約を書き換える」を実機で早めて確かめるのは debug の版だけ**: release の版は定期の時機を待つ
- **セキュリティのアプリが試作を「マルウェア」と出した** (moto g24 の Avast/Norton。2026-12-28)。試作は外に出した受け手 (`SpikeRunReceiver`) と、試作 `plugins/media` の外に出したサービス (`PlaybackService`) を持つ。
  本番の `plugins/ring` は何も外に出さない。同じ画面が出るかを tasks の 0.5 で見る
- **決まりを 2 つの言語に書く** (ユーザーが判断する点の 11): 場合の表で縛るが、表に無い場合の食い違いは残りうる。Rust のテストは `check` に入らない
- **Android の強制停止**: 設定の「強制停止」で AlarmManager の予約が消える。次に本体が動いて写すと戻る (Decision 2) が、それまでは鳴らない
- **JNI の呼び出しは同期で、最初の 1 回は 1 秒ほど止まる**: 本体の QuickJS の thread を止めないよう、コマンドを受ける thread で呼ぶ

## Migration Plan

- 試作 `plugins/media` のアラームで予約していた時刻は移さない (試作の予約は moto g24 の debug 版に 1 つも残っていない前提。tasks で確かめる)
- `apiVersion` は変えない (プラグインの口は change `device-local-timer` のまま。`requestRingPermission` は足すだけ)
- この change は change `device-local-timer` (と、その前の `user-plugins`) を archive してから archive する (`firing` の spec がその change で入るため)

## Open Questions

- (なし。ユーザーが判断する点に挙げた)
