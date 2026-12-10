# Tasks

着手するときのコミットを控えておく (4.2 の変異テストの `--since` に使う)。

## 1. 前提の確認と、定義のたどり方と、開く関数

- [ ] 1.1 design の「確かめていない前提」の、作ると開くの部分を確かめる: `../tsutil/src/sql-store/` の OPFS のテスト (`sqlite-wasm.opfs.browser.spec.ts` など) に、
      `mode: 'create'` で既にある場所が `SqliteWasmAlreadyExistsError`、`mode: 'open'` で無い場所が `SqliteWasmNotFoundError` になることを確かめるテストがあることを読んで確かめ、
      消す API の足し方が `../tsutil/document/backlog.md` にあることを確かめる。どちらかが無ければ、口の形 (Decision 1) の前提が崩れているので、止めて報告する
      (端末 DB を失ったことの検出は B で決める。Decision 1、Risks)
- [ ] 1.2 定義から依存先と宣言した索引の提供者をたどる関数を `plugin-manager.ts` に 1 つ置き (Decision 12)、同じ名前の別の定義 (プラグインと提供者を通して) と依存の循環をその時点でエラーにする。
      `getPlugins` は読み込む前にこれで集めて名前を検査し (それまでに読み込んだものとも比べる)、すべて読み込んだ後の今の検査をこれに置き換える。依存先の名前の集合と、`terminal.ts` の `collectDefinitions` もこれを使う。
      specs/plugin の「同じ名前の別の定義を後から読み込む」と specs/terminal の「同じ名前の別の索引の提供者」のテストを足し、
      `test/src/client-core/plugin-manager.spec.ts` の既存の同じ名前のテストが期待するエラーを変えずに通ること、`pnpm run test` と `pnpm run test:yield` が通ることを確かめる
- [ ] 1.3 `client-core/src/workspace.ts` の `openWorkspace` が actorId とログイン中のユーザの初期値と、DB を作ったか開いたか (`mode`) を引数で受け取り、`initOperationLog` と `initCurrentUser` に渡すようにする (Decision 9。`mode` を使う照合は 3.3)。
      ハンドルの `close` を、受け付けた `login`・`logout` が終わってからリスナを外すようにし (Decision 8)、閉じ終わりを待つだけの口を足す (Decision 5)。
      端末の層は、この段階では今と同じく開くたびに新しい actorId と null を渡す。`pnpm run type-check` と `pnpm run test` が通ることを確かめる

## 2. 登録の永続化と、一覧の項目

- [ ] 2.1 `client-core/src/terminal.ts` に保存先の口の型 (Decision 1) を置き、内部の表の一覧の module `client-core/src/internal-tables.ts` (Decision 15) を作って、
      端末 DB の登録の表の定義と `operation-log.ts` の DDL をそこに置く (Decision 2・3。書き込みは 1 文、順の整数はメモリの次の値から行を書く直前に同期的に取って `saveAll` で書く。この段階では形式の記録なし。
      端末 DB は、開いて表を用意する関数の中でだけ全体の store の型を使い、端末の層には `transaction` を除いた型で渡す)。
      `createTerminal` を非同期にして、`open` を登録の順 (Decision 6)、用意のときに登録をすべて開く処理と開けなかった項目 (Decision 7。理由は DB が無いとその他の失敗。形式の変化は 3.4)、
      `close` を `remove` (Decision 5) に、ログイン中のユーザの保存 (Decision 8。保存のリスナは `open` と用意の両方が通る 1 つの関数で足し、ハンドルの閉じ終わりで外す。保存の文はリスナの中で待たずに出す)、
      本体の側の端末の層の `close` (途中の `open`・`remove` を待つ。Decision 5) を書く。本体の側の `get`・一覧が返すハンドルの型から `close` を除き、`serve.ts` は閉じ終わりを待つ口を使う。
      `pnpm run type-check` が、直すべき呼び出しを挙げることを確かめる
- [ ] 2.2 `client-core/src/terminal-channel/` を Decision 10 のとおり替える (状態の項目、要求 `remove`、知らせ `removed`、画面の側の `list()` の項目、`get`、画面の側のハンドルの `close` を除く)。
      画面の側のハンドルと端末の層、本体の側の端末の層が返すハンドルに `close` が無いことを `@ts-expect-error -- 理由` のテストで確かめ (specs/terminal の「本体の側のハンドルを閉じる口」)、
      `pnpm run type-check` が通ることを確かめる
- [ ] 2.3 `test/src/helper/terminal.ts` の `setupTerminal` を Decision 13 のとおりにする (保存先の口を受け取る、省略するとメモリ、ファイルの保存先の口、再起動、DB のファイルを直接開いて記録を書き換える・消す口とログに行を書き足す口、
      保存先の口の門 (口の 4 つの呼び出しと、端末 DB か actorId を指定したワークスペース DB の文を止めて放す。文は node-sqlite の `beforeCall`。`SQL_YIELD` の 1 拍は門の後に重ねる)、
      消す口の検査 (その actorId の接続が閉じていなければ reject する。メモリとファイルの両方))。
      既存のテストの `close` を `remove` に、`list()` の使い方を項目に直し、`pnpm run test` と `pnpm run test:yield` が通ることを確かめる (直した期待値があれば完了の報告に列挙する)
- [ ] 2.4 specs/terminal のシナリオのうち、形式の変化を含まないもの (「用意した直後」「開くのに失敗したワークスペースは登録されない」「開けなかった項目と同じワークスペースを開く」「閉じている途中に〜」
      「開いて外す」「開いて閉じる」「用意し直すと開く」「用意し直すと接続する」「ワークスペース DB が無い」「開けるプラグインから無くなった名前」「後からつないだ通り道の開けなかった項目」
      「識別子で外す」「外した登録は用意し直しても無い」「用意し直して開いた項目を外す」「開けなかった項目を外す」「別の通り道から外す」「閉じると通り道の向こうのハンドルも閉じる」
      「開いている途中に閉じる」「外している途中に閉じる」「閉じた後に開く」。「開く口が空の DB を返す」は 3.5) のテストを
      `test/src/client-core/terminal.spec.ts` (と、中継サーバが要るものは既存のポートを持つ spec ファイル。新しいファイルなら `grep -rn startRelayServer test/src` で空いたポートを選ぶ) に置き、
      `pnpm run test` と `pnpm run test:yield` が通ることを確かめる。「開いている途中に閉じる」「外している途中に閉じる」は門で止める手順 (Decision 13。「開いている途中に閉じる」の `open` は本体の側で直接呼ぶ) で書き、
      本体の端末の層の `close` が途中の `open`・`remove` を待たないように一時的に変えると、`test` と `test:yield` の両方で落ちることを確かめてから戻す。
      `remove` の順を一時的に「DB を消してからハンドルを閉じる」に変えると、消す口の検査で落ちることも確かめてから戻す
- [ ] 2.5 operation の actor を core で返すテスト用のプラグインを `test/src/helper/plugin.ts` に足し、specs/workspace-handle の「用意し直した後も同じ actorId」「外して開き直すと新しい actorId」
      「用意し直してもログイン中のユーザが残る」「用意し直したハンドルでのログインも残る」「ログアウトも残る」「ログインの途中に閉じる」「閉じると ally から外れる」「閉じた後の呼び出し」のテストを
      `test/src/client-core/workspace.spec.ts` に置く。次の 3 つは、一時的に壊すと落ちることを確かめてから戻す: 「用意し直したハンドルでのログインも残る」(保存のリスナを `open` の経路でだけ足す)、
      「外して開き直すと新しい actorId」(端末の層が前の actorId を渡す)、「ログインの途中に閉じる」(門で止める手順。ハンドルの `close` がリスナをすぐに外すときと、
      端末の層が閉じたの知らせで保存のリスナを外すときの 2 つ。どちらも `pnpm run test` と `pnpm run test:yield` の両方で落ちること)。`pnpm run test` と `pnpm run test:yield` が通ることを確かめる
- [ ] 2.6 `client-web/src/host.ts` を Decision 11 のとおりにし (メモリの保存先の口、用意を待ってからつなぐ、用意で開いた項目にも失敗の知らせのリスナを足す)、client-web で `close` を使う箇所を `remove` に替える。
      `pnpm run type-check` と `pnpm run lint` が通り、`node client-web/scripts/browser-console.ts` (サンドボックスの外) でページのエラーが出ないことを確かめる
- [ ] 2.7 `document/architecture.md` の「端末固有の情報をワークスペース DB に持たない」「ワークスペースを開く関数とハンドル」の「状態」を更新し、
      登録・用意のときに開くこと・`remove` と本体の端末の層の `close` の判断を、前提・考え直す条件・守る仕組みとともに書く。`CLAUDE.md` の構成の `terminal.ts` と `test/src/helper/terminal.ts` の説明を直す。
      書いた内容が design の Decision 1・2・5〜8 と食い違わないことを読み比べて確かめる

## 3. 形式の記録

- [ ] 3.1 `client-core/src/plugin-format.ts` の JSON の値の比較を export し、`isSamePluginFormat` がそれを使うようにする (Decision 3)。`pnpm run test` が通ることを確かめる
- [ ] 3.2 `client-core/src/db-format.ts` に、持ち主の型、照合の関数 (すべて照合してから作る。作る経路か開く経路かを受け取り、開く経路で表が 1 つも無ければ何も作らずに DB が無いことを表す例外を投げ、
      記録の表が無くほかの表があるか、記録の表があって内部の持ち主の記録が無ければ、何も作らずに `FormatChangedError` を投げる。端末 DB は表が 1 つも無ければ作る経路として扱う)、`FormatChangedError` を置く (Decision 3)。
      内部の表の一覧 (`internal-tables.ts`) に、形式の記録の表 `table_formats` の定義と、DB の種類ごとの内部の持ち主 (持ち主・表と索引の名前・形式・作り方。形式は表と索引の名前を含む) を置く (Decision 15)。
      ログの形式は、`operations` の表と索引の DDL の組とコアの形式の版 (`core-format.ts` の `coreFormatVersion` を import する)
- [ ] 3.3 `operation-log.ts` の `adapt` が、内部の表の一覧のワークスペース DB の持ち主をすべて照合の関数に通すようにする (`initOperationLog` の `mode` を照合に渡す)。
      ログに、照合のトランザクションの store とプラグインの名前を受け取って operation があるかを返す関数を置く。`pluginManagerI` を `operationLogI` に依存させ、
      init の順を operationLog → pluginManager に替える (`workspace.ts`・`test/src/helper/client-core.ts`・`test/src/helper/c2c.ts`)。
      `test/src/client-core/plugin-manager.spec.ts` の、sqlStore と pluginManager だけでスコープを組むテストは operationLog も init する (組み立ての変更。期待値は変えない)。
      `plugin-manager.ts` の `getPlugins` を Decision 3 の順 (1.2 のたどる関数で集めて検査 → テーブル名の重なりの検査 → DB に触らない instantiate → 組の全体の照合と作成 → 名前と持ち主の表に載せる) にする
      (プラグインの形式は `describePluginFormat` に宣言した索引の提供者の名前 (名前の順、重なりを除く) を足したもの。記録にあって組にもそれまでに読み込んだものにも無い持ち主は違い。
      照合を通らなかった定義は「それまでに読み込んだ」に数えない。記録の無いプラグインの持ち主を作る前に、ログにそのプラグインの operation が無いことを、ログの関数で同じトランザクションで確かめる。
      `getPlugins` の照合は記録の表を作らず、無ければ例外を投げる。同じ pluginManager で実行中の `getPlugins` があれば、入口で例外を投げる)。
      instantiate はテーブルを作らない。
      テーブル名 → 持ち主の表は db-format の持ち主の型を使い、内部の表の一覧のワークスペース DB の表と索引の名前を初めから載せる。
      specs/plugin の「形式の記録の表と重なる」「ログの索引と重なる」「読み込みの途中に読み込む」のテストを既存のテーブル名の重なりのテストの隣に足し、既存のテストの期待値を変えずに `pnpm run test` と `pnpm run test:yield` が通ることを確かめる
      (変えなければ通らないなら、design の前提が崩れているので止めて報告する)
- [ ] 3.4 端末の層の登録の表の作成を照合の関数に通し、開けなかった理由を決める関数が、例外とその `cause` の連鎖から `FormatChangedError` を探して「形式の変化」(違った持ち主) に、
      DB が無いことを表す例外を「ワークスペース DB が無い」にする (Decision 1・3・7)
- [ ] 3.5 specs/db-format のシナリオのテストを `test/src/client-core/db-format.spec.ts` に置く (2 つ目のテーブルの作成が SQL の誤りで失敗するテスト用のプラグイン、新しい依存先を持つように変えた定義、
      依存先を外した定義、新しい索引の提供者を宣言するように変えた定義、版が 2 の item、repository の read と write のキーが重なるテスト用のプラグインを依存先に足した定義、
      記録の書き換えと消去、ログへの行の書き足しを使う)。
      あわせて specs/terminal の「開く口が空の DB を返す」のテストを置く
      (開く経路の照合が空の DB を初期化するように一時的に変えると落ちることを確かめてから戻す)。宣言の順だけを変えた定義で開き直すと開くことも確かめる。
      「ログの表の記録が違う」「ログの記録のコアの形式の版が違う」「ログの記録が無い」「記録の表が無く、ほかの表がある」「記録の表自身の記録が違う」は、理由が「その他の失敗」でなく「形式の変化」であることを確かめる。「宣言する索引の提供者が増える」は、提供者のテーブルも記録も無いことを確かめる。
      「テーブルの作成が途中で失敗する」は、照合の関数のトランザクションを一時的に外すと落ちることを確かめてから戻す。
      「照合の前に分かる読み込みの失敗」は、instantiate を照合の後に戻すと落ちることを確かめてから戻す。
      「記録の無いプラグインの operation がログにある」は、helper のログに行を書き足す口を使い、ログを確かめる検査を外すと落ちることを確かめてから戻す。
      「開いた DB の表と索引」(Decision 15) は、`operation-log.ts` に照合の外で `CREATE INDEX IF NOT EXISTS` の索引を足すと落ちることと、端末の層に照合の外で `table(def).init()` の表を足すと落ちることを確かめてから戻す。
      「端末 DB の記録の表が無く、ほかの表がある」は、端末 DB をいつも作る経路に入れるように一時的に変えると落ちることを確かめてから戻す。
      `pnpm run test` と `pnpm run test:yield` が通ることを確かめる
- [ ] 3.6 内部の表の形式の固定 (Decision 14、specs/format-lock の「内部の表の形式の固定」) を、既存の形式の固定の helper (`test/src/helper/format-lock.ts`) の仕組みで置く
      (持ち主と形式は内部の表の一覧 (`internal-tables.ts`) から DB の種類ごとに読む。違いと持ち主の追加は更新用の実行でも書き換えず、`byHand` の側の失敗にする)。
      見本のプラグインと見本の提供者を固定のテストの隣に置き、その記録 (組み立てた後の値) も同じ固定ファイルに同じ規則で持つ (specs/format-lock の「記録の組み立ての見本の固定」)。
      組み立てで足すキーの名前を一時的に変えると、`UPDATE_FORMAT=1 pnpm run test` でも落ちて固定ファイルが変わらないことを確かめてから戻す。
      `UPDATE_FORMAT=1 pnpm run test` で固定ファイルを作り、`operations` の DDL を一時的に変えると、また一覧にワークスペース DB の持ち主を一時的に足すと、
      `pnpm run test` も `UPDATE_FORMAT=1 pnpm run test` も落ちて固定ファイルが変わらないことを確かめてから戻す。
      `pnpm run lint` が通ることを確かめる
- [ ] 3.7 `document/architecture.md` に形式の記録の判断 (Decision 3・4・14。前提・考え直す条件・守る仕組み) を足し、「テーブルは作り直す」の「状態」を、検出して開かないことまで作ったと直す
      (作り直しで直るのはプラグインと提供者の記録の違いだけ、と書く)。内部の表の一覧と、照合の外の表を見つけるテスト (Decision 15) も書く。
      「導入していないプラグインの operation はやりとりしない」に、形式の記録がこの判断に依ること (Decision 3 の前提) を書く。
      `CLAUDE.md` の構成に `db-format.ts`・`internal-tables.ts` と内部の表の固定ファイルを足す。書いた内容が design と食い違わないことを読み比べて確かめる

## 4. 仕上げ

- [ ] 4.1 `pnpm run check` と `pnpm run test:yield` が通り、変更したファイルが `pnpm exec prettier --check` を通ることを確かめる。
      `node client-web/scripts/browser-console.ts --wait-for tagSample` (サンドボックスの外) で、形式の記録を入れた後の端末 DB とワークスペース DB の照合と登録が、
      メモリ上の sqlite-wasm でページのエラー無しに通ることを確かめる
- [ ] 4.2 `node test/src/script/mutate.ts --since <着手したときのコミット>` を走らせ、生き残った変異ごとに、spec のシナリオか architecture.md の判断に当たる振る舞いならテストを足し、
      そうでなければ理由を完了の報告に書く
- [ ] 4.3 `document/backlog.md` の「次に作る順」の 1 と [4] を更新する (A で済んだもの・B に残るもの (Worker・OPFS・タブの引き継ぎ・本体の喪失・`SessionEndedError` の写し・tsutil の消す API・
      用意が登録を待つことの考え直し・保存の失敗の知らせ・端末 DB を失ったことの検出・保存した接続の設定を入れ直す口・登録のプラグインを足す口・起動時の再試行の broken を画面が知る手段・パスワードを「保存しない」選択肢かマスターパスフレーズを入れるかの判断)・client-tauri の sqlcipher の項に、端末 DB も暗号化すること (保存したパスワードを守るため)・作り直しの change で形式の判定を絞ること・
      内部の表の分かっている変更と、その順 (design の「ユーザーが判断する点」の決定のとおり)・永続化を使い始めてから作り直しの change までの形式の変化の扱い (同じく決定のとおり))。
      `../tsutil/document/backlog.md` の `serializeTableDef` の直しの項に、`init()` の DDL と直列化の出力を組で固定するテストを足すことを書く (Decision 3 の前提)。
      書いた内容を design の Non-Goals と Risks と読み比べて確かめる

## Workflow follow-up

- 承認の後、`openspec-archive-change` で specs に反映してコミットする
