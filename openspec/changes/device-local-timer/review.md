# Review

## 結論

直してから進める。`blobChoices` (Decision 13) は、architecture.md の「選んだものだけ置くもの (git など) は自分で書く」の、record を選ぶと後から増えた中身も取る形を書けなくし、そのことが判断する点の 2 にも blob-sync の差分にも無い。spec の「物理的に消すときに選択も消す」は `drop` にも当たり、`keepAll` の「取らない」を消して取り直させうる。
また、この change は nomie の外 (`482f/nomie-plugins`) にあり、まだ作っていない change の後にしか作れないタイマーの capability と、それを名指しするシナリオを含むので、nomie の中では確かめられず、archive できない。

## 指摘

### `blobChoices` では、record を選んで、後からその record に増えた中身も取る形が書けない

- 根拠:
  - `document/architecture.md:557` は「選んだものだけ置くもの (git など) は自分で書く」とする。今の手本 `test/src/helper/blob-plugin.ts:124-147` (`testRepository`) は、端末固有の値に record の ID を持ち、`wants` のたびにその record の今の中身を返す。だから、選んだ record に後から中身が増えても (ほかの端末の `save`)、何も書かずに取られる
  - design の Decision 13 は、これを「record の中身の番号ごとに選択を書く」に替える。`blobChoices.set` は書ける context (`actions`・`settle`) にしか無く、`wants`・`reads`・`firings` は読むだけ (Decision 6)。同期で届いた中身には、書く機会が無い。ユーザーが次に操作するまで取られない
  - Decision 1 の逃げ道 (選んだ record の ID を `deviceLocal` の配列に持つ) は 4 KiB に縛られ、uuidv7 の ID で 100 件ほど。design はこの形を `repository` に勧めていない
  - `openspec/specs/blob-sync/spec.md:68-71` の「選んだものだけ」(「端末固有の値に書いた record の中身だけを `wants` で返す」) は、この change の差分に無い (specs/ に blob-sync が無い)。tasks 5.4 も architecture.md:557 を直す項目を挙げていない
- 確かさ: 確かめた (コードと文書。git のようなプラグインはまだ無い)
- 放置した場合: 後で git のような「選んだものだけ置く」プラグインを作るときに、選んだ record の新しい中身が取られないか、4 KiB の配列で件数が頭打ちになるかのどちらかになる。ユーザーは判断する点の 2 を「`keepAll` の件数の問題」として読み、record を選ぶ形を失うことを知らずに承認する

### 「物理的に消すとき選択も消す」が `drop` にも当たり、「取らない」が消えて取り直される

- 根拠: device-local の差分「上限の無い置き場を渡さない」は「中身を手元から物理的に消すとき、すべてのプラグインのその番号の選択も消す」とだけ書く。design の Decision 13 は括弧で「使う record が無い状態が 7 日続いたとき」に限るが、spec には無い。
  今のコードで手元から中身を消すのは 2 か所: 7 日の片付け (`client-core/src/blob/workspace-blobs.ts:396-404` の `removeExpired`) と、`drop` (`:408-422` の `current.remove`)。`keepAll` の `evict` は「取らない」を書いてから `drop` を呼ぶ (`client-core/src/plugin/device/keep-all.ts:117-120`)。
  spec どおり `drop` の消去でも選択を消すと、書いたばかりの `skip` が消え、取り方が `unmetered` なら次の `wants` (Decision 9 で列の外で呼び直す) がその中身を返して取り直す
- 確かさ: 確かめた (spec の文とコード。spec どおりに作ったときの振る舞いは推論)
- 放置した場合: 「消した中身を取り直さない」(今の `drop` が守る性質) が、実装者が spec を読んだ形によって破れる。spec に「7 日の片付けのときだけ (`drop` では消さない)」と書き、`keepAll` の evict の後に取り直さないシナリオを置く

### `blobChoices.set` の「使っているか」の確かめと書き込みの順が決まっておらず、片付けと逆の順で待ち合いうる

- 根拠: 確かめは `blob_refs` を読む (`client-core/src/blob/blob-references.ts` はどの読み取りも `pluginRuntime.inSequence` の中)。書くのは端末固有の DB で、`LocalDb.run` は 1 本の列で「処理の中から `run` を呼ぶと止まる」(`client-core/src/local-db.ts`)。
  Decision 13 の片付けは、7 日の片付け (`references.confirmUnused` の中、つまり `inSequence` の中) から端末固有の DB の選択を消す。`set` が確かめと書き込みを不可分にしようとして `LocalDb.run` の中から `inSequence` を待つと、片付けと逆の順で 2 つの列を取り、止まる。不可分にしなければ、確かめの後・書く前に片付けが走り、消えた中身の選択が残る
- 確かさ: 推測 (コードはまだ無い。今の 2 つの列の作りからの推論)
- 放置した場合: `SQL_YIELD=1` でもまれにしか出ない止まり方か、片付けで消えない行が入る。design に「`inSequence` → `LocalDb` の順だけを使う」か「不可分にしない (残った行は害が無い)」のどちらかを書く

### タイマー (`clock-timer`) と、それを名指しするシナリオが、nomie の中で確かめられず、この change を archive できない

- 根拠:
  - Decision 7 は `f482.clock` を `482f/nomie-plugins` に置き、「Tauri でユーザーのプラグインを読む change」(まだ無い。tasks 4.0 で作る) の後に作るとする。その capability `clock-timer` の spec は nomie の change の中にある
  - change-notification の差分のシナリオ (「追跡用の面に書く関数が無い」「端末の部分の読む関数で取り直す」「関わりの無い端末固有の設定」「実行中に端末固有の設定が変わる」) と、firing の「ほかのデータのフォルダ」は `f482.clock` かタイマーを名指しする。nomie の test は `482f/nomie-plugins` を読まない (Decision 7 自身が「nomie の中のテスト用のプラグインで確かめる」とする)
  - tasks の末尾は「archive は change `user-plugins` の後」だけで、4.x が終わるまで閉じられないことに触れていない
- 確かさ: 確かめた (文書。`client-web/src/user-plugins/enabled.ts:14-19` で Tauri ではユーザーのプラグインを読まないこと)
- 放置した場合: 端末固有の設定・`apiVersion` 2・鳴らす土台が実装されて動いても、`openspec/specs/` に入らないまま、別の 2 つの change を待つ。または、作っていないタイマーの spec が archive される。
  タイマーを別の change に分け、nomie のシナリオはテスト用のプラグインの名前で書く

### Android の確かめ (0.1・3.4) に使う「テスト用のプラグイン」を、Android の本体に入れる道が無い

- 根拠: tasks 0.1 は「QuickJS の本体から、テスト用のプラグインで」確かめるとする。QuickJS の本体はビルトインを 1 つの iife にまとめて crate に埋め込む (`b/nomie-android-sync-engine/claude-duet/background-sync-core` の `client-web/vite.engine.config.ts`・`client-web/src/host-side/engine-host.ts`)。Tauri はユーザーのプラグインを読まない。
  テスト用のプラグインを入れる版 (確かめのための bundle かビルド) は design にも tasks にも無い。登録のプラグインの名前は足すだけで外せない (design の Context) ので、確かめに使ったワークスペースは、そのプラグインの無い版では `missingPlugins` で開かない (`client-core/src/terminal.ts:571-573`)
- 確かさ: 確かめた (枝のコードと今のコード)
- 放置した場合: いちばん自信の無い前提 (0.1) を確かめる段で、design に無い判断 (確かめ用の bundle を作るか、プラグインを通さずに `FiringPort` を直接叩くか) を要する。0.1 の目的 (JNI で ContentProvider を書けるか) はプラグインを通さなくても確かめられるので、そう書けば足りる

### 鳴らす土台の Android・PC の実装 (3.3〜3.5) を、Tauri で使うプラグインが無いうちに作る

- 根拠: この change の後も Tauri はユーザーのプラグインを読まず、タイマーはユーザーのプラグインなので、Android と PC で `firings` を返すものはビルトインにもユーザーのプラグインにも無い (ビルトインは tag・message・user と索引だけ。`client-core/src/plugin/builtin/`)。
  3.5 は change `android-sync-engine` (未合流) の後、4.0 の change は未作成。design の「確かめていない前提」は、Tauri (特に QuickJS) でユーザーのプラグインを読めることも未確認とする。その change で QuickJS の本体の作り (プラグインをどこで読み込むか) が変われば、3.5 の JNI の道を作り直すことになる
- 確かさ: 確かめた (使うものが無いこと)。作り直しになるかは推測
- 放置した場合: 実機の確かめがテスト用のプラグインだけで終わり、本物の使い手が来たときに前提がもう一度崩れうる。3.3〜3.5 を「Tauri でユーザーのプラグインを読む」change の後か、その change に寄せる案を、ユーザーに示す価値がある (2026-12-28「順序が問題なら後回しにして良いです」)

### `blobChoices.set` を 1 件ずつにすると、`keepAll` の `fetch`・`evict` が件数だけの往復になり、途中で失敗すると一部だけ書かれる

- 根拠: 今の `values.set` は Map でまとめて 1 つのトランザクションに書く (`client-core/src/blob/device-values.ts:47-64`。`keepAll` の `setOverrides` が使う)。Decision 13 の口は `set(番号, 値)` で、書くたびに使っているかを確かめる。
  `evict(blobs)` の `blobs` に、画面が持っている間にほかの端末で record が消えた中身が 1 つでも入ると、そこで失敗し、前の分の `skip` だけが書かれて `drop` は呼ばれない。`undefined` で消すとき (`cancel`) も確かめるのかは書かれていない (確かめるなら、使う record の無くなった中身の「取る」を外せない)
- 確かさ: 確かめた (今の口と design の口の形)。遅さは測っていない
- 放置した場合: 遅い端末で、数百件の `evict` が件数だけのトランザクションと知らせを生む。まとめて書く形 (Map か配列) と、使っていない番号を飛ばすか全体を断るかを決める

### `device_settings` だけの例外は、backlog が既に予定する次の内部の表 (下書き) にまた例外を要する

- 根拠: Decision 3 の理由は「これが無いと、表を足すたびに各端末で登録し直しになる」だが、規則は `device_settings` 1 つに限る。`document/backlog.md:76-77` は、後から端末固有の DB に足す表 (note の下書き) を挙げ、「『記録が無ければ空で作ってよい』内部の持ち主を一覧で許す」案を並べている。
  design はこの backlog の項目に触れず、tasks 5.4 もこの項目を直すと書いていない
- 確かさ: 確かめた (文書)
- 放置した場合: 下書きの表を足すときに、db-format の spec・architecture.md・`reconcileFormats` に 2 つ目の名指しの例外が入る (1 つの判断が持ち主の数だけ広がる)。今回を一覧の形 (`internal-tables.ts` の持ち主に印) にするか、1 つに限る理由を書き、backlog の項目を直す

### lint の規則のシナリオが、Decision 6 の形と合わず、抜け道の 1 つが決まっていない

- 根拠: device-local の差分のシナリオ「同じ名前の分割代入」は `.device(({ deviceLocal }) => ...)` だが、Decision 6 では `.device` の関数は `core` だけを受け取り、`deviceLocal` は `actions` などの各関数の第 1 引数 (`start: ({ deviceLocal }, id) => ...`) で来る。実際に書かれる形がシナリオに無い。
  また `const { get } = ctx.deviceLocal` (メンバーを取り出す分割代入) が「`deviceLocal` を別の名前に移す式」に入るかが書かれていない。入らなければ、その後の `get('runs')` は識別子の名前で見つからない
- 確かさ: 確かめた (spec と design の文)。規則はまだ無い
- 放置した場合: 規則のテストが、使われない形だけを固定する。シナリオを関数の引数の分割代入にし、メンバーの分割代入を対象にするかを決める

### Android の ContentProvider を外のアプリから使えないことを、書いておらず固定もしない

- 根拠: Decision 6 は予約を `:ring` の ContentProvider で読み書きするとするが、`exported="false"` (か権限) を書いていない。試作の受け手と画面はすべて `exported="false"` (`b/nomie-media-alarm-proto/claude-duet/media-alarm-proto` の `client-tauri/plugins/media/android/src/main/AndroidManifest.xml`)。
  `test/src/client-tauri/config.spec.ts` はバックアップの除外を固定しているが、manifest の provider は対象外
- 確かさ: 確かめた (文書と試作)。公開されるかは実装しだい
- 放置した場合: 公開すると、ほかのアプリがタイマーの名前を読み、予約を書ける。design に 1 行書き、config.spec に足す

## ユーザーが判断すべきなのに、design に載っていない点

- `blobChoices` に替えると、record を選んで後から増えた中身も取る形 (architecture.md の「git など」) を失うこと (上の 1 つ目)。採るなら、record ごとに選ぶプラグインは `deviceLocal` の配列 (4 KiB で 100 件ほど) に置くか、別の限った口を足すかを決める
- `apiVersion` を 2 に上げると、取り込み直すまで: 入れてある版 1 の写しはプラグインの一覧に出なくなり (`client-core/src/user-plugin/shelf.ts:216-246` が manifest を読めない写しを出さない)、それを登録に含むワークスペースは `missingPlugins` で開かない。判断する点の 8 は「取り込み直し」だけを書く
- 鳴らす土台の Android・PC の実装を、使うプラグインが Tauri に無いうちに作るか (上の指摘)

## 確かめられなかったこと

- `482f/nomie-plugins` (作っている音楽のプラグインを含む) が `.device` や `keepAll` を使っているか (リポジトリを見ていない)
- web で、裏のタブの本体の Worker の timer がどれだけ遅れるか。遅れが 60 秒に近いと、鳴るべきものが `missed` になる (推測。Chrome の間引きが専用の Worker に効くかを確かめていない)
- design が「確かめていない前提」に挙げたもの (JNI で `:ring` の ContentProvider に書けることと逆の知らせ、更新の後の予約、Chronometer の逆算がロック画面で進むこと、トレイの Rust の thread から止める窓を出せること、RuleTester と flat config)。実機と実行環境が要る
- 前提の枝 (トレイ・QuickJS の本体・アラームの試作) を入れたときにぶつかる箇所 (tasks 0.0)
