# Design

## ユーザーが判断する点

決めてあること: 同じ ID を作る operation は、ログの順 (`lamport`, `id`) で前のものを残し、届く順で食い違うときはそのプラグインをログから作り直す (2026-12-14 にユーザーが案 2 を選んだ)。
その上で、判断してほしい点が 4 つある。どれも勧める案で書いてある。

1. **作り直しでは、operation の状態 (applied / ignored / waiting / broken) を一から求め直す** (Decision 1)。backlog [4] の未決 (「ログの `status` を引き継ぐか、一から求め直すか」)。
   - 得るもの: 作り直した結果が、ログの順に受け取った端末と同じになる (収束のテストの基準と同じ)。案 2 の目的そのもの
   - 代償: それまで ignored だった operation が applied になり、applied だったものが ignored になりうる。画面に出ていたものが消えることも、出ていなかったものが出ることもある。
     作り直しは形式の変化と届く順の食い違いでだけ起きるので、ふつうは状態が変わらない
   - 引き継ぐ案を採らない理由: ignored を引き継ぐと、届く順で決まった結果が残り、作り直しても食い違いが直らない
2. **版の上がった type か、記録にあって今は無い type の operation がログにあれば、作り直さずにこれまでどおり開かない** (Decision 7)。
   - 理由: 古い版を読み替える upcaster が無い (backlog [1])。作り直すと、その operation は broken になり、データが黙って消える
   - 代償: その type の operation を持つワークスペースは、upcaster の change まで開けない。そのプラグインの形式が後で 1 か所でも変われば (列を足すだけでも)、照合でこの検査に掛かる。
     遅れて更新した ally が古い版の operation を送り続けると、その operation もログに残るので同じく掛かる。
     type を足すだけ、テーブル定義を変えるだけ、版を上げてもその type の operation がまだ無い、なら開ける
   - 採らない案: 作り直して broken にし、upcaster を入れたあとの `retryUnapplied` で直す。broken のまま使うと、それに続く operation (編集など) が waiting で残り、画面で欠けて見える
3. **作り直しは、ワークスペースを開く処理の中で行い、その時間は端末の層の用意を待たせる** (Decision 4)。
   - 端末の層の用意 (client-web の画面がつながること) は、登録したすべてのワークスペースを開き終えるまで待つ (`client-core/src/terminal.ts` の `Promise.all`)。
     ワークスペースを開く処理は、起動時の再試行 (`retryUnapplied`) を待ち、作り直しはそこで走る。
     そのため、operation の多いワークスペースが 1 つあると、すべてのワークスペースの画面がつながるのが、その作り直しの分だけ遅れる。web 版で別のタブが引き継ぐときも、作り直しが終わるまで待つ (推測)
   - この change を入れた最初の起動で、すべてのワークスペースの message と tag を作り直す (表に列を足すため)。今の利用者は作者だけで、operation は多くない。
     sqlite-wasm と OPFS で 1 件ずつコミットする replay の速さは測っていない (tasks の 5.2 で測る)
   - 採らない案: 作り直しを開く処理から外して後で行う。作り直すまでの間、画面に空の表を見せるか、読み取りを止める仕組みが要る。遅さが問題になってから、測った値で決める
4. **先勝ちでは、`lamport` を小さくした `post` を作れる ally が、既存の message の投稿者になれる** (Decision 8)。
   - `lamport` は送り手が付ける値なので、不正な ally は小さい `lamport` の `post` を作れる。そうすると、どの端末でも投稿者が入れ替わり、本来の投稿者の `edit` / `delete` は ignored になる。
     届いた順で後勝ちの今も、不正な ally は投稿者を書き換えられる (端末ごとに違う形で)。案 2 は、それを全端末で同じ結果にする。ally は信頼する前提 (architecture.md) は変わらない
   - 同じ `post` を何度も送り直す ally は、そのたびに message 全体の作り直しを起こせる (受信は id の重なりを捨てるので、送るには毎回新しい id の operation が要る)

戻せる判断 (勧める案で書いてある。コードだけで、保存するデータに残らない):

- 例外の名前 `RebuildRequiredError` (Decision 5)
- ログの順で後の重なった `post` は、何も書かずに applied にする (ignored にしない。ignored は allow の拒否だけに使う。Decision 8)

戻すと開けなくなること: この change の後で作り直しの無いコードに戻すと、message と tag の記録が今の形式と違うので、すべてのワークスペースが「形式の変化」で開けない。

確かめていない前提に乗る判断は無い。いちばん自信の無い点: 古い表を捨てるときの外部キーの扱い (Decision 10)。node:sqlite では、`PRAGMA defer_foreign_keys = ON` の後なら親から捨ててもコミットできた (設計の見直しで確かめた)。sqlite-wasm は tasks の 2.1 で確かめる。

## Context

- 受信した operation は、ログに waiting で記録してから、1 件ずつ consume と状態の更新を 1 つのトランザクションで行う (`client-core/src/plugin-runtime.ts` の `apply`)。
  allow は consume の中で、その時点の DB に対して 1 回だけ評価し、ignored は再評価しない
- consumer と allow は、自分のプラグインの表だけを読む (spec `plugin-read-scope`)。索引の提供者の行は、宣言したプラグインの consume だけが書き、行の `source` 列に元のプラグインの名前を持つ
  (`client-core/src/plugin/store.ts` の `createIndexWriteStore`)。プラグインをまたぐ外部キーは禁止 (backlog の [2])。そのため作り直しはプラグインごとに閉じる
- 形式の照合 (`client-core/src/db-format.ts` の `reconcileFormats`) は、`getPlugins` (`plugin-manager.ts` の `loadAll`) の中で、組の全体を 1 つのトランザクションで照合し、
  違いが 1 つでもあれば `FormatChangedError` で止める。記録は形式の全体を持ち、プラグインの記録の `bodies` は type ごとの版、`tables` のキーは SQL のテーブル名、`indexes` は宣言した提供者の名前の一覧
- tsutil の表の `init()` は `CREATE TABLE IF NOT EXISTS` なので、記録の無い持ち主の表を作るときに同じ名前の古い表があれば、それを黙って使う
- 古い版の operation と、schema に無い type の operation は、upcaster が無いので broken になる (`plugin/definer/index.ts` の `createConsume` の `check`)
- 収束のテスト (`test/src/helper/convergence.ts`) は、ログの順の replay の端末を基準に、届く順の端末とプラグインごとの replay の端末の状態とテーブルを比べる。作り直しはプラグインごとの replay と同じことを本体で行う
- `workspace.ts` の `openWorkspace` は `getPlugins` の直後に `pluginRuntime.retryUnapplied()` を待つ (239-245 行)。端末の層の用意は、すべての登録を開き終えるまで待つ
- plugin-runtime で排他 (`operationLog.exclusive`) に入る箇所は 6 つ (operate・can・公開面の core・applyReceived・retryUnapplied・watch の読み取り)
- message の `post` の consumer は `saveMessage` (upsert) で、同じ messageId の `post` が 2 つあると届く順で後のものが残る。`edit` / `delete` の allow は投稿者を読む。
  tag の `saveTag` の consumer も upsert で、tag に allow は無い。user の `register` は既にログの順で先勝ち。
  テスト用の item の `addItem` も upsert で、`addNote` の allow は item を作った user を読む (`test/src/helper/plugin.ts`)

## Goals / Non-Goals

**Goals:**

- 同じ operation の集合を持つ端末は、届く順によらず同じ状態とテーブルになる (同じ ID を作る operation を含めて)
- プラグインと提供者の形式が変わっても、ワークスペースを捨てずに開ける (Decision 7 の場合を除く)
- 作り直しが途中で止まっても、次に開くときにやり直せ、古い表を黙って使わない

**Non-Goals:**

- upcaster (backlog [1])
- 内部の持ち主 (ログ・記録の表・識別子の表・端末 DB の表) の違いの移行
- 持ち主が減ったとき (記録にあるプラグインか提供者を読み込まない) と、記録の無いプラグインの operation がログにあるときの扱いを変えること。これまでどおり開かない
  (後者は「導入していないプラグインの operation はやりとりしない」の実行時の検査で、途中で止まった作り直しとは区別する。Decision 3)
- 後から変わる状態 (チャンネルの参加者、退会) で拒否する allow の形。この change の規則 (Decision 6) の上で、チャンネルの change で決める
- 同じ id で中身の違う operation (不正な ally)。受信は id がログにあれば中身を比べずに捨てるので、端末どうしで持つ operation の集合が違い、作り直しでも直らない
- 作り直しを繰り返させる ally への対策 (ユーザーが判断する点の 4)

## Decisions

### Decision 1: 作り直しは、プラグインごとに、ログのすべての operation から状態を求め直す

あるプラグインを作り直すとは、次のこと:

1. 始め (1 つのトランザクション): そのプラグインの表を捨てて今の定義で作る。宣言した索引の提供者の表から、`source` がそのプラグインの行を消す。そのプラグインの形式の記録を「作り直しの途中」の印に書き換える (Decision 3)
2. ログにあるそのプラグインの operation をすべて (どの状態のものも)、ログの順 (`lamport`, `id`) で、受信した operation と同じ規則 (`apply`。1 件ずつトランザクション) で consume し、状態を書き直す
3. waiting が残れば、applied になるものが無くなるまで waiting の周を繰り返す (受信の再試行と同じ)
4. 終わり: 今の形式を記録する

他のプラグインの表と operation には触らない (consumer と allow は自分の表だけを読むので、他のプラグインの状態は変わらない)。
これは収束のテストの「プラグインごとの replay」と同じ手順で、結果はログの順に受け取った端末と同じになる。
broken の operation も consume し直す (新しすぎた operation が、コードの更新で適用できるようになる。backlog の「形式の判定を絞る」の type の追加の場合)。

始めと終わりは、表の定義と記録と宣言を知る pluginManager の口 (`beginRebuild(tx, name)` と `finishRebuild(tx, name)`) で行い、開くときの照合と実行時の作り直しの両方がこの口を使う。
始めで捨てる表と消す提供者の行を決める部分は db-format に置く (記録の読み方をそこに閉じる)。2・3 は plugin-runtime が行う (ログを書く手段を持つのが plugin-runtime だけのため)。

### Decision 2: 開くときに作り直すもの

`getPlugins` の照合で、持ち主ごとに次のように扱う。

| 持ち主の状態                                                                   | 扱い                                                                                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 内部の持ち主の記録の違い・欠け                                                 | 止める (今と同じ)                                                                                                  |
| 記録にあるプラグインか提供者を読み込まない (減った)                            | 止める (今と同じ)                                                                                                  |
| 記録の無いプラグインで、その operation がログにある                            | 止める (今と同じ)                                                                                                  |
| プラグインの記録が違うか作り直しの途中で、Decision 7 の operation がログにある | 止める                                                                                                             |
| プラグインの記録が違うか作り直しの途中 (上のどれでもない)                      | 作り直す                                                                                                           |
| 記録の無いプラグインで、その operation がログに無い                            | 表を作って記録する (今と同じ)                                                                                      |
| 提供者の記録が違う                                                             | 提供者の表を捨てて作り、記録する。宣言したプラグインを (それまでの `getPlugins` で読み込んだものも) すべて作り直す |
| 記録の無い提供者                                                               | 表を作って記録する (今と同じ)                                                                                      |

止める違いが 1 つでもあれば、今と同じく何も作らず、何も消さない。止めなければ、照合のトランザクションの中で、作り直すプラグインの始め (Decision 1 の 1) を行い、
作り直すプラグインの名前を pluginManager が積む。2〜4 は plugin-runtime が片付ける (Decision 4)。
古い表は、記録の `tables` のキー (SQL のテーブル名) と今の定義の表で捨てる (テーブル名が変わっていても古い表を残さない)。宣言した提供者の行は、記録の `indexes` と今の宣言の両方の提供者から消す。

### Decision 3: 途中で止まった作り直しは、記録に残した印で分かる

作り直しの始めで、記録を消すのでなく、印 `{ rebuilding: { bodies, tables, indexes } }` に書き換える。中身は、前の記録と今の形式の和
(`bodies` は前の記録のもの、`tables` は捨てた表と作った表の名前、`indexes` は前の記録と今の宣言の提供者の名前)。終わりで今の形式に書き換える。

- 印は今の形式と等しくないので、途中で止まったワークスペースは次に開くとき「記録が違う」として作り直す。そのとき、印の `tables` と `indexes` から捨てる表と消す行が分かる
  (次に開くまでに定義が変わって表の名前が変わっても、途中で作った表を残さない)
- 記録を消す形を採らない理由: 記録が無いと、次に開くときに捨てる表が分からず、operation が無ければ「記録の無い持ち主」として `CREATE TABLE IF NOT EXISTS` が古い形の表をそのまま使い、新しい形式を記録してしまう。
  また、「記録の無いプラグインの operation がログにある」(導入していないプラグインの operation の検査) と区別できなくなる
- 印は JSON の値で、記録の表の列は変えない (ログと記録の表の形式は変えない)

### Decision 4: 作り直しを待つ組は、plugin-runtime の排他の入口 1 か所で片付ける

`getPlugins` は作り直すプラグインを pluginManager に積む。plugin-runtime は、排他に入る処理をすべて 1 つの関数 (`exclusive`) に通し、その関数が中に入った直後に、積まれた組があれば先に作り直す。
今の 6 か所 (operate・can・公開面の core・applyReceived・retryUnapplied・watch の読み取り) はこの関数で入る。plugin-runtime の中で `operationLog.exclusive` を直に呼ぶのはこの関数だけにする。
workspace.ts は今のまま `getPlugins` の後に `retryUnapplied` を待つので、ふつうはそこで作り直す。

- 理由: 作り直す前の空の表に、受信や operator が書くことと、画面が空の表を読むことを、呼ぶ側の約束でなく 1 か所の仕組みで防ぐ
- 代償: ユーザーが判断する点の 3

### Decision 5: 実行時の作り直しは `RebuildRequiredError`

consumer が `RebuildRequiredError` を投げると、plugin-runtime は、受信の適用と再試行では、その operation の consume をロールバックし、同じ排他の中でそのプラグインを作り直す (Decision 1 の 1〜4)。

- その operation はログに記録済みなので、replay に含まれる。同じ呼び出しの残りのうち、そのプラグインのものは replay で状態が決まったので、適用せずに飛ばす
- 作り直しの 2・3 の中で投げたら (ログの順で consume しているのに前の operation が後から来たことになる。プラグインの不具合)、その operation は broken (ふつうの例外と同じ)。作り直しを繰り返さない
- 手元の operator の consume が投げたら、ふつうの例外と同じく全体をロールバックして reject する (手元の operation はログで最も後なので、起きない)
- allow が投げたら、規則 (Decision 6) の違反として、ふつうの例外と同じく broken にする (`createConsume` が、allow から出た `RebuildRequiredError` をふつうのエラーに包む)。`can` では reject する
- `WaitingError` と同じく、`plugin/definer` からクラスを export する

### Decision 6: allow が読んでよいもの

allow が読んでよいのは、operation 自身 (付帯情報の `user` と body) と、自分の表のうち、一度書いたら変わらない事実 (message の投稿者など) だけ。
その事実を書く consumer は、同じ事実を書く operation が 2 つあればログの順で前のものを残し、前のものが後から届いたら `RebuildRequiredError` を投げる。
事実がまだ無ければ allow は `WaitingError` を投げてよい (受信は waiting になる)。
これで allow の結果は届く順によらない: 事実が書かれた後に評価した結果は、ログの順に作った結果と同じで、違いうるのは前の operation が後から届いたときだけで、そのときは作り直す。

守る仕組みは収束のテストだけで、型や実行時の検査は無い (何が「変わらない事実」かはプラグインの意味による)。ビルトインと、テスト用の item は fixture に重なる operation を入れて確かめる。
ビルトインでないプラグインは、収束のテストを書かなければ確かめられない。このことを spec に書く。
テスト用の item の `addItem` も規則に合わせる (message と同じく、前の `addItem` が後から届いたら作り直す)。

### Decision 7: 古い版か、無くなった type の operation があれば止める

プラグインの記録が違うか作り直しの途中のとき、照合のトランザクションでログを読み、次の operation があれば、そのプラグインの形式の変化で止める。

- 今の schema にある type で、今の版より小さい版の operation
- 記録 (印なら印の `bodies`) にあって今の schema に無い type の operation

記録にも今の schema にも無い type の operation (先に更新した ally から届いた新しい type) と、今の版より大きい版の operation (新しすぎるもの) は、止める理由にしない
(作り直しで、今のコードで適用できるようになったものは applied、まだ新しすぎるものは broken のまま)。
ログの形式を変えない (索引を足すとログの形式が変わり、すべてのワークスペースが開けなくなる)。この検査と replay は、`plugin` で引けるユニーク索引 (plugin, actor, seq) を使う。

### Decision 8: message と tag は、ログの順で前の作成を残す

- message: 表 `messages` に、`post` の operation の id と `lamport` の列を足す。同じ messageId の `post` を consume するとき、
  既にある message の `post` がログの順で前なら何も書かない (版も searchable も)。後なら `RebuildRequiredError` を投げる (投稿者が変わり、既に評価した `edit` / `delete` の allow の結果が変わりうる)
- tag: 表 `tags` に同じ列を足す。既にある tag の `saveTag` がログの順で後なら、名前と色と searchable の行を置き換える。前なら何も書かない。
  tag の allow はタグの表を読まない (`attach` / `detach` は consumer がタグの有無だけを見て、どちらの `saveTag` でも有無は同じ) ので、作り直さない
- 後の重なった operation は applied (何も書かないが consume は成功した)。ignored は allow の拒否だけに使う
- user の `register` は既にログの順で先勝ちなので変えない

### Decision 9: 通知

作り直しの replay では `applied` を出さない (backlog [4]。配布の仕組みは `origin: 'local'` だけを使い、受信の `applied` は 1 件ずつのコミットの知らせで、作り直しは受信でない)。
`broken` はふつうどおり出す (失敗を知らせる)。作り直しを含む処理の呼び出しの後で、作り直したプラグインの名前を `changed` の `plugins` に入れて 1 回出す
(その呼び出しで applied になったものの名前とあわせて、重なりを除く)。作り直しで何も変わらなくても出す (表を作り直したので、読む関数は取り直す)。
spec の `change-notification` と `operation-log` の該当の要件を、作り直しを例外として書き直す。

### Decision 10: 古い表の捨て方

古い表は外部キーで互いを参照しうる (message の版は message を参照する)。始めのトランザクションの中で `PRAGMA defer_foreign_keys = ON` にしてから、捨てる表を `DROP TABLE` する。
プラグインをまたぐ外部キーは無いので、捨てる表の組の外から参照されない。node:sqlite では、こうすれば親から捨ててもコミットできた。sqlite-wasm では tasks の 2.1 で確かめ、
だめなら表の参照の順 (`references`) で子から捨てる。

## Risks / Trade-offs

- [operation の多いワークスペースの作り直しが遅く、端末の層の用意を待たせる] → ユーザーが判断する点の 3。replay はログを id と `lamport` だけ先に読み、本体をまとめて読む (全件を 1 度にメモリに載せない)
- [consumer が replay の中でも `RebuildRequiredError` を投げ続ける不具合] → replay の中では broken にするので、作り直しは繰り返さない
- [作り直しで画面の表示が変わる] → ユーザーが判断する点の 1。`changed` で読む関数を取り直す
- [ビルトインでないプラグインが allow の規則を破る] → 収束のテストを書かなければ見つからない。spec に書く

## Migration Plan

この change の message と tag の表の列の追加は、形式の変化として、既存のワークスペース DB を開くときに 1 回作り直す (この change 自身が作り直しの最初の利用者)。
ログ・記録の表・端末 DB の形式は変えない。戻すと開けなくなる (ユーザーが判断する点の下)。

## Open Questions

なし
