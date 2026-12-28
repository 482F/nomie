# Review

## 結論

直してから進める。本体が渡す `scope.dataFolder` を Rust がそのまま信じる口の形 (Decision 8) は、データのフォルダの資源を呼んだウィンドウのラベルから引く今の境を外す。また、3 つの実装を縛るはずの場合の表の操作の語彙と、版ごとにわざと違う振る舞い (Android の遅れた配達・web の鳴らせない時・`notify`) が決まっていない。
あわせて、PC の `notify` の鳴り方はユーザーの判断が要る。

## 指摘

### `firing_*` のコマンドが呼び手の渡す `dataFolder` を信じる。データのフォルダの境が外れ、識別子の出どころも決まっていない

- 根拠: Decision 8 のコマンドは `firing_replace({ scope, firings })`・`firing_retain({ dataFolder, workspaces })` のように、データのフォルダを引数で受け取る。
  今の Rust のコマンドは、どれもデータのフォルダを引数で受け取らない。呼んだウィンドウのラベルと世代から引く (`client-tauri/src-tauri/src/data_folder.rs:532` の `host_ref`、`:849` 以降の `db_*`・`folder_*`・`shelf_host`)。QuickJS の本体も `HostRef` を持つ (`data_folder.rs:697` の `exec(r, …)`)。
  ユーザーのプラグインは本体の Worker の中で動き (`rust-host.ts` の `importModule`、architecture.md の「CSP はプラグインを縛らない」)、`self.postMessage({ kind: 'call', … })` でページに Rust のコマンドを頼める (`tauri-host.ts:30`)。
  また Tauri の本体は自分の `dataFolder` の文字列を今は持たない (`run-host.ts` の `HostFiring.dataFolder`。web は `'web'` 固定、`host.ts:267`)。design は、Tauri の本体に渡す値も、PC で Rust が `ToHost::Firing` の宛先を引く方法も書いていない
- 確かさ: 確かめた (今の境とコマンドの形)。プラグインが別のデータのフォルダの予約を読み書きできることは、design のとおりに作った場合の推測
- 放置した場合: データのフォルダ A のプラグインが、B のタイマーの題名を `peek` で読み、`clear_workspace` で消せる。PC でラベル (`host-N`。開き直すたびに番号が変わる) などの不安定な値を使うと、開き直した本体が前の予約を `retain` で片付けられず、`ToHost::Firing` が届かない。
  直し方: Rust が `HostRef` から `dataFolder` を決め、引数から外す。本体には `host_hello` などで同じ値を渡す

### 場合の表の操作の語彙が無く、版ごとにわざと違う振る舞いを表で表せない。Goals と既存の spec にも食い違う

- 根拠:
  - Goals は「どの版でも … 60 秒より遅れて気づいたら鳴らさずに `missed`、の決まりが同じ」と書く。一方で Decision 5 は、Android で OS が遅れて届けた予約には 60 秒の決まりを当てずに鳴らす。
    change `device-local-timer` の spec「出来事と二度鳴らさないこと」(「どの版の保存先の口も … 60 秒より過ぎてから気づいたものを … `missed`」) は、この change で MODIFIED されていない
  - web の帳面は `ring` が false (ページが無い) を返すと予約を待たせる (`client-core/src/firing/firing-book.ts:96`)。Rust と Kotlin には、その場合が無い。
    `tick` は遅れて呼ばれても `missed` にする (`firing-book.ts:94`)。Android の「OS の配達」に当たる操作は無い
  - 今の `firing-book.ts` は決まりと保存と口が混ざった 1 つのもの。Decision 7 の「決まりだけを持つ同じ形の部品」の入力 (操作の列)、出力 (出来事・鳴っている一覧・AlarmManager に入れるもの)、状態の形は、design のどこにも無い
- 確かさ: 確かめた
- 放置した場合: 表の語彙は実装の途中で、3 つの言語の中で別々に決まる。表に入れられない違い (遅れた配達・鳴らせない時) こそ食い違いやすい箇所で、そこが表の外に残る。spec の文と Android の振る舞いが食い違ったまま archive される

### `pnpm run check` に Rust のテストを入れると、今の開発環境で check が通らない

- 根拠: `flake.nix` の default の devShell に Rust は無い (node・pnpm・osv-scanner・fd・openspec だけ。Rust は `android` の devShell だけ)。
  Impact は `firing_rules.rs` をアプリの crate (`src-tauri/src/`) に置く。その crate は `tauri` (`tray-icon`) に依存する (`src-tauri/Cargo.toml:19`)。Tauri に依らない crate は `store`・`engine` だけ (`Cargo.toml:9`)。
  この環境では `pkg-config --exists webkit2gtk-4.1` が失敗する。`frontendDist` は `../../client-web/dist` (`tauri.conf.json:7`) で、`generate_context!` はビルドしたものを要る (推測)。
  今ある Rust のテスト (`cargo test -p nomie-store` など) は check に入っていない
- 確かさ: 確かめた (devShell・crate の依存・webkit の不在)。ビルドしたものが無いとアプリの crate のテストがコンパイルできないことは推測
- 放置した場合: `nix develop` での check が、Rust が無くて落ちるか、GTK・WebKit・client-web のビルドを要るようになる。WSL では Tauri の crate の `target` が大きく、ディスクの規則 (空き 20 GB) にも当たる。
  直し方: 決まりを Tauri に依らない crate (`store` と同じ形) に置き、check が Rust を要るかは明示して決める

### PC の `notify` の鳴り方が決まっていない (版ごとに振る舞いが違う)

- 根拠: Decision 4 と spec「PC の保存先の口」は、「鳴っているものが 1 つ以上になったら」常に前面でフォーカスを取る窓を開き、音を鳴らす。`ring` の種類で分けていない。
  web は `notify` も「鳴っている」一覧に入り、帯と通知を出す (音は `alarm` だけ。`client-web/src/shell/use-ringing.ts:59`、`firing-book.ts` は種類を見ずに `ringing` に入れる)。
  Android の `notify` は、通知を出してすぐ `fired` にする (Decision 5)。5 分の上限・まとめて止めることが `notify` に効くかも、版ごとに違う
- 確かさ: 確かめた
- 放置した場合: PC のリマインダー (`notify`) が、作業中にフォーカスを奪う窓と電子音で出るか、何も出ないかが、実装の時に決まる。利用者に見える違いで、ユーザーが判断する点に無い

### Android の「鳴っている」状態の置き場所が無い

- 根拠: Decision 2 の SQLite の表は、予約・出来事・覚えた `(id, at)` の 3 つ。鳴っているか・鳴り始めた時刻 (5 分の上限の起点) の列は無い。
  一方で、決まり (Decision 7) は「鳴っている予約が一覧から外れたら止める」「まとめて止める」「5 分で止める」を持ち、止める画面は鳴っているもの全部の題名を出す。試作はサービスのメモリに持っていた (`AlarmService` の `handler.postDelayed(timeout, 5 * 60 * 1000L)`)。
  5 分の起点 (`at` からか、鳴り始めてからか) も design に無い
- 確かさ: 確かめた (design の表の列と試作)。食い違いが起こる経路は推測
- 放置した場合: `:ring` のプロセスが鳴っている間に落ちると、鳴っていた予約は出来事にならず、予約の行として残る。再び鳴るか、そのまま残るかが、表の外で決まる

### 「60 秒以内に過ぎたものはすぐ鳴らす」の始め方が書かれていない (裏からの前面のサービスの開始)

- 根拠: Decision 6 と spec「Android の予約し直し」は、予約し直しのときに、60 秒以内に過ぎたものをすぐ鳴らす。Decision 2 は `replace` を裏の同期の 1 回 (WorkManager) からも呼ぶ。
  鳴らすのは前面のサービス (試作は `foregroundServiceType="mediaPlayback"`)。Android 12 以降は、裏から前面のサービスを始めることを制限する (正確なアラームの配達は例外)。
  Android 15 以降 (`targetSdk = 37`、`gen/android/app/build.gradle.kts:44`) は、`BOOT_COMPLETED` の受け手から `mediaPlayback` のサービスを始めることを禁じる。確かめた端末 (moto g24) は Android 14
- 確かさ: 推測 (OS の制限は文書の記憶で、実機では確かめていない)
- 放置した場合: 裏の同期の `replace` や起動の後の予約し直しで「すぐ鳴らす」と例外になり、鳴らない。
  直し方の候補: すぐ鳴らすものも `setAlarmClock` に今の時刻で入れ、配達の例外を通す

### ロック画面に止める画面を出す許可 (全画面の通知) の扱いが、試作から抜けている

- 根拠: 試作の manifest は「Android 14 以降は、アラームか通話が中心のアプリでないと既定で許可されない」と書く。`MediaPlugin.kt` は `canUseFullScreenIntent` と設定を開く `open_full_screen_settings` を持つ
  (`b-media-alarm-proto/claude-duet/media-alarm-proto` の `plugins/media/android/src/main/AndroidManifest.xml`・`MediaPlugin.kt:100-111,223`)。
  design の Decision 9 の `requestRingPermission` は通知の許可だけを求める。全画面の通知を許されていないときの振る舞いも、design に無い
- 確かさ: 推測 (配布の経路で既定が違う。新しい識別子で入れたときの既定は確かめていない)。tasks の 0 にも無い
- 放置した場合: 新しい識別子 (本番か `.debug`) で入れ直したとき、spec のシナリオ「ロック画面の上に止める画面が出て」が通らない。その場合に頼る許可の画面も無い

### 決まりの Kotlin 版のテストは、表を読むのに依存を足す

- 根拠: proposal は「依存を足さない」と書き、Decision 1 は「依存は `androidx.core` だけ」と書く。ローカルの JUnit では、Android の `org.json` は stub で、呼ぶと例外になる (推測)。表 (JSON) を読むには、テスト用の JSON のライブラリか自作のパーサが要る
- 確かさ: 推測
- 放置した場合: Gradle の依存は lockfile が無く、`scan:deps` で調べられない (CLAUDE.md)。「依存を足さない」が実装の途中で崩れる

### Decision 10 の「データのフォルダを外す操作」は今のコードに無い

- 根拠: `data_folder.rs` のコマンドは `folder_choose`・`folder_open`・`folder_create`・`folder_set_default` などで、外す操作は無い (`grep -n "fn folder_" src/data_folder.rs`)。`firing_retain(dataFolder, [])` を呼ぶきっかけが無い
- 確かさ: 確かめた
- 放置した場合: PC の予約はメモリだけなので害は小さい。別のフォルダを選んで開き直さない限り、前のフォルダの予約は nomie を終えるまで鳴る (Decision 3 の意図どおりか、明記が要る)

### PC で終了したとき、鳴った出来事が失われ、`fired` が `missed` になる (60 秒以内なら二度鳴る)。design に無い

- 根拠: Decision 3 で、出来事と覚えた `(id, at)` はメモリだけ。データのフォルダの本体が閉じている間に鳴って止めた出来事は、そのフォルダを開く前に nomie を終えると消える。
  次の起動の `replace` は同じ `(id, at)` を受け、覚えていないので、60 秒より過ぎていれば `missed`、60 秒以内なら鳴らす
- 確かさ: 確かめた (design と `firing-book.ts` の決まりからの帰結)
- 放置した場合: タイマーのプラグインが「鳴った」を「逃した」と記録する。終了と起動が 60 秒以内なら同じタイマーが二度鳴る。Risks に無い

### 終了と鳴らす窓の関係が書かれていない

- 根拠: トレイの「終了」は画面のウィンドウだけを閉じ、「ウィンドウが無くなるとアプリが終わる」に頼る。終わらなければ 10 秒で強制終了する (`tray.rs:150-166`)。
  `ring` の窓が開いていると、ウィンドウが残る。終了の途中で、Rust の thread が新しく `ring` を開くこともありうる
- 確かさ: 確かめた (`tray.rs`)。窓が残ることで 10 秒待つことは推測
- 放置した場合: 鳴っている間に「終了」を選ぶと、10 秒止まってからプロセスが強制終了する

### web の「まとめて止める」は、画面と境の変更も要るが、tasks に無い

- 根拠: web の帯は 1 件ずつ止める (`use-ringing.ts:89` の `stop(item)`、境のメッセージ `stopFiring` は 1 件、`terminal-channel/type.ts:175`)。tasks の 1.1 は `firing-book.ts` だけを挙げる
- 確かさ: 確かめた
- 放置した場合: 実装で、帯と境の形を design に無いまま変えることになる

### 本番の版で「裏の同期が予約を書き換える」を確かめる手段が無い

- 根拠: design の「前提を確かめたこと」によると、定期の処理は実機で早められない。試作は外に出した受け手 (`SpikeRunReceiver`) で起こしていた。本番は何も外に出さない (Decision 1)。tasks の 4.2 は手段を書かない
- 確かさ: 確かめた (design の記述)。常時のサービスで代わりに確かめられるかは推測
- 放置した場合: spec のシナリオ「裏の同期が予約を書き換える」が、実機で確かめられないまま完了になる

## ユーザーが判断すべきなのに、design に載っていない点

- PC の `notify` (リマインダー) の出し方: 前面の窓と音で出すか、出さないか、別の出し方か (web は帯と通知、Android は通知だけで、すぐ `fired`)
- PC で nomie を終えると、鳴って止めた出来事が消えて「逃した」になること (60 秒以内に開き直すと二度鳴ること)
- 5 分で自然に止めたものを、利用者が止めたものと同じ `fired` にすること。プラグインには区別が見えず、後で分けるとプラグインの口 (`FiringEvent` の `kind`) を変えることになる
- `pnpm run check` に Rust (と、場合によっては GTK・WebKit・client-web のビルド) を要するようにするか
- Android でロック画面に止める画面を出す許可が無いときの振る舞い、と、その許可を求める口を持つか

## 確かめられなかったこと

- Android の OS の制限 (裏からの前面のサービスの開始、Android 15 の `BOOT_COMPLETED` の制限、全画面の通知の既定、`org.json` の stub)。実機も文書も見ていない
- アプリの crate の `cargo test` がこの環境でどこまで進むか (コンパイルは走らせていない)
- `:ring` のプロセスの起動で、アプリの `Application` や Tauri の初期化が走らないか (manifest は `.MainActivity` だけで、独自の `Application` は見当たらなかった。ほかのプラグインの manifest は見ていない)
- Windows の WebView2 で、裏のプロセスから開いた常に前面の窓がフォーカスを取れるか、音を鳴らせるか (tasks の 0.4)
