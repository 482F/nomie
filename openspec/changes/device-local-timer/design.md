## ユーザーが判断する点

戻しにくい判断と、確かめていない前提に乗る判断。

1. **タイマーは nomie のビルトインのプラグイン `clock` にする** (Decision 7)。ユーザーのプラグインは、今の Tauri 版 (Windows・Android) では読み込まれない
   (change `user-plugins` の Decision 5。Android の QuickJS の本体にも読み込む道が無い)。タイマーが要るのは主に Android と Windows なので、ユーザーのプラグイン (`f482.clock`) にすると、
   Tauri でユーザーのプラグインを読む仕組み (置き場所・CSP・QuickJS での読み込み) ができるまで使えない。プラグインの名前とテーブル名は operation と DB に残るので戻せない。
   後でアラームも同じ `clock` に足す。リマインダーは別のプラグイン
2. **中身を使うプラグインの上限の無い置き場 (`values`) は今のまま残す** (Decision 3)。`keepAll` の番号ごとの「取る・取らない」と、record を選んで置くプラグイン (architecture.md の「選んだものだけ置くものは自分で書く」) が使うので、4 KiB の上限には収まらない。
   中身を使わないプラグインには渡さず、大きさは「この端末だけの設定」の画面に出す。抜け道は中身を使うプラグインに残る。
   しかも「中身を使うプラグイン」になる条件は `blobRefs` の宣言 1 行だけで、`values` を使う箇所は lint の対象にしない。守りとしては、画面に大きさが出ることだけになる。
   別案は、record か中身の番号に結びつく小さな値だけを置ける口に替えること (公開する API が変わり、`apiVersion` を上げて、入れてあるプラグインの取り込み直しが要る)
3. **「プラグインを外したら消す」は、今は働く場面が無い** (Decision 3)。ワークスペースからプラグインを外す操作が無い (登録のプラグインの一覧は足すだけ。change `user-plugins` の Decision 5)。
   今の作りで消えるのは、ワークスペースの登録を外したとき・宣言から鍵を減らすかスキーマを変えたとき・画面で消したとき。外す操作ができたら一緒に消す
4. **タイマーの operation の形** (Decision 8): `addTimer { id, name, durationMs }`・`updateTimer { id, name, durationMs }`・`removeTimer { id }`。直せるのは作った user だけ。音は端末の既定の音だけで、mp3 を選ぶのは後で `updateTimer` の版を上げて足す
5. **Android は、鳴らす予約 (時刻・タイマーの名前) を、暗号化しない小さな DB にアプリの非公開の場所で持つ** (Decision 6)。
   鳴る時刻には本体も鍵も動いていないので、暗号化した DB からは読めない。名前を持たないと、通知とロック画面には「タイマー」としか出せない。
   データのフォルダの暗号化 (change `tauri-data-folder`) が守る範囲 (フォルダの写し・バックアップ・別のユーザー) の外に、タイマーの名前と時刻が出る
6. **端末固有の設定は、端末固有の DB の新しい表 `device_settings` に置き、今の DB には開くときにその表だけを足す** (Decision 3)。
   今の決まりでは、端末固有の DB の内部の表は作るときにだけ作り、無ければ「形式の変化」で開けない。表を足すと、各端末 (web・Windows・Android) でワークスペースを登録し直すことになる。
   それを避けるため、`device_settings` に限り「ほかの内部の表の記録がすべて今の形式と等しく、この表も記録も無ければ、開くときに作る」例外を置く。
   architecture.md の「開く経路では内部の持ち主を作らない」(別の DB が返ったときや記録が壊れたときに、古い表を黙って使わないため) を、この 1 つの表についてだけ破る。
   表だけがある・記録だけがある・ほかの記録が欠けている、はどれも今までどおり「形式の変化」にするので、壊れた DB を黙って開くことは増えない。
   前の版の nomie でも、表が 1 つ多い DB はそのまま開ける (増えた表を使わないだけ)。
   別案は、今の `device_values` の表に鍵の接頭辞 (`setting:`) で置くこと。形式は変わらないが、上限の外から読み書きする道を接頭辞の検査だけで塞ぐことになる
7. **「使うと eslint でエラーになる」抑止は、今は nomie のリポジトリの中のコード (ビルトインの `clock` とテスト) にしか効かない** (Decision 4)。
   手本と自作のプラグインのリポジトリには eslint の設定が無く、nomie の中のビルドも eslint を通さない。入れるのは別の作業として backlog に置く
8. **宣言は定義の 1 か所に書き、manifest には書かない** (Decision 2)。2026-12-28 に「manifest で宣言させる」案に同意をもらったが、manifest と定義の 2 か所に書くと食い違いの検査が要る。
   ユーザーのプラグインの取り込みは、入れる前に core を読み込んで照らすので、そこで宣言の一覧を見せられる
9. **公開する API の版 (`apiVersion`) を 1 から 2 に上げる** (Decision 6)。`.device()` の形 (受け取るものと、関数ごとの context) と `keepAll` の型が変わるため (`plugin-api.ts` の決まり)。
   上げると、入れてあるユーザーのプラグイン (web 版の開発の端末の手本など) はすべて取り込み直しになり、それを足したワークスペースは取り込み直すまで開けない。
   別案は、今の `.device()` の形を残して新しい口を別の名前で足すこと (2 つの形を持ち続ける)
10. **確かめていない前提**: Android で、QuickJS の本体 (change `android-sync-engine`) から JNI で `:ring` のプロセスの予約を書き換えられること (Decision 6)。
   いちばん自信の無い点。試作は画面の WebView から invoke で書いていた。tasks の最初に確かめる

戻せる判断 (暫定で決めたもの): 端末の部分の `reads` と書く `actions` を分けること (Decision 12)、出来事を書き終えてから消すこと (Decision 6)、上限の値 (16 個・4 KiB) と鍵の名前の規則 (Decision 1)、eslint の規則の当て方 (Decision 4)、「この端末だけの設定」の画面 (Decision 5)、
鳴らす土台の口の形と呼ぶ時機・出来事の照らし方 (Decision 6)、各版の鳴らし方 (Decision 6)、端末の部分の呼び出しを 1 本の列に通すこと (Decision 9)、
タイマーの走りの値の形・一時停止・定義を消したら止まること・1 つの定義に 1 つの走り (Decision 10)、通知に残り時間を出す形 (Decision 11)、壁時計で数えること (Decision 10)。

## Context

- 端末固有の DB (ワークスペースのフォルダの `local`) は、登録の行と、プラグインの端末固有の値の表 `device_values` (plugin・key・value) を持つ (change `workspace-folder`)。
  値の口は `DeviceValues` (`get`・`entries`・`set`) で、`.device(fn)` の `DeviceContext.values` として渡る。宣言も上限も無い
- `.device()` は今、中身を使うプラグイン (索引 `blobRefs` を宣言する) だけが書け、`define()` が検査する。`wants` (この端末に要る中身) と、画面から呼ぶ `actions` を返す。
  端末の部分は中身の DB の口 (`workspace-blobs.ts`) の中にあり、action の呼び出しは中身の DB が開くのを待つ (開けなければ `BlobsUnavailableError`)
- `keepAll()` は `policy` と `blob:<番号>` の鍵を書く (数万行になりうる)。テストの helper の `repository` は、record の ID を鍵にして選んだ record を持つ (architecture.md の「選んだものだけ置くもの (git など) は自分で書く」)
- 端末固有の DB の内部の表は、DB を作るときにだけ作る (db-format の「記録の無い持ち主のテーブルを作る」)。表を足すと、既存の端末固有の DB は「形式の変化」で開けなくなる
- 登録のプラグインの名前の一覧は、足すだけで外す操作が無い (`terminal.ts`。change `user-plugins` の Decision 5)
- ユーザーのプラグインは信頼するコードとして同じ文脈で動き、隔離しない。Tauri 版では読み込まない (change `user-plugins` の Decision 5)
- 試作 `claude-duet/media-alarm-proto` (2026-12-26): Kotlin のプラグインが `setAlarmClock` で予約し、`:media` のプロセスの受け手が USAGE_ALARM の音とロック画面の上の止める画面を出した。
  実機 (moto g24) で、アプリを閉じて画面を消した状態から時刻どおり鳴り、端末の再起動の後も BOOT_COMPLETED で予約し直して鳴った。予約し直す受け手は `MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED` も受ける。
  画面のプロセスは戻るボタンで落ちることがあり (既知)、鳴らす部分を別のプロセスに置いた
- Android の本体は、change `android-sync-engine` で Rust の QuickJS に移る (画面のページは UI だけ)。裏の同期 (WorkManager) も同じ本体を開く
- PC 版はトレイに常駐する (`claude-duet/tray`)。データのフォルダごとに見えない本体のウィンドウがあり、画面のウィンドウを閉じても残る。複数のデータのフォルダを同時に開ける
- 2026-12-27 の会話で決まったこと: アラームは同じユーザーの端末すべてで鳴る。リマインダーも同期。タイマーは定義だけ同期し、動いているかは端末ごと。Windows のコマンドの実行は外した

## Goals / Non-Goals

**Goals**

- 端末ごとに違うのが自然な小さな設定を、プラグインが端末固有の DB に持てる。持てるものは宣言したものだけで、使っていることが作者にも使う人にも見える
- アプリだけが再起動しても、端末を再起動しても、動いているタイマーが残り、画面がそれを見つけられる
- 鳴らす仕組みを 1 か所にし、後のアラームとリマインダーも同じ口を使える

**Non-Goals**

- プラグインのコードの隔離 (同じ文脈で動く限り、口で断るのは抑止にとどまる)
- Tauri 版でユーザーのプラグインを読み込むこと
- アラーム・リマインダーそのもの (口だけ合わせる)、スヌーズ、mp3 の音、Windows のコマンド
- PC の nomie が動いていない間に鳴らすこと (PC はトレイに常駐する前提。自動起動は backlog)
- 端末の最初のロック解除の前の予約し直し (direct boot。backlog)
- ワークスペースからプラグインを外す操作

## Decisions

### 1. 端末固有の設定は、宣言した固定の鍵と、スキーマに合う小さな値だけ (戻せる)

- プラグインの定義に `.deviceLocal({ running: { schema, reason } })` で鍵を宣言する。鍵は `[a-z][a-z0-9-]*` で 32 文字まで、1 つのプラグインに 16 個まで。`reason` は空でない 200 文字までの文字列 (画面に出す)
- 鍵は固定の名前だけにする。record ごとの鍵 (`timer:<ID>`) を許すと、端末固有の DB が record ごとのデータの置き場になる。record ごとの値が要るなら、1 つの鍵の値を配列 (`[{ id, ... }]`) にし、上限が量を縛る
- 値は宣言したスキーマ (body-schema と同じ `@my/util/json/schema.ts`。body と同じく `jsonObject` は断る) に合う JSON (null を除く)。合わない値の書き込みは失敗する。このスキーマは map と union を書けないので、record ごとの値は `array(object(...))` と `nullable` で書く
- 上限: プラグインごとに、宣言した鍵の値の JSON の UTF-8 の長さの合計が 4096 バイトまで。超える書き込みは何も書かずに `DeviceLocalTooLargeError` で失敗する
- 口は `get(鍵)`・`set(鍵, 値)`・`update(鍵, fn)` (読んで書き換えるまでを 1 つのトランザクションで行う。`fn` は同期の関数に型で限る。中から端末固有の DB を読むと列が止まるため)。値の型は宣言のスキーマから導く。宣言に無い鍵は型エラーで、実行時にも断る
- 読めない値 (宣言を変えてスキーマに合わなくなった値) は、`get` で無いものとして扱う (`keepAll` の `read` と同じ)。開くときに消す (Decision 3)
- 考え直す条件: タイマー・アラーム・通知の有無のほかに、4 KiB に収まらない正当な使い道が出たとき

### 2. 宣言は定義の 1 か所に書き、取り込みの確かめで見せる (ユーザーが判断する点の 8)

- 宣言は `PluginDefinition` に `deviceLocal` (鍵 → `{ schema, reason }`) として載る。型・実行時の検査・画面の一覧は、すべてここから導く
- ユーザーのプラグインの取り込み (ページが core を読み込んで照らす段) で、宣言の一覧を「この端末だけに持つもの」として出してから入れる。取り込み直しで宣言が増えたら、増えた鍵を出す
- manifest には書かない。書くと、manifest と定義の食い違いを照らす検査が要り、manifest の形がプラグインのリポジトリに残る
- 考え直す条件: core を読み込まずに一覧を見せたくなったとき

### 3. 置き場所は端末固有の DB の新しい表 `device_settings` (ユーザーが判断する点の 2・3・6)

- 端末固有の設定は、端末固有の DB の新しい内部の表 `device_settings` (plugin・key・value) に置く。上限の無い `values` の表 (`device_values`) とは表で分けるので、`values` の口から設定を読み書きする道が無い
- db-format の決まりを、端末固有の DB に限って変える: 記録の無い内部の持ち主は、ほかの持ち主に違いが無ければ、開くときに作って記録する (今は作るときだけ)。
  ワークスペース DB と中身の DB の決まりは変えない (ワークスペース DB の内部の表は同期と形式の照合に関わり、中身の DB は捨てて作り直せる)。
  理由: 端末固有の DB は端末の外に出ず、空の表を足しても失うものが無い。これが無いと、表を足すたびに各端末で登録し直しになる
- 中身を使うプラグインの端末の部分は、今までどおり `values` (上限の無い口) も受け取る。中身を使わないプラグイン (`blobRefs` を宣言しない) の端末の部分は、`deviceLocal` だけを受け取る。
  `values`・`refs`・`drop` は型の上で無く、`wants` を返すと型エラーになる (Decision 6 の `.device()` の型)
- 開くとき (端末の部分を作る前) に、1 つのトランザクションで次を消す: 読み込んだプラグインに無いプラグインの行 (`device_settings` と `device_values`)・宣言に無い鍵の行・宣言のスキーマに合わない行。
  ただし今は、登録のプラグインの一覧から外す操作が無いので、読み込んだプラグインに無い行は、プラグインの名前を変えたときくらいしか生じない (ユーザーが判断する点の 3)
- 合計の上限は書き込みのトランザクションの中で、そのプラグインの行を読んで数える (行は 16 個まで)
- 守る仕組み: 表を分けること、定義の型 (中身を使わないプラグインに `values` が無いこと。型のテスト)、口の実行時の検査 (宣言・スキーマ・上限)、内部の表の形式の固定 (`internal-tables.json` に `device_settings` を手で足す)
- 考え直す条件: 他人の作ったプラグインを入れるようになったとき (`values` を record か中身の番号に結びつく小さな値の口に替える)

### 4. eslint の規則は、端末固有の設定を使う箇所に注記を求める (当て方は戻せる。効く範囲はユーザーが判断する点の 7)

- 規則 `nomie/device-local-reason` (nomie の `eslint-rules/device-local-reason.ts`): 識別子かメンバーの `deviceLocal` に対するメンバー呼び出し (`deviceLocal.get(...)`・`ctx.deviceLocal.update(...)`) と、
  `deviceLocal` を別の名前に移す式 (`const x = ctx.deviceLocal`、`{ deviceLocal: x }`、関数の引数に渡す `helper(deviceLocal)`) の、それぞれの使用の行の直前の行に `// device-local: <理由>` (理由は空でない) が無ければエラー (1 つのコメントが覆うのは次の 1 行だけ。1 行に 2 つの使用があれば 1 つのコメントで足りる)。
  同じ名前のまま受け取る分割代入 (`.device(({ deviceLocal }) => ...)`) は、その後の呼び出しで見るので対象にしない
- ユーザーの言葉 (2026-12-28「使用した際にエラーが出るような API にしておき、コメントで注記を必要とする」) どおり、使う箇所ごとに求める。宣言の `reason` は使う人に見せる文、コメントは作者と読む人への文で、役目が違う
- nomie の `eslint.config.ts` で有効にする。効くのは nomie のリポジトリの中 (ビルトインの `clock`・テスト) だけ。手本と自作のプラグインのリポジトリには eslint の設定が無く、nomie の中のビルド (esbuild) も eslint を通さない。
  そこへ入れるのは別の作業として backlog に置く。そこの抑止は Decision 1 の宣言と上限と、Decision 2・5 の見せることが担う
- 識別子の名前で見るので、別の名前に移した後の呼び出しは見逃す (移すことそのものはエラーになる)
- 規則のテストは eslint の RuleTester で書く (注記あり・無し・空の理由・別の行のコメント・別名に移す・同じ名前の分割代入)

### 5. 「この端末だけの設定」の画面 (戻せる)

- ワークスペースの画面の外枠のメニューから開く。プラグインごとに、宣言の鍵・理由・今の値の大きさ (バイト)・合計と上限を出し、鍵ごとに「消す」を置く。
  中身を使うプラグインは、`device_values` の行の数と大きさも出す (消すのは `keepAll` の画面などプラグインの側で)
- 値そのものは出さない。消すと、その鍵は無いものになり、`deviceLocalChanged` が出る
- 読むのは端末の層の新しい口 `deviceLocal.describe()` と `deviceLocal.clear(plugin, key)` (ハンドルの面。プラグインの公開面とは別)

### 6. 鳴らす土台: 端末の部分の `firings` を本体が OS の予約に写す (口の形と各版の鳴らし方は戻せる。Android の予約の保存はユーザーが判断する点の 5・10)

**`.device()` の形**

- `.device(関数)` の関数は `core` だけを受け取り、`actions` と、省略できる `reads` (画面が `watch` の中で呼べる、読むだけの関数)・`wants` (中身を使うプラグインだけ)・`firings`・`settle` を返す。
  端末固有の設定などは、それぞれの関数が呼ばれるたびに引数の context で受け取る: `actions` の関数と `settle` は書ける context (`deviceLocal` の読み書き、中身を使うプラグインでは `values`・`refs`・`drop`)、
  `reads`・`firings`・`wants` は読むだけの context (`deviceLocal.get` だけ。`wants` は `values.get`・`entries`・`refs` も)。context は 1 回の呼び出しの間だけ使え、呼び出しが終わった後に使うと失敗する
  (外側のクロージャに書ける口が無く、取っておいた context でほかの呼び出しの中から書くこともできない)。どの context にも自分の `actions` は無い (列の中から列を待って止まることが無い)
  `.device()` の context と戻り値の型は、`blobRefs` の宣言の有無で変わる (`define()` の型で検査)。型を外して `blobRefs` の無いプラグインが `wants` を返したら、ワークスペースは開き、その端末の部分だけを使わずに (action は失敗する) 本体のコンソールに理由を出す
- 端末の部分は中身の DB の口から出し、端末の層の新しい module (`device/device-host.ts`) に置く。中身の DB を待つのは `refs`・`drop`・`wants` だけで、`deviceLocal`・`actions`・`firings` は中身の DB が開けなくても動く
- 1 つのプラグインの端末の部分の呼び出し (`actions`・`reads`・`wants`・`firings`・`settle`) は、1 本の列に通す (Decision 9)
- `actions` と `reads` の関数は `(context, ...画面から渡す引数)` の形で、画面の側の公開面には context を除いた形で出る
- これらは公開する API の形を変えるので、`apiVersion` を 2 に上げる (ユーザーが判断する点の 9)
- 写しの 1 回 (`peek` から `replace` まで) は、scope ごとに 1 本の列に通し、写しの途中に来たきっかけは、終わった後の 1 回にまとめる (古い一覧が新しい一覧の後に届かないように)。「前に渡した一覧と同じなら渡さない」は、その scope で最後に渡した一覧と比べる

**口**

- `Firing` は `{ id, at, title, body, ring, countdown }`: `id` (プラグインの中で一意。64 文字まで)、`at` (鳴らす時刻。epoch ミリ秒)、`title`・`body` (通知に出す。100・200 文字まで。body は null 可)、
  `ring` (`'alarm'` = 音と止める画面、`'notify'` = 通知だけ)、`countdown` (真なら、鳴るまで残り時間の通知を出す)。1 つのプラグインに 64 件まで (超えたら時刻の近い 64 件を写し、本体のコンソールに出す)
- 本体は、端末の部分を作ったとき・そのプラグインか依存先が `changed` に載ったとき・`deviceLocalChanged` のとき・保存先の口が出来事を知らせたときに、
  `FiringPort.peek(scope)` → `settle(events)` → `FiringPort.ack(scope, events)` → `firings()` → `FiringPort.replace(scope, firings)` の順で行う。前に渡した一覧と同じなら `replace` しない。
  `settle` は出来事があるときだけ呼ぶ。出来事は `settle` が書き終えてから `ack` で消すので、途中で本体が止まっても (Android の裏の同期は 3 分で閉じる) 次に開いたときにもう一度渡る。`settle` は同じ出来事を 2 回受けても同じ結果になるように書く
- scope は (データのフォルダ, ワークスペースのフォルダ, プラグイン)。web はデータのフォルダを 1 つとして扱う
- 出来事は `{ kind, id, at }` (`fired` = 鳴らして止めた、`cancelled` = 通知から止めた、`missed` = 時刻に鳴らせなかった)。`at` は、その出来事の元の予約の時刻。
  端末の部分は `(id, at)` で自分の状態と照らす (同じ `id` で別の `at` の新しい予約を消さない)
- 保存先の口は、`fired`・`cancelled`・`missed` にした `(id, at)` を覚え、`replace` に同じ `(id, at)` が来ても鳴らさない (取り出しと書き換えの間に鳴った予約を、二度鳴らさない)。覚えるのは `at` から 1 日まで
- 保存先の口は、出来事を溜めたら本体に知らせる (本体が動いていれば、すぐに取り出す)。Android では、`:ring` のプロセスが ContentProvider の変更の知らせ (`notifyChange`) を出し、本体の側の JNI がそれを受ける
- 登録を外す (`remove`) ときに、そのワークスペースの scope の予約を消す。端末の層の用意のとき、`FiringPort.retain(dataFolder, folders)` で、そのデータのフォルダの、登録の無いワークスペースのフォルダの予約を消す。開けなかったワークスペースの予約は消さない。
  読み込んでいないプラグインの予約は、そのワークスペースを開いたときに消す
- 鳴らす土台は operation を作らず、ワークスペース DB に書かない
- 「誰の端末で鳴らすか」はプラグインが `firings` で決める (アラームなら自分の作った record だけ)。土台は端末の中だけを見る

**各版**

- Android: Kotlin のプラグイン `client-tauri/plugins/ring` (試作 `plugins/media` の鳴らす部分を移す)。予約はアプリの非公開の場所 (バックアップの外) の小さな SQLite に持ち、
  読み書きは `:ring` のプロセスの ContentProvider を通す (画面・本体・受け手が別のプロセスでも 1 か所で書く)。予約は `setAlarmClock` (`alarm`) と `setExactAndAllowWhileIdle` (`notify`)。
  BOOT_COMPLETED・`MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED`・正確なアラームの許可の変化で、SQLite から予約し直し、残り時間の通知を出し直す。
  本体 (QuickJS) からは JNI で呼ぶ (change `android-sync-engine` の後。それまでは画面の invoke)
- PC (Windows・Linux): Rust の予約 (トレイのプロセスの中の 1 本の thread。データのフォルダごとの scope を持つ)。持つのはメモリだけで、本体が用意のたびに `replace` し直す。
  鳴ると、OS の通知と、音を鳴らす小さな窓 (止めるボタン) を出す。nomie が動いていない間の予約は無い (Non-Goals)。起動したときに時刻を過ぎていたものは `missed`
- web: 本体の Worker の timer。鳴ると、つながっているページに知らせ、ページが音を鳴らして通知を出す (通知の許可はページで求める)。ページが 1 つも無い間は鳴らせない。
  開き直してから操作の無いページでは、ブラウザが音を断ることがある (自動再生の決まり)。そのときは通知だけを出し、画面に「音を鳴らせませんでした」を出す
- どの版も、時刻を 60 秒より過ぎてから気づいた予約は鳴らさずに `missed` にする
- 考え直す条件: PC でも閉じている間に鳴らしたくなったとき (自動起動か、OS の予約に写す)

### 7. タイマーはビルトインのプラグイン `clock` (ユーザーが判断する点の 1)

- client-core の `plugin/builtin/clock/` に置き、ビルトインの一覧に足す。形式の固定 (`format.json`)・収束のテスト (fixture と commands) をビルトインの決まりどおり持つ
- 画面は client-web の UI プラグイン (`src/ui/clock/`)。部品は vueutil の部品を使い、足りないものは vueutil に足す
- 後でアラームを同じプラグインに足す (同じ画面で、時刻の決め方だけが違う)。リマインダーは別のプラグイン (予定の日時が中心で、予定表に育ちうる)
- tag や searchable には載せない (今は要らない)
- 考え直す条件: Tauri でユーザーのプラグインを読めるようになり、ビルトインを減らしたくなったとき (名前が変わるので、移すにはワークスペースの作り直しが要る)

### 8. タイマーの定義は operation で同期する (ユーザーが判断する点の 4)

- テーブル `clockTimers` (id・name・duration_ms・created_by・deleted・最後に名前と長さを書いた operation の lamport と ID)。operation は `addTimer`・`updateTimer`・`removeTimer` (版 1)
- 受信した operation は届いた順に適用する (architecture.md) ので、`updateTimer` は (lamport, ID) が今の値より新しいときだけ書く (tag の `rename` と同じ後勝ち)。
  `removeTimer` は行を消さずに `deleted` を立てる (message と同じ)。消した後に届く `updateTimer` は allow で作った user を読めるので waiting にならず、consumer は何もしない。
  同じ ID の `addTimer` が 2 つあれば、(lamport, ID) の小さい方を残す (message の `post` と同じ先勝ち)。小さい方が後から届いたら、作り直し (`RebuildRequiredError`) で入れ替える。
  作った user は allow が読むので、端末ごとに分かれてはならない。ID は uuidv7 (message と同じ)。表に `addTimer` の lamport と ID の列も持つ
- `durationMs` は 1000 以上 360000000 以下 (100 時間) の整数。`name` は 1〜100 文字
- allow: `updateTimer`・`removeTimer` は、その定義を作った user だけ。定義が未着なら `WaitingError`

### 9. 端末の部分の呼び出しを 1 本の列に通す (戻せる)

- 画面の操作 (`start` など) と `settle` が同じ `runs` を読んで書くので、1 つのプラグインの端末の部分の呼び出しを、プラグインごとの 1 本の列に通す。加えて `update` が読み書きを 1 つのトランザクションにする
- 列に通すのは本体の側。`firings` の中から自分の `actions` を呼ぶと止まるので、型の上で `firings` の context に `actions` を渡さない
- 手元から消す口 (`drop`) は、消す中身を取り寄せの要る一覧 (`wanted`) から先に外し、取っている途中なら止めてから消す (今の「消した中身を取り直さない」を保つ)。
  外すときは、そのプラグインの最後に成功した `wants` の写しからも同じ中身を外す (進行中の読み直しが古い写しで `wanted` に戻さないように)。そのプラグインの `wants` の呼び直しは、今の呼び出しが列を出た後に行う (`keepAll` の `evict` が `drop` を待つので、列の中で `wants` を待つと止まる)。呼び直した `wants` は、プラグインが「取らない」を書いた後なので消した中身を含まない
- 端末固有の設定の書き込みは、値が変わらなければ `deviceLocalChanged` を出さない (書く → 知らせ → 写し直し → 書く、が回らないように)

### 10. 動いているタイマーは、その端末の `deviceLocal` の鍵 `runs` に置く (戻せる)

- 値は `[{ id, endsAt, pausedRemainingMs, missedAt }]` (後の 3 つは nullable の整数で、どれか 1 つだけが値を持つ。スキーマが union を書けないため。持つ数は口が検査する)。1 つの定義に 1 つの走り。長さと名前は定義から読む (走りには写さない)
- 端末の部分の `actions`: `start(id)`・`pause(id)`・`resume(id)`・`stop(id)`・`dismiss(id)`。`reads`: `runs()` (画面が `watch` で読む)。`start` は `endsAt = 今 + durationMs`
- `firings`: `endsAt` を持つ走りごとに、`{ id, at: endsAt, title: 定義の名前, body: null, ring: 'alarm', countdown: true }`。定義が無いもの (ほかの端末で消された) は鳴らさない
- `settle`: `fired`・`cancelled` の `(id, at)` が今の走りの `endsAt` と等しければ、その走りを消す。`missed` なら `{ missedAt }` に替え、画面が「hh:mm に終わりました」と出す (`dismiss` か、次の `start` で消える)
- 定義が消えた走りは、`firings` では鳴らさず、`reads` の `runs()` でも返さない (画面に出ない)。`runs` の値からは、次の action か `settle` のときに消す (`firings` と `reads` は書けない)
- 時刻は端末の壁時計 (`Date.now()`)。Android の `setAlarmClock` も壁時計で鳴るので、時計を直すとタイマーの終わる時刻も動く (`TIME_SET` で予約し直すのは、新しい時計での `endsAt`)
- 走りを同期しないので、ほかの端末からは見えず、止められない (2026-12-27 の決まり)

### 11. Android の残り時間の通知 (戻せる)

- `countdown` の予約は、予約したときに、消えない通知 (ongoing) を出す。Android の Chronometer の逆算 (`setUsesChronometer`・`setChronometerCountDown`・`setWhen(at)`) で、アプリが動いていなくても残り時間が進む
- 通知に「止める」を置く。押すと予約を消し、`cancelled` を溜める (本体がいなくても止まる)
- 鳴ったら、残り時間の通知を消し、止める画面と鳴っている通知に替える
- 通知の許可 (Android 13 以降) は、タイマーを初めて始めるときに画面から求める。許されなくても鳴る (通知の欄に出ないだけ)

### 12. 画面は端末固有の設定を `watch` で追う (戻せる。change-notification を変える)

- 端末の部分の `reads` (読むだけの関数) を、画面の側 (`terminal-channel/connect.ts`) の `watch` の追跡用の面に `device` として出す。本体の側 (plugin-runtime) の `watch` には出さない (plugin-runtime は端末の部分より先に作るので、逆向きの依存になる)。
  画面の側は、本体から境を越えて届く `deviceLocalChanged` を購読する。書く関数 (`actions`) は出さない (`watch` の読む関数の中で書くと、書く → 知らせ → 読み直し → 書く、が繰り返すため。change-notification の「追跡用の面に書く関数が無い」を保つ)
- `reads` は端末固有の設定と `core` を読めるが、`deviceLocal` の書き込みは型の上で渡さない
- `watch` の中で `device` の関数を呼んだら、そのプラグインの `deviceLocalChanged` と、そのプラグインと依存先の `changed` で読み直す。実行中に来たら、`changed` と同じく結果を捨てて読み直す
- 本体は、端末固有の設定を書いたら (`set`・`update`・画面の「消す」・開くときに消したとき) `deviceLocalChanged { plugin }` を出す
- 残り時間の表示は画面が `endsAt` から自分の時計で数える (本体に毎秒聞かない)

## Risks / Trade-offs

- **抑止にとどまる**: プラグインは同じ文脈で動くので、別の場所 (localStorage など) に書くことは止められない。eslint もプラグインの作者が回すときだけ効く。
  中身を使うプラグインには上限の無い `values` が残る (ユーザーが判断する点の 2)
- **外したら消す、は今は働かない** (ユーザーが判断する点の 3)
- **4 KiB の表**: タイマーの走りは、スキーマがキーの省略を許さないので 1 件 110 バイトほど (ID が uuidv7 のとき) で、同時に動かせるのは 37 件ほど。超えると `start` が失敗し、画面は「同時に動かせるタイマーの数を超えました」と出す。アラームの「この端末では鳴らさない」のような record ごとの設定を同じ形で持つと、上限が先に効く
- **Android の予約の写しは暗号化しない** (ユーザーが判断する点の 5)
- **lint は nomie の中だけ** (ユーザーが判断する点の 7)
- **鳴らす予約は、本体が `replace` したときの姿**: 本体が開いていない間に、ほかの端末でタイマーの定義を消しても、Android の予約は残って鳴る (裏の同期が本体を開いたときに消える)
- **web は開いている間だけ、PC はトレイに常駐している間だけ**鳴る
- **壁時計**: 時計を大きく直すと、タイマーの終わる時刻も動く

## 確かめていない前提

- **Android: QuickJS の本体から JNI で `:ring` のプロセスの ContentProvider に書けること** (いちばん自信が無い)。試作では画面の WebView の invoke から同じプロセスの SharedPreferences に書いていた。
  逆の向き (`:ring` の `notifyChange` を本体の側で受けて QuickJS に届けること) も確かめていない。届かなくても、次に開いたときの `peek` で拾える。
  確かめ方: change `android-sync-engine` の本体で、ContentProvider を呼ぶ JNI を 1 つ足し、moto g24 でアプリを閉じた状態の裏の同期から予約を書き換え、通知から止めたことが開いている本体に届くかを見る (tasks の 0.1)
- Android: アプリの更新 (`MY_PACKAGE_REPLACED`) の後に予約が残るか消えるか (消える前提で予約し直す)。残り時間の通知の Chronometer の逆算がロック画面で進むこと
- PC: トレイのプロセスの中の Rust の thread で鳴らし、本体のウィンドウや閉じた画面のウィンドウに頼らずに止める窓を出せること (WebView2 と WebKitGTK)
- web: 本体の Worker の timer が、ページが裏のタブにある間も間引かれすぎないこと。開き直してから操作の無いページで音を鳴らせるか (自動再生の決まり)
- この change が乗る枝 (トレイ・QuickJS の本体・アラームの試作) は、どれもまだこの枝に入っていない。入れる順は tasks の 0.0
- eslint の RuleTester が、nomie の `eslint.config.ts` の形 (flat config・TypeScript の parser) で動くこと
