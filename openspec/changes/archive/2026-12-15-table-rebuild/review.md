# Review

## 結論

直してから進める。既存の spec (`change-notification`・`operation-log`) と食い違う要件を MODIFIED にしていないので、archive すると spec が矛盾する。また、Decision 7 の「今の schema に無い type」が、先に更新した ally から届いた新しい type まで「無くなった type」として扱う。作り直しにかかる時間がどこに出るかも、design の説明と違う。作り直しは開く処理の中で走るので、端末の層の用意 (すべてのワークスペース) を待たせる。この時間の説明は、ユーザーに判断を求める前に直す必要がある。

## 指摘

### 既存の spec の要件と食い違うのに、`change-notification` と `operation-log` を変更の対象にしていない

- 根拠:
  - `openspec/specs/change-notification/spec.md:11-14` は、`changed` に載せるのを「applied になった operation のプラグインの名前」とし、「1 件ごとの `applied` の知らせは、これまでどおり出す」と書く。`:47-50` は「applied になった operation が 1 件も無ければ `changed` を出さない」と書く。対象の処理は operator・受信の適用・再試行だけ。
  - この change の `specs/table-rebuild/spec.md` の「作り直しの通知」は、作り直しでは `applied` を出さず、何も変わらなくても `changed` を出すとする。作り直しは公開面の core・`can` の呼び出しの中でも起こりうる。
  - `openspec/specs/operation-log/spec.md:159` は、ignored を「再試行されない」とする。`:311-312` は、受信した operation を「1 件のコミットごとに `origin: 'received'` で通知する」とする。作り直しは ignored を consume し直し、`applied` を出さない。
  - proposal の Modified Capabilities と `specs/` には、この 2 つが無い。
- 確かさ: 確かめた (spec のファイルを読んだ)
- 放置した場合: archive の後、spec どうしが矛盾する。どちらに合わせたテストも「spec どおり」と言えてしまい、通知の実装を直す人が拠り所を失う。2 つの capability に MODIFIED を足せば直る。

### Decision 7 が、新しすぎる type の operation を「無くなった type」として扱い、遅れて更新した端末でワークスペースが開かなくなる

- 根拠:
  - Decision 7 と db-format の delta は、記録が違うプラグインについて「今の schema に無い type の operation」がログにあれば開かないとする。
  - 古いコードの端末は、先に更新した ally が作った新しい type の operation も受け取る。type が無いので `UnsupportedOperationError` で broken として残る (`client-core/src/plugin/definer/index.ts:607-633`)。
  - この端末が、その type を含まない中間の版に更新すると、そのプラグインの記録が違うので照合がログを読む。このとき「無くなった type」と同じ条件に当たって止まる。版の大きい operation は止める理由にしないとした Decision 7 自身の方針と食い違う。
  - 記録には以前の type と版の一覧 (`bodies`) があるので (`client-core/src/plugin-format.ts:30-41`)、「記録にあって今の schema に無い type」と「どちらにも無い type」は区別できる。
- 確かさ: 記録の中身は確かめた。止まる経路は design の文言からの推測 (実装はまだ無い)
- 放置した場合: 複数の端末を順にずらして更新すると、遅れた端末のワークスペースが、無関係な形式の変化 (列の追加など) で「形式の変化」になる。その type を含む版に上げるまで開けない。直し方は、「無くなった type」を、記録の `bodies` にあって今の schema に無い type に限ること。

### 作り直しの時間は、開く処理 (端末の層の用意全体) に出る。design の説明と違う

- 根拠:
  - Decision 4 とユーザーが判断する点は、代償を「公開面の最初の呼び出しが遅れる」「開いてから最初の読み取りまで時間がかかる」と書く。
  - 実際には、`workspace.ts:239-245` が `openWorkspace` の中で `retryUnapplied` を await する。作り直しは、そこで走る。
  - 端末の層の用意は、登録をすべて開き終えるまで待つ (`client-core/src/terminal.ts:263-270` の `Promise.all`。backlog の「待つままにした」)。
  - Migration Plan のとおり、この change を入れた最初の起動では、すべてのワークスペースで message と tag を作り直す。
  - web 版の本体の引き継ぎは、閉じる処理が exclusive の中の処理を待つ。そのため、作り直しの間に別のタブが開くと、引き継ぎも作り直しの分だけ遅れる (推測)。
  - sqlite-wasm と OPFS で 1 件ずつコミットする replay の速さは、測っていない。
- 確かさ: 開く経路と、用意がすべてを待つことは確かめた。OPFS での時間と引き継ぎの遅れは推測
- 放置した場合: ユーザーは「読み取りが少し遅れる」と理解して承認する。実際には、operation の多いワークスペースが 1 つあるだけで、すべてのワークスペースの画面がつながるまで待たされる。測っていないので、どれだけ待つかは分からない。

### 途中で止まった作り直しを「記録の欠け」で表すと、捨てるべき表と提供者の行の手がかりも消える

- 根拠:
  - Decision 1 の手順 1 は、表を今の定義で作ってから記録を消す。手順 4 で記録を書くまでの間、DB には「記録の無い表」が残る。
  - 次に開くまでに定義が変わることがある (コードの更新、ブランチの切り替え)。その場合は次のことが起きる。
    - そのプラグインの operation がログに無いと、Decision 2 の表では「表を作って記録する (今と同じ)」になる。tsutil の `init()` は `CREATE TABLE IF NOT EXISTS` なので (`tsutil/src/sql-store/interface.ts:384`)、古い形の表をそのまま使い、新しい形式を記録する。
    - operation があっても、捨てるのは「今の定義の表」だけ (記録が無いので)。名前の変わった表は残る。宣言をやめた提供者に、そのプラグインの行も残る。
  - これは、architecture.md の「DB ごとの形式の記録」が防ぐとしている「古い表を黙って使い続ける」ことそのもの。
- 確かさ: `IF NOT EXISTS` は確かめた。起きる手順は推測 (止まる時点から、次に開くまでに定義が変わる必要がある)
- 放置した場合: 形の違う表に、新しい形式の記録が付く。以後は照合をすり抜け、consume が broken になるか、列の食い違ったまま動く。

### 実行時の作り直し (`RebuildRequiredError`) の手順 1 を、どこで行うかが design に無い

- 根拠:
  - Decision 2 は、開くときの手順 1 (表の作り直し・提供者の行の削除・記録の削除) を `reconcileFormats` の照合のトランザクションの中に置く (tasks 2.2)。
  - `reconcileFormats` は `getPlugins` からだけ呼ばれる (`client-core/src/plugin-manager.ts:534`)。
  - Decision 5 は、受信の適用中に同じ手順 1 を plugin-runtime から行うとする。ただし、それを pluginManager / db-format のどの口で行うのか、design にも tasks にも無い。tasks 3.3 は replay だけを扱う。
  - 手順 1 は、表の定義・記録の `indexes`・今の宣言を知る必要があるので、plugin-runtime には書けない。
- 確かさ: 確かめた (呼び出し元と tasks の記述)
- 放置した場合: 実装の途中で design に無い口を足すことになる (CLAUDE.md の「実装の途中で止める」に当たる)。あるいは手順 1 が 2 か所に書かれ、どの提供者の行を消すかが経路ごとにずれる。

### 「作り直す前に読ませない」を守る入口が 6 か所あり、1 つの仕組みになっていない

- 根拠:
  - Decision 4 は、待つ組の片付けを「呼ぶ側の約束でなく仕組みで防ぐ」とする。
  - しかし plugin-runtime で `operationLog.exclusive` に入る箇所は 6 つあり (`plugin-runtime.ts:115` operate、`:210` can、`:246` exposeCore、`:338` applyReceived、`:359` retryUnapplied、`:388` watch の callCore)、それぞれが片付けを呼ぶ約束になる。
  - spec の「作り直しは公開面の処理より先に行う」は、`watch` の読み取りを挙げていない。
  - tasks 3.3 の変異テストは「片付けを外す」1 つだけで、どの入口かは決まっていない。
  - 今の経路で片付けが効くのは、開くときの `retryUnapplied` だけ。
- 確かさ: 入口の数は確かめた。抜けが生じることは推測
- 放置した場合: 入口を足したとき (検索の実行器の query など) に片付けを忘れても、テストは落ちない。plugin-runtime の中で exclusive に入る関数を 1 つにまとめれば、1 か所になる。

### 記録が無いときは、Decision 7 の検査を通らない

- 根拠: db-format の delta の止める条件は「記録が今の形式と等しくないプラグイン」に限る。記録が無く operation があるプラグイン (途中で止まった作り直し) は、そのまま作り直す。作り直しが止まった後で版が上がると、古い版の operation が黙って broken になる。この change が防ごうとしている「データが黙って消える」になる。
- 確かさ: 推測 (spec の delta の文言から)
- 放置した場合: 起きるのは、止まった作り直しと版の変更が重なったときだけ。Decision 7 の検査を、記録の無いプラグインにもかければ直る。

### allow の規則 (Decision 6) を守る仕組みが fixture だけで、既存のテスト用プラグインが既に破っている

- 根拠:
  - テスト用の `item` の `addItem` は、item を upsert して作った user を上書きする。`addNote` の allow はその user を読む (`test/src/helper/plugin.ts:114-135`)。同じ id の `addItem` が 2 つあると、この change が直す message と同じ形で食い違う。
  - 規則は「収束のテストの fixture に重なる operation を入れて見つける」とするが、fixture が要るのはビルトインだけ。
  - allow (consumer でなく) が `RebuildRequiredError` を投げたときの扱いも、決まっていない。runtime は `consume` 全体の例外として受けるので、allow と consumer を区別できない。
- 確かさ: テスト用プラグインの形は確かめた。影響は推測
- 放置した場合: 規則の例として CLAUDE.md が挙げるプラグインが規則に反したまま残り、守る仕組みの無い規約が 1 つ増える。守れないなら、守れないと spec に書く。

### tasks 6.2 の文書の更新の対象から、関係する 2 つの節が漏れている

- 根拠:
  - `document/architecture.md:261-264` (「導入していないプラグインの operation はやりとりしない」) は、記録の無いプラグインの operation で開かないこと、それを照合が止めることを前提として書く。
  - `:675-681` (「変更の通知」) は、作り直しの通知を「[4] で守る」とする。
  - 6.2 が挙げる 4 つの節に、どちらも含まれない。
- 確かさ: 確かめた
- 放置した場合: architecture.md に、この change で崩れた前提が「確定した判断」として残る。

### 偽造した `post` 1 つで、message 全体の作り直しを何度でも起こせる

- 根拠: Decision 8 は、前の `post` が後から届くたびに message を作り直す。作り直しは exclusive の中で、message のすべての operation を 1 件ずつコミットして replay する。そのため、小さい `lamport` の `post` を繰り返し送る ally (不具合を含む) は、そのたびに全件の replay を起こせる。Risks は「ふつうは起きない」とだけ書く。
- 確かさ: 推測
- 放置した場合: 不正な ally や不具合のある ally から受け取るたびに、画面の読み取りが replay の分だけ止まる。

## ユーザーが判断すべきなのに、design に載っていない点

- 作り直しの間は、端末の層の用意 (すべてのワークスペースの画面がつながること) が待たされる。この change の最初の起動では、すべてのワークスペースで message と tag を作り直す。design は「最初の読み取りが遅れる」とだけ書き、戻せる判断の一覧に置いている。
- Decision 7 の代償は、design の書き方より広い。遅れた ally が送る古い版の operation は、更新した後も届き続け、broken で残る。そのため、そのプラグインの形式が後で 1 か所でも変わると、版を上げた type に限らず、upcaster ができるまで開けない。
- 先勝ちの規則で残る結果。`lamport` は送り手が決める値なので、ally は小さい `lamport` の `post` を作れば、どの端末でも既存の message の投稿者になれる。そうなると、本来の投稿者の `edit` / `delete` は、どの端末でも ignored になる。案 2 を選んだ判断の結果だが、design には書かれていない。
- この change の後でコードを戻すと、message と tag の記録が違うので、すべてのワークスペースが開けない (Migration Plan に 1 文あるだけで、判断する点に無い)。

## 確かめられなかったこと

- `PRAGMA defer_foreign_keys = ON` の後に親の表から `DROP TABLE` することは、node:sqlite でだけ試した。親から捨てると、defer があればコミットでき、無ければ `FOREIGN KEY constraint failed` になった。子から捨てると、defer が無くてもコミットできた。sqlite-wasm (本番) では試していない (tasks 2.1 の範囲)。
- sqlite-wasm と OPFS で、1 件ずつコミットする replay にかかる時間。
- browser-check は実行していない。
- tasks 1.1 の前提 (message の fixture に偽造した `post` と `delete` を足すと収束のテストが落ちる) は、/tmp に複製した作業ツリーで確かめた。落ち方は、ログの順の replay では投稿者が mallory になり、逆順やランダムな順では bob のまま、というもの。全体のテスト (`pnpm run check`) は実行していない。

## 指摘への対応 (2026-12-14、change を書いた側)

- spec の食い違い: `change-notification` と `operation-log` に MODIFIED を足した
- Decision 7: 止める type を「記録 (印なら印) の `bodies` にあって今の schema に無い type」に限った。記録にも今の schema にも無い新しい type は止めない (db-format にシナリオを足した)
- 作り直しの時間: 開く処理と端末の層の用意を待たせることを「ユーザーが判断する点」の 3 に書いた。測るタスク (5.2) を足した
- 途中で止まった作り直し: 記録を消すのでなく、前の記録と今の形式の和を持つ印に書き換える形にした (Decision 3)。「記録の無いプラグインの operation がログにあれば作らない」は変えずに残した (その分、記録の無い場合の Decision 7 の抜けも無くなった)
- 実行時の始め: pluginManager の `beginRebuild` / `finishRebuild` を、開くときと実行時で共有する形を Decision 1 と tasks 2.3 に書いた
- 入口: plugin-runtime の排他に入る処理を 1 つの関数に通す形にした (Decision 4)。spec に `watch` の読み取りを足した
- allow の規則: テスト用の item を規則に合わせるタスク (4.3) を足し、ビルトインでないプラグインは収束のテストでしか確かめられないことを spec に書いた。allow が投げた `RebuildRequiredError` はふつうの例外とした
- 文書: tasks 6.2 に 2 つの節を足した
- 作り直しを繰り返させる ally と、`lamport` を小さくした `post` で投稿者になれること、戻すと開けなくなること: 「ユーザーが判断する点」に書いた
