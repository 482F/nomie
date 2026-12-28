# Review

## 結論

ユーザーの判断が要る。タイマーを置く「ユーザーのプラグイン」は、Tauri 版 (Windows・Android) では今は読み込まれない。そのため、この change の Android と PC の鳴らす部分は、タイマーからは使えない。戻せないプラグインの名前 (判断する点の 3) は、この前提の上に決めることになる。
ほかに、architecture.md の確定した判断 (選んだ中身だけを置くプラグインは端末の部分を自分で書く) と、生の `values` を外すことが食い違う。鳴らす出来事の対応づけと `runs` の書き換えには、並行の穴もある。

## 指摘

### タイマー (`f482.clock`) はユーザーのプラグインなので、Tauri 版 (Windows・Android) では読み込まれず、鳴らす土台の Android と PC の部分を使えない

- 根拠: `client-web/src/user-plugins/enabled.ts:13-19` (`userPluginsEnabled` は `!isTauri() && ...`)。`openspec/changes/user-plugins/design.md` Decision 5 「Tauri 版 (`isTauri()`) では、写しの置き場所を持たず (null)、写しを読まない」。`document/backlog.md:611-612` 「今の Tauri 版は写しを読まず」。
  Android の本体は change `android-sync-engine` (`b/nomie-android-sync-engine/claude-duet/background-sync-core`、実装済みで未マージ) で QuickJS の iife の bundle になる。その polyfill の `Blob` は空のクラスで、ユーザーのプラグインの読み込み (`user-plugin/load.ts` の blob: の module の `import()` と書き換え) をする道が無い。
  design と tasks は、この前提に触れていない (Decision 6・7、tasks の 3.3〜3.5・4.4)
- 確かさ: 確かめた (Tauri で読まないこと)。QuickJS で読み込めないことはコードからの推測
- 放置した場合: 3.4・3.5 の moto g24 での確かめも、Windows で鳴らすことも、タイマーではできない。後でタイマーをビルトインに移すと、`f482.clock` の名前とテーブル名 `f482__timers` (operation と DB に残る) が無駄になる。Tauri でユーザーのプラグインを読み込む仕組み (置き場所・CSP・QuickJS での読み込み) が先に要る。これは、この change の規模を超える前提になる

### 生の `values` を外すと、architecture.md の「選んだものだけ置くプラグインは自分で書く」が成り立たなくなる

- 根拠: `document/architecture.md:556-559` 「すべて置くプラグインは共通の部品 `keepAll()` を使い…、選んだものだけ置くもの (git など) は自分で書く」。`test/src/helper/blob-plugin.ts:124-146` の `repository` は、record ごとの鍵 (`values.set(new Map([[id, true]]))`、`values.entries('')`) で選択を持つ自前の端末の部分で、`blob-sync.spec.ts` と `workspace-blobs.spec.ts` などが使う。
  design の Decision 1 は鍵を固定の名前・16 個・合計 4 KiB に限り、Decision 3 は `values` を `keepAll` 専用の内部の口にする。git のように数千の選択を持つプラグインは、どちらの口でも書けなくなる。tasks の 1.4 は「blob-sync の既存のテスト」で確かめると書くが、その helper はこの変更でコンパイルできなくなる
- 確かさ: 確かめた
- 放置した場合: 確定した判断と食い違ったまま実装され、helper を直すときに「選んだものだけ置く」という道が黙って消える。残すなら第 3 の内部の口が要り、消すなら architecture.md の判断を書き直す。どちらもユーザーの判断になる

### `keepAll` が内部の口を受け取る仕組みが無く、書かれた守り (import の lint) は効く先が無い

- 根拠: 今の `keepAll()` は `DeviceContext` (`refs`・`values`・`drop`) を受け取る関数を返し、`.device(keepAll())` で渡される (`plugin/device/keep-all.ts:34-41`)。`values` は、`workspace-blobs.ts:272-291` がプラグインごとに作る値で、import する module ではない。
  design は「`keepAll` は内部の口から受け取る」「内部の口を import できる場所を eslint で絞る」と書くが、`DeviceContext` から外した口を `.device()` 経由で `keepAll` だけに渡す方法を書いていない (印で見分ける、隠したプロパティで渡す、など)。どの方法も、同じ文脈で動くユーザーのプラグインから届く。
  また、`.device()` は関数を 1 つしか取らないので、`keepAll` を使うプラグインは `deviceLocal`・`firings` を足せない (包むには内部の口が要る)
- 確かさ: 確かめた (今のコードの形)。どの仕組みを選んでも届くことは推測
- 放置した場合: 実装で「design に書いていない判断」(作業の方針で止める条件) が出る。守る仕組みとして書いた lint は、何も落とさない

### 端末の部分 (actions と、新しい `firings`) が中身の DB の口の中にあり、中身の DB が開けないと止まる

- 根拠: `blob/workspace-blobs.ts` の `callDevice` は `await ready()` (中身の DB を待ち、開けなければ `BlobsUnavailableError`) の後で action を呼ぶ。`refresh` は `store === undefined` のときに何もせずに戻る。`workspace.ts:259` 「開けなくても、`blobs` の口だけが失敗する」。
  design は `firings` を「`wants` と同じ時機」に呼ぶと書くが、端末の部分を中身の DB から切り離すことを Impact にも tasks にも書いていない
- 確かさ: 確かめた (コード)。タイマーへの影響はそこから導いた
- 放置した場合: 中身の DB が開けない間と、捨てて作り直す (`discard`) 間は、中身を使わないタイマーでも、始める・止めるが失敗し、予約も写されない。鳴らす土台が、関係の無い DB の状態に縛られる

### 鳴らした出来事を `id` だけで対応づけ、取り出すのが「何かが変わったとき」だけなので、新しい走りを消すか、二重に鳴らしうる

- 根拠: design の Decision 6 は、出来事を `drain` するのを `firings` を呼ぶ前だけにしている (本体の側からは変化のときにしか呼ばない。口から本体へ「出来事がある」と知らせる道が無い)。Decision 9 は `settle` で `fired`・`cancelled` の走りを消し、走りは定義の ID ごとに 1 つ (Firing の `id` = タイマーの ID) とする。出来事の形 (`at` を持つか) は書かれていない。
  例: PC で 10:00 に鳴って止める → `fired(id)` が口に溜まる → 10:01 に同じタイマーを始める (`runs[id]` を書く) → その変化で refresh が走り、`drain` が `fired(id)` を返す → `settle` が始めたばかりの走りを消し、予約も消える。
  逆に、`drain` から `replace` までの間に口が鳴らすと、`replace` に同じ `(id, at)` が 60 秒以内の過去の時刻で届く。spec の「60 秒より過ぎてから気づいた予約は鳴らさない」によれば、もう一度鳴る (Android は別のプロセスの間の受け渡しなので、その間は短くない)
- 確かさ: 推測 (出来事と予約の同一性が design に無いことから導いた)
- 放置した場合: 始めたタイマーが黙って鳴らない。止めたアラームがもう一度鳴る。出来事に `at` を持たせて `settle` と口の両方で `(id, at)` を照らすか、口が出来事を溜めたらすぐ本体に返すか、を決める必要がある

### `runs` は 1 つの鍵の値をまるごと書き換えるが、読んでから書くまでが不可分でなく、action と `settle` が並ぶと片方の書き込みが消える

- 根拠: `local-db.ts` は文ごとに列に通すが、`get` と `set` は別の `run`。`callDevice` は refresh の列 (`refreshing`) と並ばずに action を呼ぶ (`workspace-blobs.ts`)。design の `deviceLocal` は `get`・`set` だけで、まとめて書き換える口 (`update(key, fn)` など) も、端末の部分の呼び出しの直列化も書いていない。
  Decision 9 では、`start`・`pause`・`stop`・`settle`・(定義が消えた走りの片付け) が、同じ `runs` の表を読んで書く
- 確かさ: 確かめた (直列化が無いこと)。値が消えることは推測
- 放置した場合: 画面の操作と `settle` が重なると、始めたタイマーが消えるか、止めたタイマーが生き返って鳴る。テストでは node:sqlite が同期的なので、`SQL_YIELD=1` でも起きにくく、見つけにくい

### 「プラグインを外したら消す」は、今の作りでは起きない

- 根拠: 登録のプラグインの名前の一覧は足すだけ (`terminal.ts:566` で `row.plugins` にビルトインを足して書き戻す)。`openspec/changes/user-plugins/design.md` Decision 5 は「一度登録に足すと、選択から外しても名前は消えない」「外す操作は無い」とし、写しを消すと、その登録は「入っていないプラグイン」で開けなくなる。
  design の Decision 3 は「登録のプラグインの一覧から消すか、写しを消す」と次に開いたときに消える、と書く。spec の device-local の「プラグインを外す」と firing の「プラグインを外す」のシナリオは、一覧から外す道が無い前提に立っている
- 確かさ: 確かめた
- 放置した場合: 2026-12-28 にユーザーが同意した守りの「外したら消す」は、実際には働かない。実際に消えるのは、宣言の鍵を減らしたときと、スキーマが変わったときだけ。シナリオは、テストの helper で登録の行を書き換えないと書けない

### PC では、データのフォルダごとの本体が 1 つの Rust の予約を共有するので、`retain` がほかのフォルダの予約を消す

- 根拠: `client-tauri/src-tauri/src/data_folder.rs:1-3` は、データのフォルダごとに本体のウィンドウ (`host-N`) を作る。design の Decision 6 では、PC の予約はトレイのプロセスの中の 1 本の thread で、端末の層の用意のときに `FiringPort.retain(scopes)` が「登録の無いフォルダと読み込んでいないプラグインの予約を消す」。scope は (ワークスペースのフォルダ, プラグイン) で、データのフォルダを含まない。
  同じく、開けなかったワークスペース (形式の変化など) のプラグインが「読み込んでいない」に入るかも書かれていない
- 確かさ: 推測 (PC で複数のデータのフォルダを開けることは確かめた。retain の範囲は design の文から読んだ)
- 放置した場合: 2 つ目のデータのフォルダを開くと、1 つ目のタイマーが鳴らなくなる。アプリの更新で形式の変化が出たワークスペースのタイマーも、黙って消える

### eslint の規則が、ユーザーの言った「使用した際にエラー」から変わっていて、`reason` と同じことを 2 か所に書かせる

- 根拠: proposal の Why に引いたユーザーの言葉は「使うと eslint でエラーになる API にし、コメントでの注記を求めて」。Decision 4 は、読み書き (`get`・`set`) の箇所には求めず、宣言の箇所だけにした。これは「戻せる判断」の一覧に置かれ、ユーザーが判断する点に無い。
  加えて、Decision 1 で宣言の `reason` (空でない、画面に出す) を `define()` が検査する。こちらは esbuild のビルドでも効く。`// device-local: <理由>` のコメントは同じ理由の 2 つ目の写しになり、食い違っても気づけない。作業の方針の「同じ定義を 2 箇所に書くことを避ける」(Decision 2 で manifest を退けた理由と同じ) に当たる
- 確かさ: 確かめた (design と proposal の文)
- 放置した場合: ユーザーは、自分の言った形 (使う箇所で注記を求める) で抑止されていると思って承認する。実際に効くのは `reason` のほうで、lint は重ねた写しになる

### 生の `values` を外すのは公開する API の型の変更なのに、`apiVersion` をどうするかが決まっていない

- 根拠: `client-core/src/plugin-api.ts:5` 「名前を消すか型を変えたら、manifest の `apiVersion` を上げる」。`user-plugin/manifest.ts:106` は `apiVersion !== pluginApiVersion` で読み込みを断る。design は「`apiVersion` の意味の上では非互換」と書くだけで、上げるかどうかを決めていない
- 確かさ: 確かめた
- 放置した場合: 上げなければ、決まりが黙って破られる。上げれば、入れてあるプラグイン (手本のブックマークなど) が読み込めなくなり、それを足したワークスペースは取り込み直すまで開けない (user-plugins の Decision 5)

### Android の予約の時刻の扱いと、予約し直す時機が試作より狭い

- 根拠: design の Risks は「OS の予約は実時間で鳴る」と書く。しかし `setAlarmClock` は RTC (壁時計) の時刻で予約し、Chronometer の `setWhen(at)` も壁時計に従う。
  試作の `RescheduleReceiver` (`b/nomie-media-alarm-proto/...:client-tauri/plugins/media/android/src/main/AndroidManifest.xml`) は `BOOT_COMPLETED` に加えて `MY_PACKAGE_REPLACED`・`TIME_SET`・`TIMEZONE_CHANGED` でも予約し直す。firing の spec は、端末の再起動と正確なアラームの許可の変化だけを挙げる
- 確かさ: 試作の受け手の一覧は確かめた。`setAlarmClock` が壁時計に従うことと、アプリの更新で予約が消えることは推測
- 放置した場合: spec どおりに実装すると、アプリを更新した後にタイマーが鳴らない。時計を直すと、タイマーの長さそのものが変わる (「見え方だけが変わる」と書かれている)

### `blobRefs` の検査が `define()` の時点から、ワークスペースを開いた後に移る

- 根拠: 今は `plugin/definer/index.ts:516-518` が、`blobRefs` を宣言しない `.device()` を `define()` で断る (spec の plugin の「中身を使わないプラグイン」)。新しい spec は「`wants` を返す端末の部分を書く…読み込みは失敗する」で、`wants` を返すかは端末の部分の関数を呼ばないと分からない。その関数は `createWorkspaceBlobs` (開いた後) で呼ばれる
- 確かさ: 確かめた (今の呼ぶ場所)。移ることは spec の文からの推測
- 放置した場合: 取り込みの確かめや `define()` で見つかっていた誤りが、ワークスペースを開く時点の失敗になる。型で `wants` と `blobRefs` を結ぶか、宣言の段で分ける (`.device()` と別の口にする) 必要がある

### tasks が、戻せない判断の乗る前提を先に確かめていない

- 根拠: いちばん自信の無い前提 (JNI から `:ring` の ContentProvider に書けること) を確かめるのは、最後に近い 3.5。ユーザーのプラグインを Tauri で読む前提 (最初の指摘) は、tasks に無い。
  一方で、戻せない判断 (プラグインの名前 `f482.clock`・operation の形・Android の平文の予約の DB) は、4.1 と 3.4 で先に形になる
- 確かさ: 確かめた (tasks.md)
- 放置した場合: 前提が崩れたとき (タイマーをビルトインにする、Android の予約の置き場所を変える) に、名前とテーブルがログに残ったあとで作り直すことになる

## ユーザーが判断すべきなのに、design に載っていない点

- タイマーを Windows・Android で使うには、Tauri でユーザーのプラグインを読み込む仕組みが先に要る。それを待つか、タイマーを nomie のビルトインにするか (名前とテーブル名が変わり、戻せない)
- 「選んだ中身だけを置く」プラグイン (git など) を、生の `values` を外した後にどう書けるようにするか。architecture.md の判断を残すか、書き直すか
- eslint の規則を、使う箇所ではなく宣言の箇所だけにすること。また、それが `reason` の検査と重なること (ユーザーの言葉からの変更)
- `apiVersion` を上げるか (上げると、入れてあるプラグインを取り込み直すまで、それを足したワークスペースが開けない)
- 「プラグインを外したら消す」が今は働かない (外す操作が無い) こと。同意をもらった守りの 1 つが、実際には働かない
- タイマーの残り時間を壁時計で数えること (時計を直すと、タイマーの長さが変わる)

## 確かめられなかったこと

- QuickJS の本体から JNI で別のプロセスの ContentProvider を呼べるか、Chronometer の逆算がロック画面で進むか、Worker の timer が裏のタブで間引かれないか、tauri の PC の Rust の thread から止める窓を出せるか (design が「確かめていない前提」に挙げたもの。実機と実行環境が要る)
- eslint の RuleTester が nomie の flat config で動くか (走らせていない)
- `setAlarmClock` が壁時計に従うことと、アプリの更新で予約が消えることの、moto g24 での振る舞い
- 手本のリポジトリ `nomie-plugin-sample` は作業ディレクトリに無く、その eslint の設定は読めていない
