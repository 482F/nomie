# backlog

未着手の機能と、それぞれの未決事項。
確定した設計判断は `document/architecture.md`、実装済みの振る舞いは `openspec/specs/` にある。

ここの項目に取りかかるときは OpenSpec の change を起票し (`openspec-explore` → `openspec-propose`)、
未決事項をユーザーに確認してから実装する。完了したら該当する項目をここから消し、architecture.md の「状態」を更新する。
上にあるものほど優先度が高い。

[1]〜[5] は設計・要件の見直しで決めた段の番号で、architecture.md の「状態」から参照する。
[1][2] はプラグインの API を変えるので、message ([3]) より先に作った。
[3] の 3 より後の作る順は、下の「次に作る順」に従う ([4] の一部を [3] の 4 より前に出した)。

## 次に作る順

2026-11-15 の設計レビューで挙がった順を、2026-11-16 に採ると決めた。細部は「→」の先の節にある (各項目に「2026-11-15 の設計レビュー」と付けてある)。
済んだ項目はここから消す。

ワークスペースを開く関数とハンドル、端末の層、画面と本体の境は済んだ (2026-12-07。change `workspace-handle`。architecture.md の「ワークスペースを開く関数とハンドル」「画面と本体を分ける」)。
残りは次の順で作る (2026-12-03 にユーザーと確認):

1. 永続化 (→ [4])。2026-12-03 の explore で決めた向きの、端末の層の保存と形式の記録 (A。change `persist-terminal`) と、
   client-web で実際に永続化すること (B。change `persist-client-web`) は済んだ (どちらも 2026-12-14。
   architecture.md の「端末固有の情報をワークスペース DB に持たない」「DB ごとの形式の記録」「画面と本体を分ける」)。
   web 版は、ワークスペースごとのフォルダ (OPFS の `/nomie/workspaces/<フォルダの ID>`) にワークスペース DB・端末固有の DB・中身の DB を置き (2026-12-24。change `workspace-folder`)、本体を専用の Worker (`client-web/src/host.ts`) で動かす。
   1 つのタブだけが使い、後から開いたタブが引き継ぐ。登録は dev サーバの origin (`localhost:35942`) に残る。

   残りのうち、次の 5 つは画面と一緒に作る change に送った (2026-12-14 にユーザーが決めた。`persist-client-web` の Non-Goals)。
   change `ui-shell` (2026-12-15) では、5 つ目の「端末 DB の形式が変わった」ことを外枠に出すことだけを作った。ほかの 4 つと、消してやり直す口は、本体の側の口が要るので残す:
   - ~~保存した接続の設定 (URL・パスワード) を入れ直す口~~ (済み。2026-12-24。change `change-connection`。architecture.md の「ワークスペースを開く関数とハンドル」。名前は変えられない)
   - ~~登録のプラグインの名前を足す口~~ (済み。2026-12-25。change `ensure-plugins`。architecture.md の「ワークスペースを開く関数とハンドル」): 用意のときに、アプリが渡すビルトインのすべての名前のうち、登録に無いものを足して開く
   - ~~端末 DB を失ったことの検出~~ (済み。2026-12-24。change `workspace-folder`): フォルダの端末固有の DB を失うと、ワークスペース DB があれば「端末固有の DB が無い」登録を読めない項目として一覧に出て、外せる。
     残るのは、端末固有の DB を失ったワークスペースをデータを残したまま登録し直す口 (今は外すしかない。登録の行が無いので、接続の設定と actorId が分からない)
   - 起動時の再試行で broken になった operation を画面が知る手段: `openWorkspace` は、ハンドルが `broken` を中継するリスナを足す前に `retryUnapplied` を呼ぶので、
     前の起動で waiting だった operation が再試行で broken になっても知らせが出ず、前から broken の operation があることも画面は知れない (web 版も OPFS に置いたので、前の起動から持ち越す operation がある)。
     未適用の operation を状態として読める口 (通り道をつないだときの状態に含める) にするか、知らせを溜めておくかを、画面の要件で決める
   - 保存の失敗の知らせ: ログイン中のユーザの保存の失敗は `console.error` だけで、画面に知らせない。容量の不足など、知らせが要る場面を画面の要件で決める
   - 端末固有の DB の形式が変わったときにやり直す口: フォルダごとの登録を読めない項目 (「形式の変化」) になり、ほかのワークスペースは開ける (2026-12-24。change `workspace-folder`)。
     今できるのはその項目を外すことだけで、同期していない operation を失う。移行を書くかは、最初に形を変えるときに決める
     (自動で消して作り直す案は採らない。何を失うかを使う人が決めるまで何も消さない。`persist-client-web` の design の「ユーザーが判断する点」の 1)

   ほかに残すこと:
   - パスワードの暗号化と「保存しない」選択肢は、別の PoC で扱う (2026-12-14 にユーザーが決めた)。
     今はワークスペースとサーバのパスワードを、登録ごとに必ず平文で OPFS に保存する (同日にユーザーが受け入れた。ブラウザのプロファイルを読める者は、ワークスペース DB の中身も平文で読める)。
     Tauri 版は暗号文にした (2026-12-25。change `os-secret-store`)。ブラウザ版も、鍵の置き場所を決めれば同じ形式 (`client-core/src/registration-password.ts`) に入れられる
     登録の表の列の形は保存し始めたので、変えると形式の記録が見つけて、すべてのワークスペースが登録を読めない項目になる
   - 状態を受け取った後に本体の Worker だけが失われたときの検出: 今は検出せず、待っている要求は決着しない (状態を受け取る前の Worker の `error` は、つなぐ処理の失敗にしている)。
     PC の Chromium でそうなる経路は見つかっていない (Worker の中でメモリを使い切らせると、ページごと落ちた)。2026-12-14 にユーザーが範囲から外すと決めた。
     考え直す条件: 画面が生きていて本体の Worker だけが失われる場面が実際に見つかったとき。そのときの案は、起動ごとの名前のロックを本体の Worker が持ち続け、
     ページがそれを求めて喪失を検出し、待っている要求を `ResultUnknownError` にする (`persist-client-web` の design の「ユーザーが判断する点」の 3)
   - 前のタブを待つこと: 引き継ぎで、新しいタブの本体は前の本体が DB を閉じるのを待つ (`ifOpen: 'wait'`)。用意はすべての登録を待つので
     (`persist-terminal` で自信の無い点とした待ち方は、`persist-client-web` で考え直して待つままにした)、前のタブが凍結されているか、前の本体の閉じる処理が決着しないと、一覧そのものが出ない
     (前のタブを再読み込みするか閉じれば進む。閉じる処理が失敗したときは、前の本体が Worker を終えて手放す)。Chromium が実際に凍結するかは確かめていない (headless では CDP の凍結が効かなかった)。
     考え直す条件: 前のタブを待って一覧が出ないことが実際に起きたとき、登録が増えて用意が目に見えて遅いと分かったとき
     (項目に「開いている途中」を足すか、待たずに失敗にする。`persist-client-web` の design の Decision 4・6 と「ユーザーが判断する点」の 2)
   - 本体の Worker が生きていて、DB ごとの Worker だけが `error` を出さずに失われたときの検出: その DB の要求は決着しない (tsutil の backlog。`persist-client-web` の Non-Goals)
   - operationLog の直列化は「トランザクションが接続全体にかかる」ことに依存するが、テストは同期的な node:sqlite でしか走っていない (`SQL_YIELD=1` の条件で 1 拍待たせて補っている)。
     ブラウザでの確認 (`client-web/scripts/browser-check.ts`) で、OPFS の上の sqlite-wasm でも、待たずに並べた 10 個の operator がどれも resolve し、再読み込みの後に読めることを確かめた
     (割り込みの順は網羅しない。2026-12-14。change `persist-client-web`)
   - テストは node-sqlite で走るが、ブラウザの sqlite-wasm とはビルドの設定が違う。式の深さの上限 (node:sqlite は 10000、sqlite-wasm は 1000) と拡張 (FTS3・FTS4 は node:sqlite にだけある) は tsutil で揃えていないので、
     node-sqlite のテストで通る文がブラウザでだけ失敗しうる (渡せる値の数は、どちらも 32766 までに揃えてある)。テストを tsutil の `openSqliteWasmInThisThread` (Node で同じ wasm を動かす) で走らせると、この差もテストに出る
     (`persist-client-web` では揃えないと 2026-12-14 にユーザーが決めた。今のビルトインは FTS3・FTS4 を使わない。式の深さが 1000 を超える文が無いことは確かめていない)

   永続化を使い始めた (2026-12-14。B) ので、保存したデータに残る形は戻せない。`persist-terminal` の design の「ユーザーが判断する点」で挙げた扱い
   (2026-12-14 にユーザーが、design の勧める案のとおりと承認):
   - 内部の表 (ログ・記録の表・端末固有の DB の表) の分かっている変更は 2 つあった。「ログの索引」(→ 「同期の改善」) と、ワークスペースの ID (入れた)。
     永続化を使い始めたので、入れるときに移行を書くか捨てる (同期していない operation を失う)。
     tsutil の `serializeTableDef` の直し (直列化に `init()` の DDL の文を入れる。ログの DDL も同じ正規の形にする) は、tsutil の change `serialization-matches-ddl` で入れた
     - ログの索引は、入れるときに移行を書く (手元の DB だけで済む見込み)
     - ワークスペースの ID は入れた (2026-12-14。change `workspace-id`。サーバ (pinipi) が作ってログインで照合し、ワークスペース DB の内部の表 `workspace_identity` に保存する。architecture.md の「ワークスペースの識別子」)。
       既存のワークスペースは捨てた (2026-12-14 にユーザーが承認): それより前に作ったワークスペース DB は、識別子の表の記録が欠けて「形式の変化」で開けないので、一覧から外して登録し直す。
       - 識別子の不一致 (サーバでワークスペースを作り直した) から進む手段は「一覧から外して登録し直す」だけで、同期していない operation を失う。
         データを残したまま続ける手段は、必ず作る ([4] の「中継サーバの DB が無くても別のサーバに移る手段」)。
         client-web は接続の状態を表示しないので、不一致に気づかずに書き続けうる (2026-12-14 にユーザーが、表示を足さずに進めると決めた)
       - サーバの DB を失うと、すべての端末で、すべてのワークスペースが開けても接続できなくなる (識別子の不一致)。そのとき上の口が無ければ、同期していない operation を救えない
     - 後から足すことが決まっている内部の表 (端末固有の DB の下書き、ワークスペース DB の summary の索引用の表) は、足すと既存の DB で記録が欠けて開かない
       (端末固有の DB では、すべてのワークスペースが登録を読めない項目になり、外すと同期していない operation を失う)。下書きは、足すときに、移行を書くか、中身の DB のように別の DB にするか、「記録が無ければ空で作ってよい」内部の持ち主を一覧で許すかを決める。
       summary の索引用の表はログから計算し直す派生の情報なので、足すときにログから作る移行を書く
     - 内部の表の変化は、固定のテスト (`client-core/src/internal-tables.json`) が手で直すことを求めるので、気づかずに入ることは無い
   - ビルトインのプラグインの形式の変化で開けなくなることは、3 の作り直しで、テーブル定義の変更と type の追加では起きなくなった。
     今も止まるのは、type の版を上げたとき (古い版の operation がログにあれば。upcaster は [1]) と、type を消したとき (その type の operation がログにあれば) と、内部の表を変えたとき

2. ワークスペースの ID (→ [4])。済んだ (2026-12-14。change `workspace-id`)。常駐の端末は用意しないと決めた (2026-12-14 にユーザーが決めた。[4] の「常駐の端末」)
3. allow の規則と、テーブルの作り直しでの ignored の扱い。済んだ (2026-12-15。change `table-rebuild`。
   作り直しは状態を一から求め直し、message の `post` と tag の `saveTag` はログの順で前のものを残し、前のものが後から届いたら作り直す。
   形式の判定は、プラグインと提供者の記録の違いで止めずに作り直すように絞った。architecture.md の「テーブルは作り直す」「許可と表示の判定を分ける」)
4. その後に画面の change ([3] の 4)。検索の実行器は、画面を作り込む前に合成データで試す (→ [5])

pinipi のセッションの後始末は、永続化より前に、pinipi の change `session-end-cleanup` で直した (2026-12-09 に決め、同じ日に直した)。
終わったセッションの受信と記録は物理接続から外れ (GC のテストで確かめている)、応答待ちの要求は、セッションの終わりで `SessionEndedError` で reject される
(`relay` の宛先が応答の前に抜けたときは、`SessionEndedError` でなく、サーバのスタックトレースの文字列のエラー。`../pinipi/document/backlog.md`)。
nomie の `pnpm run check` は、その変更のあとも通った (`MaxListenersExceededWarning` も出なかった)。
nomie に残っていた、pinipi が応答待ちを reject しないことを前提にした記述と処理は、change `rely-on-session-end` で直した (2026-12-09。
取り寄せの応答待ちの打ち切りは pinipi に任せ、nomie はタイムアウトだけを持つ。architecture.md の「同期の追いつきの方針」)

順によらない項目: 読み込んでいないプラグインの operation の扱い、ログの索引、c2c の送信元 (→ 「同期の改善」)、対象と非目標 (→ 「ドキュメント」)。

鍵導出の修正は済み (2026-11-17。pinipi の change `workspace-key-derivation`。architecture.md の「サーバは中継のみ」)。nomie に残ること:

- ワークスペースのパスワードを、利用者に考えさせるか、生成して渡すか。人が考えた短いパスワードは、中継サーバ (とサーバに渡す値を見た者) に総当たりで当てられ、
  当てられると c2c の内容を復号される (`../pinipi/document/backlog.md` の「ワークスペースのパスワードからの導出の限界」)。
  「サーバは復号できない」を言うなら、総当たりに耐える長さのランダムな文字列を生成して、端末の間で受け渡す形が要る (URL での受け渡し (→ [3] の 4) と一緒に決める)
- ワークスペースの名前は、pinipi が NFKC に揃えてから使う (全角と半角の違う名前は、同じワークスペースになる)。名前でワークスペースを見分ける箇所
  (ワークスペースごとの DB ファイル、登録済みのワークスペースとの突き合わせ。→ [4]) は、pinipi の `normalizeWorkspaceName` (`@pinipi/client/workspace-secret.ts`) を通した名前で比べる。
  規則を nomie にもう一度書かない
- 接続のたびに、パスワードからの導出 (PBKDF2 の 600,000 回。Node と Chromium で約 36 ms、モバイルは未確認) をやり直す。再接続を作るとき (→ [4]) に、掛かる時間を実際の端末で確かめる。
  テスト全体は 1.6 秒から 3.6 秒になった (接続が約 66 回。回数をテストだけ減らす入口は作らないと決めた)
- Firefox・Safari・モバイルの端末では、導出の結果も時間も確かめていない。実際に使うブラウザと端末で、ワークスペースを本番として使い始める前に確かめる

## 守る仕組みの監査 (2026-11-16)

architecture.md の判断と CLAUDE.md の規約について、守る仕組み (型・lint・実行時の検査・テスト) が実在して違反を落とすかを確かめた。
方法: client-core の核に変異 (検査を外す、throw を消す、await を外す、比較を反転する) を 1 つずつ入れてテストが落ちるかを見る (当時の `test/src/script/mutate.ts`。2026-12-25 に @mizchi/mutator の `pnpm run mutate` に置き換えた)、
規約ごとに違反するコードを書いて lint と型検査が落ちるかを見る、コードを読む。
このとき入れた仕組み: 1 拍待つ条件でのテスト (`pnpm run test:yield`)、収束のテストの `forge` (ignored になる operation)、変異テストのスクリプト (CLAUDE.md)。

下は、守る仕組みが無いか足りないと分かったもの。1 項目が 1 つの作業の単位で、上から順に効果が大きい。
各項目の「確かめ方」は、直したことを示すテストかコマンド。直す前に落ち、直した後に通ること。

1. **ログに触る処理は `exclusive` の中で呼ぶ** (architecture.md の「consume の失敗の扱い」「変更の通知」)。守る仕組みは無い (`operation-log.ts` のコメントだけ)。
   operationLog の読むメソッド (`getSummary` / `getOperationsAfter` / `getUnapplied` / `getStatus`) と、取り出した writer のメソッドは、`exclusive` の外からも呼べる。
   今の呼び出し元 (`operation-sync.ts` の 3 か所、`plugin-runtime.ts`) はすべて `exclusive` の中で呼んでいる (2026-11-16 に grep で確かめた)。
   外から呼ぶと、他の処理のトランザクションの途中の状態を読むが、node:sqlite のテストでは起きにくい (1 拍待つ条件でも、割り込む側の処理がそのテストに無ければ出ない)。
   - その箇所だけの案: 各メソッドの先頭で「`exclusive` の区間が実行中か」を確かめて投げる (実行中の区間が別の処理のものでも通るので、取りこぼしがある)
   - 種類ごと防ぐ案: 読む手段と書く手段を、`exclusive(fn)` の `fn` の引数でだけ渡す (インスタンスからメソッドを消す)。区間を出たら使えなくする
     (`watch` の追跡用の面が、読む関数の終了後の呼び出しを reject するのと同じ形)。`exclusive` の外で呼ぶコードが型エラーになる
   - 確かめ方: `exclusive` の外で読むコードが型エラーになる (`@ts-expect-error`)。区間の後に持ち出した手段を呼ぶと reject する
   - 入れ子 (`exclusive` の中から公開面の core や operator を呼ぶと止まる) は、これでは見つからない。止まる代わりに例外にできるかは別に調べる
     (AsyncLocalStorage は Node だけ。ブラウザでは `AsyncContext` がまだ使えない。未確認)
2. **依存先 (pinipi、tsutil) を変えたら、利用側の check を通す**。tsutil の CLAUDE.md に規約があるだけで、pinipi には規約も無い。
   2026-11-17 に分かったこと: nomie の `pnpm run type-check` は `tsc --build` (増分) で、依存先のソースだけが変わったときは「最新」と判定して型検査をせず、終了コード 0 で終わっていた
   (増分の判定は、各プロジェクトの `include` のファイルの更新時刻だけを見る。pinipi の `connect` の引数を変えた直後に、`tsc --build` は通り、`tsc --build --force` は 2 件のエラーを出した)。
   `--force` を付けた (pinipi と tsutil は元から付けている)。下の案は、これとは別に残る
   実例: pinipi の `createWorkspace` の戻り値を変えた 2026-11-14 のコミットから 2026-11-16 まで、nomie の `pnpm run type-check` が落ちたままだった
   (`test/src/helper/c2c.ts`。nomie の architecture.md の「メンバーを外すときはパスワードを変える」も古いままだった。どちらも直した)。
   - 案: pinipi と tsutil の `check` の最後で、兄弟ディレクトリのうち自分を `link:` で参照するリポジトリの `check` を走らせる
     (利用側の名前を書かずに `../*/package.json` と各ワークスペースの package.json から探す。pinipi に nomie の名前を持ち込まない規約を守るため)
   - ユーザーの判断が要る: pinipi の check が nomie の作業中の状態で落ちることを許すか (落ちるのが正しいが、pinipi だけを進めたいときに邪魔になる)
   - 確かめ方: pinipi の公開している型を 1 つ壊して pinipi の `pnpm run check` を走らせると、nomie の型エラーで落ちる
3. ~~同じ ID を作る operation が 2 つ届いても、結果が届く順によらない~~ (済み。2026-12-15。change `table-rebuild`。
   message と tag の fixture に偽造した重なりを足し、ログの順で前のものを残す形にした。user の `register` は元から先勝ち)
4. ~~収束のテストの入力を広げる~~ (済み。2026-12-24。change `convergence-commands`。プラグインごとの commands から、3 つの端末の操作の列を seed ごとに作って確かめる。
   作り直した端末も比べる。architecture.md の「収束のテスト」)
5. **テストのポートを spec ファイルごとに手で分ける** (CLAUDE.md の「開発環境と検証」)。守る仕組みは無い (重なると、並列の実行でときどき落ちる)。
   `startRelayServer` がポート 0 で OS に選ばせて、決まったポートを返す形にすれば、規約が要らなくなる (pinipi のサーバがポート 0 と、決まったポートの取得に対応しているかは未確認)。
   - 確かめ方: 2 つの spec ファイルが同じ呼び方で中継サーバを立てても、並列の実行で通る。CLAUDE.md からポートの規約を消す
6. **ワークスペース DB には、全端末で同一になる情報だけを置く / consume は DB の外に作用しない / consume はログイン中のユーザに左右されない**。
   収束のテストが部分的に守る (fixture の 2 回の実行で乱数と時刻の持ち込みを、届ける順の比較で順への依存を見つける)。
   見つけられないもの: consume の中の `console`・`fetch`・event の発行のような DB の外への作用、どの端末でも同じ値になる端末固有の情報 (テストでは actor を固定している)。
   - 案: client-core の `plugin/builtin/` に限った lint (`no-restricted-globals` / `no-restricted-properties` で `Date`・`Math.random`・`crypto`・`fetch`・`console` を禁じ、
     ID を作る operation の関数だけを例外にする)。今 `crypto.randomUUID()` を使うのは `tag/index.ts` の operation の関数 (consume の外) の 1 か所だけ
   - 置けないもの: ビルトイン以外のプラグイン (他のパッケージ) には lint が届かない。そこは収束のテスト (`checkConvergence`) を通すことを求めるだけ
   - 確かめ方: ビルトインの consumer に `Date.now()` を書くと lint が落ちる
7. **`workspace.spec.ts` の「ワークスペースのログインが成功してから識別子の保存が終わるまで…」が、まれに落ちる** (2026-12-16 に `pnpm run check` で 1 回。単独で 6 回と、全体のやり直しでは通った)。
   落ちたときは、ally が受けた要求の順が `['getOperationsAfter', 'getPluginNames']` で、テストは逆の順を求める。
   見立て (コードを読んだだけで、順が入れ替わる瞬間は見ていない): `operation-sync.ts` の `addAlly` は `getPluginNames` を送り、続けて `enqueueFetch` から `fetchFrom` が
   `operationLog.exclusive` で summary を読んでから `getOperationsAfter` を送る。2 つは互いを待たず、pinipi の c2c の送信は呼ぶたびに別々に暗号化するので、ally に届く順は決まらない。
   - 先に決めること: この 2 つの順を、仕組みとして決めるか。決めないなら、テストは順を問わずに両方が届いたことだけを確かめる (今のテストは、決まっていない順を固定している)
   - 再現の手がかり: 単独では起きにくく、全体のテスト (`pnpm run test`) を繰り返すと、まれに起きる
   - 確かめ方: 順を決めるなら、`getPluginNames` の送信を遅らせても順が保たれるテスト。決めないなら、テストが順によらず通ること

## [1] operation の形式

change `operation-body-schema` と `operation-core-format` で作った (architecture.md の「operation の形式の版」)。
残りは、最初に版を上げるときまで後回しにしたものだけ。

- upcaster (古い版の body を最新の形にする) と、upcaster で書けない変更のための版ごとの consumer
- m3 (upcaster の網羅の検査)
- コアの版を上げるときのログの変換

## [2] プラグインの面と派生データの書き口

5 つの change に分けて、この順に作った (2026-11-10 の explore で決めた)。5 つとも済み。残りは下の箇条書きの未決事項だけ。
1 つ目の「プラグインの面」は change `plugin-faces` で作った (3 つの面、各部分を引数をとる関数に、定義の中のリポジトリ、
読み書きを分けたリポジトリと store による「書けるのは consume だけ」の実行時の検査、補完のテストの場所、他のパッケージで定義したプラグインの読み込みの確認)。
2 つ目の「派生データの書き口」は change `derived-index-writer`、3 つ目の「consume の結果」は change `consume-result`、
4 つ目の「tag の付け外し」は change `tag-attach`、5 つ目の「収束のテスト」は change `convergence-test` で作った。

1. ~~プラグインの面~~ (済み)
2. ~~派生データの書き口~~ (済み。change `derived-index-writer`: 索引の提供者 `defineIndex` と `.indexes` / `derived`、
   書き口の store による `source` の付与と主キー (`source`, `id`)、tsutil の複合主キー (今は `createTableDef` の作成時の指定 `primaryKey`。4 を参照)、searchable の提供者化、
   tag の `saveTag` が tag の operation だけを返す形、持ち主をまたぐ `references` の禁止。thumbnail の無い type の検出は [3] に残す)
3. ~~consume の結果~~ (済み。change `consume-result`: 4 分類 (applied / ignored / waiting / broken)、
   waiting は `throw new WaitingError(reason)` (helper の関数ではなくクラスを export。`throw` が読んで分かるため)、
   ログの `applied` 列を `status` 列 (4 値の文字列) に置き換え (移行は作らない)、waiting は受信のたび・broken は `retryUnapplied` だけで再試行、
   `.allow` (戻り値は `boolean | Promise<boolean>`。consume の中で検査 → allow → consumer の順)、拒否された operator の `NotAllowedError`、
   公開面の `can` (今の DB の状態で評価する。同じ呼び出しの前の operation の結果は見えない)、
   event は `operated` を `applied` (`{ operations, origin }`、受信分は 1 件のコミットごと) に統合し、失敗の event を `broken` にした。
   作り直しの replay で `applied` を出さないことは [4] で守る)
4. ~~tag の付け外し~~ (済み。change `tag-attach`: operation `attach(tagId, recordId)` / `detach(tagId, recordId)` (body は 1 組だけ)、
   (タグ, record) の組ごとの LWW (`tagRecords` の行に `attached` と最後に適用した operation の (`lamport`, `operationId`) を持ち、外した組も行を残す)、
   タグが未着なら consumer が `WaitingError` (allow は書かない)、core の `getTagsByRecordId`、`hasTag` の条件を `tagRecords.tagId` と `attached` に修正、
   `tagRecords` は `id` 列を持たず主キーが (`recordId`, `tagId`)。tsutil は `setPrimaryKey` を消して `createTableDef` の `primaryKey` にし、`id` 列の無い表を作れるようにした。
   record の存在は検査しない。alias と親子関係の operation、folder との関係、許可 (allow)、表示中の record をまとめて取る口は扱っていない)
5. ~~収束のテスト~~ (済み。change `convergence-test`: テストの helper `test/src/helper/convergence.ts` (`defineFixture` / `checkConvergence`)、
   fixture は 2 端末 (a, b) の公開面・`setUser`・双方向の `sync()` を受け取る関数、fixture の実行中だけ乱数と時刻を差し替えて決定的にする (2 回の実行を比べる)、
   届ける順はログの順の replay (基準)・逆順・固定の seed のランダムな順列と区切り (`CONVERGENCE_SEED` / `CONVERGENCE_ROUNDS`)・fixture の 2 端末・プラグインごとの replay、
   `retryUnapplied` を呼ばずに waiting と broken が残ることを違反にする (waiting の誤用の検出)、
   ビルトインのプラグインは `builtin/<名前>/convergence.json` に固定し、版とテーブル定義が同じまま固定の operation の replay が変わると更新用の実行でも書かずに失敗する。
   tag の fixture を作り、tag.spec.ts の手書きの収束のテストを消した。3 つ以上の端末と片方向の同期は、change `convergence-commands` の自動生成で足した)

- tag の要件: 各プラグインから tag に依存し、検索できる (note なら上部に一覧表示) 程度で良さそう。folder との関係は未決
- SQLite の authorizer で consume の間に書けるテーブルを限ること (テーブル名に持ち主の接頭辞が要る) は authorizer を前提にした話で、
  `EXPLAIN` の形では接頭辞は要らない (change `change-notification` で決めた。architecture.md の「変更の通知」)

## [3] message の縦の一本

5 つの change に分けて、この順に作る (2026-11-12 の explore で決めた)。すべて済み (2026-12-22)。
message の allow が使うのは operation の付帯情報の user (文字列か null) だけなので、message を user の一覧とログインより先に作った。

1. ~~message プラグイン~~ (済み。change `builtin-message`: 投稿 `post(text, tagIds)` (message の ID は operation の関数で UUIDv7 にし、tag の `attach` を tagIds の数だけ続けて返す)、
   編集 `edit(messageId, bases, text)` (版の ID は版を作った operation の id、bases は別の表 `messageVersionBases`、heads は読むときに SQL の `NOT EXISTS` で求め、
   表示する版は heads のうち (`lamport`, `id`) が最も後の版、heads が 2 つ以上なら競合。手元の `edit` は、bases が空か手元のその message の版でない ID を含めば reject)、
   論理削除 `delete(messageId)` (取り消しは無く、削除が常に勝つ。searchable から外し、削除後の `edit` も受け付ける)、
   `edit` と `delete` の allow (operation の user と投稿者が等しいときだけ。`post` が未着なら `WaitingError`)、
   core の `getMessage` / `getTimeline` (`before` / `after` のカーソル。返す順は古い順) / `getVersions`。
   timeline の各件に付いたタグをまとめて取る口は 4 で、画面の要る形を見てから決める)
2. ~~user の一覧とログイン~~ (済み。change `builtin-user`: DI スコープごとのログイン中のユーザの部品 `currentUser` (handle の規則 `^[a-z0-9][a-z0-9_-]{0,31}$` を検査) を operationLog と `can` が読み、
   user プラグインの `register` (先勝ち) と `rename` (後勝ち。`register` を待つ)、本人だけの allow、core の `getUser` / `getUsers` (handle の順)、ログインの関数 `login`。
   ログインは自己申告だけで、同じ handle は同じ人として併合する。永続化は [4]、退会は「他のビルトインプラグイン」)
3. ~~変更の通知と、それによる取り直し~~ (済み。change `change-notification`: client-core の部分だけ。
   公開面の core の呼び出しを 1 回ずつ operationLog の `exclusive` の中で行い (Promise を返す型にした)、operator は operation の関数の呼び出しから `exclusive` に入れた、
   plugin-runtime の `changed` (`exclusive` の 1 区間ごとに、applied になったプラグインの名前を 1 回。索引の提供者は載せない。`applied` は残す)、
   取り直しの口 `watch(plugins, fn, { next, error })` (追跡用の面は core だけ、依存は触ったプラグインと推移的な依存先、実行中の変化は結果を捨てて実行し直す)、
   読む範囲の検査 (`EXPLAIN` で文の読むテーブルを求め、core・query・operation は自分と推移的な依存先、consume と allow は自分だけ、提供者の query は提供者だけ。
   `initPluginManager` の `checkReadScope` で、test の helper は常に、client-web は開発時だけ有効)、テーブル名の重なり (ログの `operations` を含む) の読み込み時のエラー。
   テーブル名に持ち主の接頭辞は付けない)
4. 画面の土台。4 つの change に分けて、この順に作る (2026-11-14 の explore で決めた。決めたことは下の「決めた未決事項 (2026-11-14)」)。3 つ目まで済み。
   着手は「次に作る順」の 1〜3 の後 (2026-11-16。番号は、鍵導出の修正を消したあとのもの)。
   画面の土台が乗る「ワークスペースを開く関数とハンドル」と「DI と Vue」を [4] から前に出した
   (後から入れると、route の解決・`defineUi` に渡す公開面の出どころ・`watch` を包む composable の 3 か所を作り直すため)。
   thumbnail は [5] に移した (この段の一覧は message だけで、type の混ざる一覧が最初に現れるのは [5] のため)
   1. 済み (change `ui-workspace`、2026-12-15): Vue の provide/inject (端末の層と今のワークスペースの識別子を渡す) と、識別子から画面の側のハンドルを引いて `select` する composable
      (architecture.md の「DI と Vue」)。client-core の開く関数・ハンドル・端末の層は、change `workspace-handle` で先に作った (2026-12-07)。
      部品のテストは DOM を使わずに node の環境で mount する仕組み (`test/src/helper/vue.ts`) を置いた。境の知らせを本体の処理ごとにまとめた (閉じる途中の状態を画面に見せない)
   2. 済み (change `ui-shell`、2026-12-15): vue-router (hash history) と URL の組み立て・登録の探し方 (`client-web/src/shell/url.ts`。architecture.md の「ルーティングと URL」)、
      `#/` (一覧・開く・作る・外す。外すには確認が要る)、開いていないワークスペースの画面 (URL のサーバと名前を入れた開くフォーム)、名前だけで複数合うときに選ばせる画面、
      ワークスペースの外枠 (名前・サーバ・接続の状態・ログイン中のユーザ) とログインのダイアログ、つなぐ間・用意の失敗・閉じたときの全体の差し替え (architecture.md の「DI と Vue」)。
      `.vue` の型検査 (ルートの `type-check` を `vue-tsc --build` に)、DOM のテストの仕組み (`*.dom.spec.ts` を happy-dom で動かし、本体の側は `worker_threads` の Worker に分ける)。
      handle の規則を `client-core/src/handle.ts` に移した (画面のダイアログも使う)。見本のワークスペースを開く動作確認のページを外し、ブラウザでの確認は中継サーバを立てて開くフォームから開く形にした。
      ワークスペースの中の画面は、`message-timeline` を作るまで「この画面はありません」
   3. 済み (change `message-timeline`、2026-12-15): `defineUi` (名前 → プラグインの組 → 画面と引数の宣言、型付きの行き先 `target`、画面の部品を結ぶ `implement`)、
      宣言の composable (`usePlugins`・`useWatch`・`useParams`・`useCurrentUser`。どれも今の状態に追従する)、補完のテスト、UI プラグインの登録と画面の置き場所 (`ScreenHost.vue`)、
      message の core の `getTimelineRange` (カーソルの区間で読み直す)、message の UI プラグインの timeline の画面 (`@type:messages`、下端への追従、上端での読み足し、
      「新着 N 件」、読んでいる件の位置を保つこと、表示は 500 件まで) と投稿欄 (ログインするまで出さない。本文だけ。Ctrl/Cmd+Enter で送る)。
      `browser-check.ts` に timeline の場面と、1,000 件での読み直しの時間の計測を足した。
      backlog で決めた形から作らなかったもの: 各件を type で振り分けて描くこと ([5] に移した)、`link()` と使えないワークスペースでリンクを出さないこと (画面から別の画面へのリンクを作るときに)、
      timeline の各件の編集・削除の操作 (5 の 1 件の画面で)
   4. 済み (change `message-tags`、2026-12-15): タグの ID を名前から決める (`tag:` + 名前。同じ名前は同じタグ)、名前の規則と変換 (大文字と小文字を区別しない・NFKC・空白は `-`・長さの上限なし)、
      表示名 (最初の表示名は先勝ち、変更は後勝ちで最初の表示名に勝つ)、tag の `saveTag` と表示名の allow、tag の core の `getTagsByRecordIds`、`attachTagByName` と message の `post(text, tags)`、
      timeline の各件のタグ (`#表示名`) と投稿欄のタグ (1 つずつ確定するチップ、× で外す)。前の形 (ランダムな ID) のタグは作り直しで捨てる。
      作らなかったもの (行き先は下の「タグ」): 表示名を変える画面・色の変更・タグの補完・タグで絞り込むこと・表示名でタグを引く口
5. ~~1 件の画面~~ (済み。change `note-screen`、2026-12-22): UI プラグインを chat (timeline) と note (1 件) の 2 つにした (`message/...` の URL は `chat/...` に)、
   1 件へのリンク `r/<type>/<id>` (外枠の表で type の既定の見方の画面に置き換える。message は note)、timeline の各件の作成時刻を 1 件へのリンクに、
   note の閲覧・編集・削除 (画面の中で確かめる)・競合のまとめ (行単位の 3-way の案、印が残る間は保存させない、heads と祖先の本文を横に出す、届いていない版の知らせ)、
   未保存で離れるときの確かめ、timeline の読んでいる位置を URL の `at` に出すこと (上端の件の ID。下端での読み足し・500 件の上限で落とす側を最後に読み足した側で決める)、
   message の core の `getTimelineRange` の `side`。
   投稿の後のタグの付け外しは、1 件の画面に足した (2026-12-23。change `note-tags`。外すボタンと入力欄、ログイン中で削除済みでない件だけ。付けるのは tag の公開面を順に呼ぶ `addTagByName`)。
   残したもの: タグの入力の補完、下書きの保存 (新しいタブで件を開くと元のタブが使えなくなり、未保存の本文も消える)、
   Markdown の描画と note のリンク・バックリンク、type ごとの見せ方を選べる表、語の単位のマージ (改行の少ない文章で食い違いが多ければ)、
   途中の版が届いていないときの見かけの競合 (今は知らせるだけ)、追従に戻ったら `at` を外す今の形でよいか (試用してから)

- 決めた未決事項 (2026-11-12、explore でユーザーと確認)
  - ログイン前の操作や自動の取り込みで作る operation の user は null のまま (「人のユーザが居ない」を null で表す。予約の handle が要らない)
  - ユーザ ID は人が決める handle で確定 (2)
  - 他人の message: 表示は全員に可、編集と削除は投稿者だけ (「表示は可、許可は不可」)。
    投稿者が null の message は、user が null の operation だけが編集・削除できる (等しさで比べる)。自動の取り込みを作るときに見直す
  - 削除は取り消しの無い論理削除 (削除が常に勝つので、LWW の比較が要らない)
- 決めた未決事項 (2026-11-14、4 の explore でユーザーと確認)
  - route の細かい形: `#/w/<server>/<ws>/<UI プラグイン>/<画面>?q=...`。path が view (どう見せるか)、q が対象 (何を見せるか)
    - 一覧は query の結果で、type によらず全 record を含みうる (architecture.md の「チャンネルは query と投稿時のタグ」)。
      timeline は一覧の見せ方の 1 つで、UI プラグインの画面 (`#/w/<server>/<ws>` で timeline が開く形にはしない)
    - q が空なら全 record (チャンネルを q を空で登録すれば、全 record を一覧するチャンネルになる)。全 message の一覧は `message/timeline?q=@type:messages`。
      `@type:` は searchable の prefix で、値はテーブル定義の名前 (1 つのプラグインが複数の type を持てるため。RSS なら購読と記事)。
      4 で動く q は `@type:messages` だけ (中身は message の `getTimeline`)。それ以外の q (空の q を含む) は「検索はまだ使えない」と出す
    - `<server>` は scheme を落とした `host[:port][/path]` を 1 区間に符号化する (pinipi のワークスペース名は制約の無い文字列、サーバは `ws://` の完全な URL)。
      URL のサーバは登録済みのワークスペースと突き合わせる手がかり (登録していないワークスペースはパスワードが無いので URL から開けない) で、
      サーバと名前 → 名前だけ → 名前だけで複数ならユーザに選ばせる、の順に探す
    - 1 件へのリンクは `r/<type>/<id>` (type はテーブル定義の名前)。未着の record でも view が決まり、searchable を id で引かずに済み
      (主キーが (`source`, `id`) で、id だけでは一意でない)、searchable に登録しない type も開ける。テーブル名は形式の固定 (m2) で変更を検出する
    - `#/w/<server>/<ws>` は既定の画面 (今は `message/timeline?q=@type:messages`) に置き換える。どの画面かは client-web の組み立てに書く
    - 画面の view が URL に無いときは既定を補って URL を書き換える (共有した URL で同じ view が開くように)
    - 登録していないワークスペースの URL を開いたら、「開いていない」と出し、URL のサーバと名前を入れた「開く」フォームに案内する (パスワードはユーザが入れる)
    - ログインは route にせず、外枠のダイアログにする (ログインは端末ごとの状態で、共有する内容ではないため)。
      ログインしていない間は、投稿欄の場所に「ログインして投稿」を出す
    - 形だけ決めたもの: どの一覧にも当たらない画面 (RSS の購読の管理など) は UI プラグインの画面 (例 `rss/feeds`)、
      画面ごとの状態 (reader で選んでいる記事など) は画面の引数、ワークスペースを横断する一覧は `#/<UI プラグイン>/<画面>?ws=...&ws=...&q=...` ([5])
  - `defineUi`: 使う core のプラグインの宣言 (`defineUi().name(...).plugins({ ... })`) を小さなファイルに置き、部品は composable (`ui.usePlugins()` / `ui.useWatch()`) で
    今のワークスペースの型付きの公開面を受け取る (import が循環しない。props で渡す案は部品の側で型を書き直すので採らない)。
    composable は inject した識別子から端末の層の Map でハンドルを引き、`useWatch` は部品が外れたら止め、ワークスペースが変わったら購読し直す。
    画面ごとに URL の引数 (値は文字列) を宣言し、`useParams()` と `link()` を型付きにする。登録していない UI プラグインや画面の URL は「この画面はありません」。
    宣言したプラグインがハンドルに無いワークスペースでは、画面を「このワークスペースでは使えない」にしてリンクも出さない。
    UI プラグインの名前は UI プラグインの中で一意にし、予約語 (`r` など) と重ねない (登録時に検査)。core のプラグインと同じ名前は許す
  - ログインのダイアログは外枠に置き、ハンドルの `currentUser` と `login` で作る。UI プラグインはログイン中のユーザをハンドルから読む (`useCurrentUser()`)。
    UI プラグインにすると、投稿欄から user の UI プラグインを呼ぶための「UI プラグインどうしの依存」か「外枠への差し込み口」が要るので、それらは要るまで作らない。
    ユーザの一覧や表示名の変更の画面は、後で user の UI プラグインに作る
  - timeline: 各件を type で振り分けて描く (今は messages だけ。他の type は「表示できない record」と出し、[5] で thumbnail を差し込む)。
    (2026-12-15: change `message-timeline` では振り分けを置かなかった。`getTimeline` は message だけを返し、振り分けの先が 1 つしか無いため。[5] で type の混ざる一覧を作るときに置く)
    開いたら最新の 50 件を出して下端に合わせ、上に読み進めたら `before` で古い方を読み足す。下端にいれば新着に追従し、離れていれば「新着 N 件」(押すと下端へ)。
    `changed` では表示中の範囲を読み直す (編集と削除も反映する)。
    並びは作成時刻の順なので、後から同期されたオフラインの投稿は末尾でなく途中に入り、「新着 N 件」に数えない。途中に入ったものの印は未読と合わせて扱う
  - 投稿欄は本文だけにし、タグは 4 の change (`message-tags`) に分けた。
    タグの名前は一意でなく (`tags` の `name` に一意の制約が無く、`saveTag` は毎回新しい ID を作る)、`getTagByName` と `hasTag` は同じ名前のタグのうち 1 つだけを使う
    (`fetchTagByName` が先頭の 1 行を返す)。投稿欄で名前からタグを作ると、オフラインの 2 端末が同じ名前のタグを作ったときに 2 つのタグができ、検索で片方に付けた record が漏れる。
    扱い方の候補: タグの ID を名前から導く (user の handle と同じ考え。同じ名前は同じタグ) / 同じ名前のタグをまとめて引く
    (2026-12-15: change `message-tags` で、ID を名前から導く形にした)
  - 3 から残したもののうち、`watch` を包む composable と timeline の新着は 4 で作る。検索の「新しい結果 N 件」は [5] に移した (検索の画面が無い)。
    実行中の変化を捨て続けて結果が出ない場合の手当ては、受信が続く場合に起きたら足す (続けて捨てた回数で一度渡す、など)
- 未決事項
  - 未読: message を試用してから決める ([3] の 5 つの change には含めない)。候補は U1 (既読を operation にする既読プラグイン)
    - 理由: ワークスペース DB には全端末で同一の情報だけを置くので、`@unread` を SQL の検索条件にするなら U1 が素直。
      U2 (端末固有の保存先) は端末間で揃わず、検索と結合しにくい。U3 (ログとは別の CvRDT) は同期の仕組みが増える
    - Slack はユーザ × チャンネルの位置 (last_read) で持つ。nomie はチャンネルが無いので record ごと (メールの既読フラグに近い)。
      増え方は記録数 × ユーザ数で、ユーザ数は小さい
    - 減らす工夫: 自分の投稿は既読とみなす / 既読の id を溜めて 1 件の operation にまとめる /
      「ここより前はすべて既読」の位置 + その後の record ごとの既読 (位置より前の行は consume で消せる)。
      見積もり: 10 万件 × 3 人で、ログは 10 MB 余り (許容。cleanup は作らない)
    - 参考: Slack の「アクティビティ」はスレッドの途中の投稿だけを未読にできる (位置 + 例外の形に近い)

## [4] 使い始める土台

永続化・複数のタブ・常駐の端末・ワークスペースの同一性は、[3] の 4 (画面) より前に作る (「次に作る順」の 1 と 2)。

- 永続化した DB: 端末 DB とワークスペース DB の保存先の口と、DB ごとの形式の記録 (change `persist-terminal`)、client-web で両方の DB を OPFS に置くこと (change `persist-client-web`) は済んだ (どちらも 2026-12-14)。端末 DB は、ワークスペースごとのフォルダの端末固有の DB に分けた (2026-12-24。change `workspace-folder`)。
  残り (画面と一緒に作る change に送った口と検出、別の PoC の暗号化) は「次に作る順」の 1
- ~~テーブルの作り直し~~ (済み。2026-12-15。change `table-rebuild`。architecture.md の「テーブルは作り直す」。
  状態は一から求め直す、作り直しの replay では `applied` を出さず `changed` に作り直したプラグインを載せる、プラグインと提供者の記録の違いは止めずに作り直す)
  - ~~作り直しの速さ~~ (済み。2026-12-24。change `rebuild-in-one-transaction`。普通のプロファイルの OPFS で、1000 件の作り直しが 6.5 秒から 1.6 秒。原因は確定ごとの OPFS の flush と細かい書き込みだった)。
    残した案: 作り直しを開く処理の外に出して、待っている間の読み出しを待たせる (考え直す条件は architecture.md の「テーブルは作り直す」)
- ~~受信の速さ~~ (済み。2026-12-24。change `apply-received-in-one-transaction`。architecture.md の「consume の失敗の扱い」)。周ごとにまとめて確定する。
  普通のプロファイルの OPFS で、200 件が 1.2 秒から 0.5 秒、5000 件 (500 件ずつ) が 31 秒から 8 秒
  - 測り方の誤り: それまでの速さの数は playwright の `browser.newContext()` で測っていて、OPFS の書き込みが普通のプロファイルの約 50 倍遅かった
    (「200 件に 19〜23 秒」「投稿 1 件 約 62 ms」「1000 件の作り直しが 54 秒」など)。browser-check は普通のプロファイルで動かすように直した
- 投稿の速さは直さない (2026-12-24 にユーザーと決めた。1 件 約 6 ms)。使う端末 (Windows・Android) で最初に動かすときに、投稿の時間を測る。
  flush が 1 回 約 16 ms を超えると、考え直す条件 (投稿してから画面に出るまで 100 ms) に当たる
  - そのときの案は WAL (`locking_mode = EXCLUSIVE` にしてから `journal_mode = WAL`、`synchronous = FULL`)。確定ごとの flush が 6 回から 1 回になる。
    試作では、WAL にした DB を開き直せなかった (開く前に `locking_mode` の設定が要るとみている。未確認)。tsutil の保存先の開き方が変わる
- 取り寄せの中で、受信した operation の記録の確定か作り直しが失敗すると、どこにも知らせが出ない (2026-12-24 に設計の点検で見つかった。前からある)。
  `operation-sync.ts` の `runFetchQueue` が、`failed` を出さない失敗も捨てている
- 人への通知 (未実装) を作るときに決める: まとめた確定と `applied` の通知の間で落ちると、その周の分 (最大で 1 回の受信の 500 件) の通知が出ない
- 開くときの作り直しで出す `broken` が、どこにも届かない (2026-12-24 に設計の点検で見つかった。前からある)。`workspace.ts` は `retryUnapplied` を待った後で `broken` のリスナを付けるので、
  開くときの作り直しと再試行で broken になった operation は、画面にもコンソールにも出ない
- 端末固有の保存先 (architecture.md の「端末固有の情報をワークスペース DB に持たない」): 登録 (actorId・接続の設定とパスワード・開くプラグインの名前・ログイン中のユーザ) は、
  端末 DB の登録の表に置いた (2026-12-14。change `persist-terminal`。共通の JSON ファイルでなく sqlite にした)。それをワークスペースごとのフォルダの端末固有の DB に分け、プラグインの端末固有の値もそこへ移した (2026-12-24。change `workspace-folder`)。blob はワークスペースごとの中身の DB に置いた (2026-12-24。change `blob-store`)。残りは note の保存前の下書き (note の画面の頃)。
  端末固有の DB に表を足すときの扱いは「次に作る順」の 1
- ~~保存した接続の設定 (URL・パスワード) を入れ直す画面~~ (済み。2026-12-24、change `change-connection`: `#/` の一覧の項目の「接続の設定」)。残したこと:
  - **中継サーバの DB が無くても、別のサーバに移る手段** (要件。2026-12-24 にユーザーが、最終的には用意すると決めた。必ず作る。時期は未定)。
    中継サーバの DB は、pinipi がワークスペースの登録 (名前・パスワードを照合する値・識別子) を持つ SQLite のファイル (`SQLITE_PATH`) で、operation は入っていない。
    今は、このファイルを一緒に移さないと識別子が変わり、どの端末も同期できなくなる (端末のデータは残る)
    - 方式の候補 (どちらも未検討。pinipi の変更が要るかも確かめていない):
      (a) 端末が持つ識別子を新しいサーバに渡し、同じ識別子でワークスペースを登録し直す。端末の識別子は変わらず、ほかの端末は URL の変更だけで続けられる見込み。
      (b) 端末の側で新しい識別子を受け入れる
    - 論点: 誰が登録し直せるか。2 台が別々に登録し直したときにどうなるか。識別子の照合が防いでいること (捨てたワークスペースの operation が復活して混ざること) をどう守るか
    - 別に要るかもしれない場合: まだ一度もつながっていない登録を、同じ名前とパスワードのワークスペースがある別のサーバに間違えてつなぐと、そのワークスペースのものとして固定される
      (その先の operation と混ざるので、上の手段では素直に救えない見込み)
  - サーバにあるワークスペースのパスワードそのものを変える画面 (「メンバーを外すときはパスワードを変える」。pinipi の `changeWorkspacePass` は済み)。
    変えると、ほかの端末は断られて止まるので、それぞれで「接続の設定」から入れ直す。その案内と、変えた直後の失敗の扱いを決める
  - 同じ中継サーバの登録の設定をまとめて変える口。登録が増えて、1 つずつ変えるのが手間になったら考える
  - 確かめていない: ブラウザのパスワードの保存が、フォームのパスワードの欄を埋めないか (`autocomplete="new-password"` を付けた)
- ~~登録を外す画面~~ (済み。2026-12-15、change `ui-shell`: `#/` の一覧の項目ごとの「外す」は、失われるもの (ほかの端末が受け取っていない変更) を書いた確認を出してから `remove` を呼ぶ)
- 中継サーバの配置: 当面は、手元の PC 1 台で動かし、その PC と同じ LAN の PC だけがつなぐ (2026-12-16 にユーザーが決めた。readme の「sync PCs on the LAN」)。
  証明書は使わず、各 PC が画面を自分の `localhost:35942` で開いて、中継サーバに `ws://` でつなぐ。スマホは使えない。後で VPS に移すつもり
  - LAN の IP の `http://` で開いた画面は secure context でないので、Web Crypto・Web Locks・OPFS が使えず動かない (MDN の一覧で確かめた。実機では試していない)
  - 確かめていない: `http://localhost` の画面から `ws://<LAN の IP>` につなげるか (mixed content と Local Network Access)。ユーザーの PC で最初につなぐときに確かめる
  - スマホを使うとき: LAN の中で https が要る。案は、PC に Caddy を置き、自前の認証局の証明書で画面 (build したもの) と `wss://` を配り、各端末でその認証局を信頼する
    (2026-12-16 に出した。VPS に移すときは証明書の設定を変えるだけで済む)。別案の Tailscale の Serve は採らなかった (LAN の中に限るため)
  - VPS に移す前に要るもの: TLS の終端、公開するなら pinipi のログインの試行回数の制限とメッセージの大きさの上限 (`../pinipi/document/backlog.md`)。
    端末の側の URL とパスワードは「接続の設定」で変えられる (移す手順は readme の「move the relay server」)
- ~~自動の再接続~~ (済み。2026-12-16。change `auto-reconnect`。案 C は pinipi の change `connect-returns-connection` で入った。
  切断と、拒否でない失敗のあとに 1 秒から倍、最大 30 秒の間隔で接続し直す。試行は 15 秒で打ち切る。architecture.md の「ワークスペースを開く関数とハンドル」)
  - 実機で確かめる: ネットワークの切断とスリープのあとに接続し直すか。鍵の導出に掛かる時間 (モバイル)。
    - 握手に答えないサーバへの試行を打ち切ったときの TCP: Chromium 141 の headless shell で試すと、開く途中の `close()` で readyState は CLOSED になり、
      同じホストへの次の WebSocket はすぐ新しい TCP を開いた (次の試行は待たされない) が、打ち切った TCP は 30 秒たっても閉じなかった (2026-12-16。Node の WebSocket も同じく閉じない)。
      握手に答えないサーバに接続し直し続けると、30 秒に 1 本ほど閉じない TCP が残る。ブラウザがいつ閉じるか (と、ホストごとの本数の上限に掛かるか) は確かめていない。
      壊れたサーバでしか起きないので今は直さない。困るようなら、握手の失敗が続いたら間隔を延ばすか止めるかを決める
- ~~接続済みのまま応答しなくなった接続~~ (済み。2026-12-24。pinipi の change `liveness-check`。pinipi が 15 秒ごとに応答を求め、30〜45 秒何も届かなければ切断になるので、自動の再接続が働く。
  サーバも、居なくなった端末を同じように切り、ほかの端末の ally から外す)
  - 実機で確かめる: スリープのあと、背面のタブ、画面を閉じたスマートフォンで、つなぎ直すことと、生きている接続を切らないこと
- 今すぐ接続し直す操作 (画面のボタン): 作っていない (2026-12-16 に、カウントダウンとボタンは入れないと決めた)。要るようなら足す
- 登録済みのワークスペースを起動時にすべて開くことは済んだ (2026-12-14。change `persist-terminal`。用意が登録をすべて開くまで待つことは、change `persist-client-web` で考え直して待つままにした。考え直す条件は「次に作る順」の 1)。
  開く関数とハンドル、端末の層、ワークスペースを 2 つ開いて中継サーバ経由で同期するテストは、change `workspace-handle` で作った (2026-12-07)
- 複数のタブ: 決めた (2026-12-03 の explore)。Tauri 版はウィンドウを複数開けることが必須、web 版のブラウザのタブはできれば。
  DB と接続を持つ本体を 1 か所に置き、各ウィンドウの画面は通り道の向こうから使う (change `workspace-handle` で境を作った。architecture.md の「画面と本体を分ける」)。
  web 版は当面 1 つのタブだけが使い、後から開いたタブが引き継ぐ (2026-12-14。change `persist-client-web`。architecture.md の「画面と本体を分ける」)。Tauri の本体の置き場所 (隠したウィンドウか別のプロセス) と通り道は、複数のウィンドウを作るときに決める
  (1 つのウィンドウで web 版と同じ置き場所に置く形は、2026-12-25 に change `client-tauri-base` で確かめた。「client-tauri」)
  - web の複数のタブを同時に使うときに足すもの: 画面の文脈 (タブ) が閉じたことの知らせ (MessagePort には閉じたことを確実に知る event が無く、本体の通り道の集合に参照が残る)、
    境の両側のコードの版の照合 (同じページ・同じ Worker の組み立てでは常に同じなので、今は照合しない)
  - 本体のロックの名前 (`nomie:host`) を変えるときは、古い版のタブと新しい版のタブが同時にあっても両方が本体を持とうとしないように、同じ名前の期間を置く
    (DB のロックが同じ DB を 2 か所で開くことは防ぐが、後の本体は待ち続ける。守る仕組みは無い。`persist-client-web` の design の Decision 4)
- 常駐の端末 (2026-11-15 の設計レビュー)。中継サーバは保存しないので、同期は相手の端末が同時に接続しているときだけ進む。
  個人で複数の端末を使うと、同時に開いているのはふつう 1 台で、PC で書いたものがスマホに届かない。
  ブラウザの保存領域はブラウザの都合で消えうるので、耐久性も同じ弱点を持つ
  - 候補: 画面の無い Node のプロセスをワークスペースに参加させ、中継点とバックアップを兼ねる (client-core は node:sqlite で動く)。
    読み込んでいないプラグインの operation を捨てる今の作りでは、常駐の端末が全プラグインを読み込む必要がある (「同期の改善」)
  - 別案: pinipi に、暗号化したままの一時保管を足す (サーバが保存しない前提を変える)
  - 決めたこと (2026-12-14 にユーザーが決めた): 常駐の端末は用意しない。同期は 2 台が同時に接続しているときだけ進めば足りる。
    全プラグインを読み込むかどうかは運用で決め、読み込んでいないプラグインの operation は受け取らない今の作り (送る側が ally のプラグインの一覧で送り分ける) を続ける
    (「同期の改善」の「読み込んでいないプラグインの operation を捨てる作りの見直し」の候補は採らない)。
    ワークスペースの ID は常駐の端末と関係なく要るので、「次に作る順」の 2 として残す
  - この運用で残る弱点 (2026-12-14 にユーザーがすべて受け入れた): web 版のデータはブラウザの保存領域 (OPFS は標準ではベストエフォート) にしか無く、
    消されるとその端末にしか無い operation を失う (web 版は試用と割り切る。Tauri 版はデータのフォルダの sqlcipher に移した (change `tauri-data-folder`。Android の既定のフォルダはアプリの中なので、アンインストールで消える)。起動時にページで `navigator.storage.persist()` を求める。結果は問わず、消されうることは受け入れる。2026-12-14。change `persist-client-web`)。
    最後の 1 件の取り逃し (「同期の改善」) は、次に欠番に気付くかつなぎ直すまで届かない。
    後からプラグインを足すと、過去の operation を持つ端末と同時に接続する必要がある (仕様)

## [5] 検索

- 検索の実行器は済んだ (2026-12-16。change `search-executor`)。`pluginRuntime.search(tree, page)` が条件の木を `searchable_records` の 1 つの SELECT にし、
  (createdAt, id, source) の新しい順に件数とカーソルで区切って返す。searchable 自身の条件 (`type`・`createdAt`) は外側の表に直接掛け、
  ほかの表の条件 (タグなど) は `sr.id IN (SELECT …)` の ID の集合で引く (2026-12-16 にナンさんが承認した「CTE 固定」の読み替え)。
  解決できない葉は何にも一致せず `unresolved` に返り、条件の列は葉の query の読める範囲で検査する。
  searchable の (created_at, id, source)・(type, created_at, id, source) と tag_records の (tag_id, record_id) の索引を足した (tsutil の change `table-indexes`)
  - 索引が効くことを守る仕組みは無い (テストは結果だけを確かめる。実行計画は SQLite の版と統計で変わる)。
    実行器の SQL の形 (`client-core/src/search.ts` の `buildSearchSql`) か索引を変えるときは、
    `node test/src/script/search-bench.ts --plans --only exec` を node:sqlite と sqlite-wasm の両方で回し、
    下の数と計画 (type だけは `(type,created_at,id,source)` の COVERING INDEX、条件の無い一覧は `(created_at,id,source)`) から外れないことを確かめる
  - 本番と同じ (`ANALYZE` をしない) 10 万件の数 (2026-12-22、SQLite 3.54.1、node:sqlite / sqlite-wasm、中央値): 条件の無い一覧と type だけは、古い側・新しい側・500 件の範囲のどれも 0.1〜2.7 ms、
    多いタグ (全体の 2 割ほどに付く) は 10〜11 / 12〜19 ms、少ないタグは 0.6〜3 / 1.5〜4 ms、type と ID で 1 件は 4 / 6 ms (type の索引を全件読む)
  - 下の数は、台が測る前に `ANALYZE` をしていたときのもの。統計があると計画が変わり、多いタグは 3 倍ほど遅い (2026-12-22 に分かり、台の既定を本番と同じにした。比べるときは `--analyze`)
  - 10 万件の数 (2026-12-16、1 ページ 50 件、node:sqlite 3.50.4 / sqlite-wasm 3.54.1、中央値): 条件の無い一覧と type だけは深いカーソルでも 0.1〜0.3 ms、
    少ないタグは 0.8〜0.9 ms、多いタグ (全体の 2 割ほどに付く) は単独でも and / or でも 37〜63 ms (一致した全件の集合を作って並べるため)、
    type or 少ないタグは 0.2〜0.5 ms、type (少ない方) or 多いタグは 10〜15 ms
  - 一致の多い条件を EXISTS で確かめる形に切り替える使い分け (多いタグが 0.2 ms になる) は、実運用で遅さが見えてから (2026-12-16 のナンさんの「CTE 固定で実装し、実運用後にハイブリッドに」)。
    形を選ぶのは `buildSearchSql` だけで、プラグインの Queries と木と結果の形は変えずに足せる
- 検索の文字列とその解析は済んだ (2026-12-22。change `query-language`。architecture.md の「検索の文字列」)。残すこと:
  - 除外 (`-#a`)。文字列では先頭の `-` を空けてあり、実行器の木に否定が要る
  - `@created_at` のような `@名前` を足すこと。各プラグインが定義し、同じ名前を提供するプラグインすべての条件を or でつなぐ (file の `@size` と music の `@size` は実装が違う)。
    2 つ目の提供者が来たら、対応の表 (`client-core/src/query-language.ts`) をプラグインの宣言から集める形にする
  - 知らないテーブル定義の名前 (`@type:message`) は、「一致するものはありません」だけが出る。画面はどの名前が正しいかを知らない (境が type の一覧を渡していない)。
    type の一覧を画面に渡すとき (thumbnail の「record の type の宣言」) に、知らない名前を知らせる
- ~~本文の検索 (語で探す) と、その索引の提供者~~ (済み。2026-12-22。change `text-search`。architecture.md の「本文の索引」「検索の実行器」の部分一致)。
  提供者 `text` に message が表示する版の本文を書き、語は `contains` の葉になる。3 文字以上は FTS5 の trigram、それ未満は LIKE を 2000 行ずつに区切って集め、投稿と同期を止めない。
  3 文字に満たない語が 3 つ以上なら画面が知らせる。既存のワークスペースは開いたときに message を 1 回作り直す
  - 実行器の語の数 (`search-bench.ts --only 語:`。10 万件のうち message 8 万件、語の一覧から作った本文、1 ページ 50 件、2026-12-22、node:sqlite 3.50.4 / sqlite-wasm 3.54.1、中央値):
    3 文字以上の語 34 / 23 ms、まれな語 51 / 13 ms、2 文字と 1 文字の語 60 / 50 ms、よく出る語 and type 32 / 23 ms、よく出る語 and 多いタグ 57 / 41 ms、
    3 文字の語 3 つ 113 / 79 ms、2 文字の語 3 つ 182 / 147 ms。3 文字以上の語は全文索引の仮想表を引く (`--plans` の `SCAN text_records fts(text) VIRTUAL TABLE INDEX 0:M1`)
  - 作り直しの時間 (message の operation 1000 件): browser-check の OPFS で 40 秒が 61〜62 秒、node:sqlite で約 2 秒が約 2.5 秒。
    投稿も OPFS で 1 件あたり約 50 ms が約 71 ms になる (全文索引の書き込み)。作り直しはその後で速くした。どちらの OPFS の数も、測り方のために大きく出ている ([4] の「受信の速さ」)
  - 残すこと: 語の一致した箇所の強調、関連度の順、除外 (`-会議`)。2 文字以下の語を索引で引くこと (下の fts5vocab の案)。
    考え直す条件: 実際の本文で、短い語の検索で投稿が目に見えて遅れるとき、または区切っても検索そのものが遅いと感じるとき
  - 本文の索引は FTS5 の trigram と、3 文字に満たない語は LIKE にする方向 (2026-12-16 のナンさんの問い「1 文字ずつの方だと trigram よりは遅くなる想定ですよね？
    であれば trigram にしますか」による。それまでの案は、1 文字ずつを符号位置の語にした FTS5)。
    ひらがなの多い合成の本文 (`search-bench.ts --text kana --only 本文`。名詞・助詞・動詞・語尾をつないだ文を 1〜4 個、10 万件のうち message 8 万件、本文 8 MB) で、
    実行器と同じ `sr.id IN (…)` の形で 50 件を引いて比べた (2026-12-16、node:sqlite 3.50.4 / sqlite-wasm 3.54.1、中央値):
    - 多く出る文字だけの 3 文字以上の語 (「ている」「ました」「ということ」「かもしれない」。どれも本文の 15% ほどに出る): trigram 42〜45 / 30〜32 ms、
      1 文字ずつ 46〜50 / 35〜39 ms、符号位置の語 47〜49 / 35〜38 ms。trigram が 1〜2 割速い。どの形も時間の多くは、一致した全件の集合を作って並べることにかかる
    - 少し出る語 (「書いている」0.8%): trigram 2.9 / 3.4 ms、1 文字ずつ 5.9 / 7.1 ms。まれな語 (「資料を確認」4 件): trigram 0.1 / 0.3 ms、1 文字ずつ 1.0 / 1.7 ms。
      どの文字も多く出るので、1 文字ずつの形は語の文字ごとの長い位置の列を突き合わせる分だけ遅い
    - 3 文字に満たない語を LIKE で引く: 「て」(67%) 137 / 86 ms、「てい」(29%) 76 / 50 ms、「設計」(10%) 59 / 32 ms (集合の形)。1 文字ずつの FTS5 も同じくらい (159 / 105、93 / 60、30 / 20 ms)。
      LIKE を EXISTS の形にすると、node:sqlite は 1 件ごとに全件を読み 1.6〜13 秒かかる (sqlite-wasm は 18〜33 ms)。短い語の LIKE は集合の形で引く
    - 索引の大きさは trigram 13.9 MB、1 文字ずつ 10.6 MB、符号位置の語 11.1 MB。作成は 0.6〜1.3 秒
    - 合成の文は語の種類が少ない。実際の本文 (長さ・語の散らばり) では測れていない
  - trigram と LIKE は空白も 1 つの文字として扱うので、1 文字ずつの形で起きた空白をまたぐ一致 (「設計 実装」に「計実」が一致する) は起きない。
    trigram は英字の大文字・小文字をそろえるが、全角と半角はそろえないので、本文と語を NFKC にしてから入れる (LIKE の側も同じにそろえる)
- 検索を画面から使うことは済んだ (2026-12-22。change `search-timeline`。architecture.md の「変更の通知」「検索の実行器」「UI 側のプラグインと描画用プラグイン」): 結果の取り直し、境の検索、
  `q` の検索の結果を描く timeline、検索欄、タグのリンク。message の `getTimeline` は画面では使わない (message だけを読む口として、テストとブラウザの確認用のページが使う)。残すこと:
  - 入力の補完 (`#` の後のタグ、`@` の後の名前)
  - 1 回の読み直しは検索 3 回 (表示する範囲・古い件の有無・新着の数) で、変化のたびに全体を読み直す。検索は読み込んだすべてのプラグインの変化で読み直す。遅くなったら減らす
- ワークスペースを横断する検索 (architecture.md の「ワークスペースを横断する検索」)。各ワークスペースの結果を (createdAt, id, source) で k-way merge する。
  一覧の URL は `#/<UI プラグイン>/<画面>?ws=<server>/<ws>&ws=...&q=...` (形だけ決めた。[3] の「決めた未決事項 (2026-11-14)」)
- thumbnail (architecture.md の「1 件の開き方 (view) と thumbnail」) を [3] の 4 から移した (2026-11-14。[3] の 4 の一覧は message だけで使い手が無いため)
  - record の type の宣言 (client-core)。searchable の `put` の引数をその宣言に限る (型と実行時。change `derived-index-writer` の design の Risks に残した、
    自分の別のテーブルを渡しても落ちない穴)。宣言の形は、searchable を type によらず読む口と一緒に決める
  - UI 側の thumbnail の登録 (`defineUi` で table の定義ごとに 1 つ) と、thumbnail の無い type の検出 (組み立ての型エラーと、開発時の起動時のエラー)
  - timeline の type による振り分け (`TimelineItem.vue`。message 以外は「表示できない record」) に thumbnail を差し込む
- 投稿のあと、新しい record がチャンネルの query に一致するかを確かめ、外れたら投稿欄で知らせる (「チャンネルは query と投稿時のタグ」)。
  今の投稿欄は message の一覧 (`@type:messages`) でだけ出す
- 一致は ID で決めるので、source をまたいで同じ ID のレコードは、タグなどほかの表の条件にどれも一致する (`tag_records` が source を持たない)。
  1 つの文に渡せる値は 32766 個まで (tsutil) で、`hasTag` の子孫のタグが多いと超えうる
- 合成データで試した結果 (2026-12-16、実行器を作る前。`test/src/script/search-bench.ts`、10 万件、node:sqlite 3.50 と sqlite-wasm 3.54、中央値。新しい方から 50 件)
  - 今の表 (主キーと一意の組だけ) では、どの検索も全件を読んで並べ替える。条件の無い一覧でも 20〜50 ms
  - 索引 `searchable_records (created_at, id)`・`(type, created_at, id)` と `tag_records (tag_id, record_id)` を足すと、
    条件の無い一覧・深いカーソル・`@type` は 0.1 ms 前後。tsutil の表の定義は主キーと一意の組しか持てないので、索引の宣言が要る
  - 条件の形は、一致の多さで速い方が入れ替わる (索引あり)
    - CTE (と同じ働きの `IN`) は一致した全件を作って並べるので、一致の少ない条件は 1 ms、多い条件 (全体の 2 割ほどに付くタグ) は 35〜60 ms
    - searchable を時刻の順に読んで EXISTS で確かめる形は、多い条件は 0.2 ms、少ない条件は 9〜21 ms。
      索引の無い表で EXISTS に LIKE を置くと、node:sqlite は 1 件ごとに全件を読み、2 万件で 52 秒かかった (sqlite-wasm は自動の索引を作り 40 ms)。
      エンジン (版) で実行計画が変わる
    - 組み合わせ (and / or) は CTE の形で 12〜110 ms
  - 本文の LIKE は条件の形によらず 35〜85 ms で、何文字の語でも引ける。FTS5 の trigram は node:sqlite と sqlite-wasm の両方で使え、まれな語は 0.1 ms、
    よく出る語は 45〜70 ms (一致した全件を並べるため)。trigram は 3 文字に満たない語を MATCH で引けず 0 件になる
    (「設計」「会議」のような 2 文字の語は LIKE に戻す。FTS 表に LIKE で 75〜110 ms)
  - 1 文字でも引きたい (2026-12-16 のナンさんの要望)。本文を 1 文字ずつ空白で区切って FTS5 (unicode61) に入れ、語は文字の並びの phrase で引くと、
    1 文字・2 文字の語も引ける。まれな語は 0.1 ms、よく出る語は 45〜80 ms (trigram と同じ)。索引は本文 9.3 MB に対し 15 MB (trigram は 28 MB)。
    作成は 0.7〜1.1 秒。区切りの空白も区切りになるので、空白をまたぐ並び (「設計 実装」の「計実」) にも一致する (空白の代わりの記号を挟めば避けられる)。
    unicode61 は英字の大文字・小文字をそろえるが、全角と半角はそろえない (入れる前に NFKC にする)
  - 空白をまたいだ一致を避ける形: 1 文字ずつを符号位置の語 (`u` + 36 進。NFKC と小文字にしてから) に変えて FTS5 (ascii) に入れると、
    空白や記号も 1 つの語になるので「計実」は「設計 実装」に一致しない。速さは 1 文字ずつの FTS5 と同じで、索引は 16.7 MB
  - trigram で 1・2 文字を引く形 (本文の末尾に 2 文字足し、短い語は fts5vocab から「その語で始まる trigram」を集めて OR にする。
    https://www.space-i.com/post-blog/sqlite-fts-trigram-tokenizerでunigram＆bigram検索までサポート-日本語全文検索/) も同じ速さで引けた。
    索引は 28.7 MB。合成データは語の種類が少なく trigram が 2,102 種しかないので、実際の本文では 1 文字の語の OR が数千に広がりうる (測れていない)
- タグ ([3] の 4 の change `message-tags` から残したもの)
  - タグの表示名を変える画面 (core の `rename` はある)。タグの色を変える口と画面 (`saveTag` の色は先勝ちで、投稿欄で作ると空)
  - 投稿欄のタグの補完 (手元のタグを名前と表示名で探す)。表示名でタグを引く口 (今は名前でだけ引ける)
  - タグで絞り込むことは済んだ (2026-12-22。change `search-timeline`)
  - 名前の変換 (NFKC と大文字・小文字) は JavaScript の実装 (Unicode の版) で結果が違いうる。違う端末が同じ入力から違う名前を作ると、その文字についてだけ 2 つのタグができる
    (収束は崩れない。node と chromium では網羅で同じ結果を確かめた。Firefox と Safari は確かめていない)

## 許可 (allow) の規則と収束のテスト

2026-11-15 の設計レビューで挙がった。

- allow だけを変えると、変える前に受けた端末と後から参加した端末で結果が分かれる (ignored は再試行されず、allow は形式の記録に入らない)。
  今は「allow を変えるときは版かテーブル定義も変えて作り直しを起こす」を architecture.md に書いて点検で守っている。検出する仕組み (allow の関数の形を形式に含める、など) を作るか決める
  (2026-12-15、change `message-tags` の点検で挙がった)

- ~~allow が読んでよい状態の規則を spec に書く~~ (済み。2026-12-15。change `table-rebuild`。spec `operation-permission` と architecture.md の「許可と表示の判定を分ける」。
  allow が読むのは、operation 自身と、一度書いたら変わらない事実だけ。重なりはログの順で前のものを残し、前のものが後から届いたら作り直す)
  - 残り: 後から変わる状態 (チャンネルの参加者、退会) で拒否したいときの形 (allow でなく consumer で決める、など)。チャンネルと user の退会の change で決める
- ~~収束のテストの fixture に、ignored になる手順を入れる~~ (済み。message の fixture は他のユーザの編集と削除 (ignored) を持つ。
  2026-12-15 に、message と tag に同じ ID を作る operation の偽造も足した)
- ~~同じ ID を作る operation が 2 つ届いたときの決め方~~ (済み。2026-12-15。change `table-rebuild`。message の `post` と tag の `saveTag` は (`lamport`, `id`) の小さい方を残す。
  限界: 小さい `lamport` を付けた `post` を作れる不正な ally は、既存の message の投稿者になれる。どの端末でも同じ結果になる)
- ~~収束のテストを広げる~~ (済み。change `convergence-commands`。3 つの端末と、操作の列の自動生成)

## チャンネル

[5] の後に作る。

- channel プラグイン: チャンネルの一覧 (パブリックとプライベート)。設定の画面で、付けるタグの初期値を query の最初のタグにする
  (architecture.md の「チャンネルは query と投稿時のタグ」)
- 未決: プライベートなチャンネルに投稿した message を、他の人の画面に出さないようにするか。
  するなら読めるユーザを message に持たせ、post の版を上げ、upcaster で古い版を「全員に見える」にする (「プライベートなデータは画面で絞り込む」)

## 遅延読み込みと添付ファイル

土台は済んだ (2026-12-24。change `blob-store`。architecture.md の「大きい中身は blob にしてログの外に置く」)。使うプラグインがまだ無いので、画面に見える変化は無い。続きは次の順:

1. ~~複製の検出~~ (済み。2026-12-25。change `clone-detection`。architecture.md の「端末固有の情報をワークスペース DB に持たない」): 登録の行に端末の印の写しを持ち、用意のときに違えば actorId を振り直す。
   印で見つけるのは Tauri の PC 版のデータを別の PC に写した場合だけ。ほかの写し方と巻き戻しは「同期の改善」の「同じ (actor, seq) の食い違いを同期で見つける」。
   パスワードの置き場所は「client-tauri」に移した。前の版の端末 DB (`/nomie/terminal`。平文のパスワードを含む) は、残すと 2026-12-25 にユーザーが決めた (起動時に消す処理は足さない)
2. ~~登録にプラグインを足す口~~ (済み。2026-12-25。change `ensure-plugins`): 用意のときに、ビルトインのすべての名前のうち登録に無いものを足して開く。足したプラグインの過去の operation は、つながったときの取り寄せで届く。
   外す口と、ユーザーが選んで入れる口は作っていない (将来の余地は ensure-plugins の design に書いた)
3. ~~file プラグイン~~ (済み。2026-12-25。change `builtin-file`。architecture.md の「大きい中身は blob にしてログの外に置く」): ファイルの record (名前・大きさ・元の更新日時・元の作成日時 (取れるときだけ)・中身) と、任意の record への付け外し、足した人だけが消せる。
   中身のバイト列から取れない情報だけを持ち、元と同じファイルに戻せる。種類 (MIME) は持たず、拡張子から決める。message の `post` の body は変えず、message を消しても添付は消さない
   - ファイルはメッセージの一形態にはしない (メッセージにすると物理削除ができなくなる)
4. **画面**: 添付の選択と D&D、timeline と note での表示、取り方の設定、進み具合、まとめて読み込む・消すボタン (チャンネルの画面ができるまでは検索の結果に置く)
   - ファイルの名前の検索 (本文の索引 `text` に名前を載せる)。message を消すときに添付も消すかを、確かめのダイアログで選べるようにするか
   - 保存の口: 名前に `/` や `..` などがあっても保存先の外に出さない。ブラウザのダウンロードは日時を付けられない。Tauri 版で元の更新日時と作成日時を付けられるか、作成日時を取れる入り口 (Tauri のファイルの選択) を作れるかを確かめる
   - Android の webview で File の `lastModified` に何が入るかを確かめる
   - Tauri の画面も webview なので、D&D は HTML5 の D&D で受ければ File で扱える見込み (Tauri のウィンドウの設定による。未確認)
5. **Tauri の従量制の判定** (→ 「client-tauri」)
6. **image か media のプラグイン**: サムネイル・EXIF・曲名などを扱う (2026-12-25 のユーザーの指示: file はサムネイルや EXIF を持たない)。file のファイルを参照する
   - 中身の読み取り (サムネイルや曲名など) は、中身を足した端末で operator を呼ぶ前に 1 回だけ行い、結果を operator の引数で渡す (consume は blob を読まない)。
     プラグイン固有の処理 (mp3 の解析を wasm か rust で、など) は、UI プラグインが要る interface を宣言し、アプリの組み立て (client-web / client-tauri) が登録時に実装を渡す
   - 決めること: サムネイルの大きさと形式と置き場所 (body に入れるか、blob にするか)。file の change で測った値: 長い辺 64 px の JPEG (品質 0.6) の data URL は、写真で約 2,200 文字・図で約 1,500 文字・乱雑な画素で 3,247 文字 (Chromium)

考え直すかもしれないこと:

- 空きが 1 GiB を切った端末では、手元に無い画像を 1 枚開くこともできない (投稿を書く場所を守るため)。空きの少ないスマホで困るなら、開くときだけ下限を下げる
- 中身の書き込みが失敗しないままディスクが尽きると (ほかのアプリが埋めた、入れた中身がちょうど収まった)、予備の 32 MiB を持ったまま、投稿も、中身を消して空けること (`evict`) も失敗する。
  ログと端末固有の値の書き込みの失敗でも予備を放すには、tsutil が容量の不足をほかの失敗と見分けて返すことと、放した分を取り寄せがまた取らない決まりが要る
- 中身の DB を捨てて作り直す (`blobs.discard()`) 途中でアプリが落ちると (消してから書き戻すまでの間)、取り方の設定と「消したので取らない」の印を失う
- `weakmap` のような「参照はしているが必要としていない」参照: 使い道が出たら足す (2026-12-24 にユーザーと、今は要らないと決めた)
- まだどの端末にも渡っていない中身を守ること: 入れない (2026-12-24 にユーザーと決めた。「渡った」の決まりと更新が要り、得るものに対して重い)
- 1 台が何台もの端末に同時に渡すと、上りに溜まる。端末が増えて投稿の遅れが気になったら、渡す側で抑える
- blob の中身の全文索引を operation に入れるか、端末固有の索引にするか (consumer は blob を読めない)

## 他のビルトインプラグイン

- reaction。file は済み (「遅延読み込みと添付ファイル」の 3)。message は file に依存しない (付け外しは file の側に持つ)
  - リアクションは reaction プラグイン経由で `records_reactions` テーブルに保存し、`@has:reaction:` で検索できるようにする
  - リアクションは、ファイルと同じ構造 (登録した絵文字を参照する) にもできるが、特別扱いした方が良さそう
  - 付け外しの連打は画面でまとめる (architecture.md の「UI 側のプラグインと描画用プラグイン」)
  - 未決: 依存の向き (message → reaction) を、汎用的な機能を contribution で足す形 (「任意の record に使える汎用的な機能」) と合わせて見直すか
- user の退会 (一覧から外す)。change `builtin-user` の範囲外にした。外したあとに遅れて届いた `register` で戻らないよう、行を残して印を付ける形
  (tag の付け外しと同じ) と、退会したユーザの message の表示を決める
- 任意の record に使える汎用的な機能 (TODO、バッジなど)。形は architecture.md の「任意の record に使える汎用的な機能」

## 送り手 (change sender の続き)

- 宣言する type の点検: 送り手に送らせてよいと宣言する最初の type (RSS) の change で、その type が新しい record を作るだけで、既存の record (ほかの人のものも、同じ handle の前の送り手のものも) を書き換えないことを点検する。
  送り手の lamport は seq と同じで、メンバーの lamport と大小が決まらないので、書き換える type では後勝ちが崩れる。body に中身 (blob) の番号を持たないことも点検する (送り手は中身を運べない)
- Android の取り込み (change `android-drop-crypto`。`android-sync-engine` の後): QuickJS の本体の `crypto.subtle` の polyfill に X25519 と Ed25519 を足す。最初に Rust の crate と moto g24 での速さを確かめる
- パスワードを生成する機能を、最初の送り手を VPS に置く前に作る (送り手と中継サーバが同じ VPS なら、その VPS を破った者はサーバの材料で短いパスワードを総当たりできる)
- 確かめの残り: web 版の確認 (`browser-check.ts`。サンドボックスの外) と、Windows の Tauri 版 (WebView2) で投函を取り込めること
- 捨てた投函 (`dropRejected`) と読めなかった投函 (`dropsMissed`) の画面での扱いは、`broken` と一緒に決める (今はハンドルの event だけ)
- 取り込めるか (`dropIntakeState`) は変わっても知らせが無く、送り手の画面は一覧を読み直したときに写す
- 取り消すと、取り消しの前に投函されてまだ取り込んでいないものも捨てる (いつ資格が奪われたかを端末は知らないため。決めた限界)
- 送り手の DB のファイルを写して 2 つの送り手で使うと、同じ seq の別の operation ができ、受け手は重なりとして黙って捨てる (端末の写しと同じ。「同期の改善」)。DB を失ったら登録し直す
- パスワードを変える画面 ([4]) を作るときに、変えたあとですべての送り手の `sender.revoke` を記録する (パスワードを変えると投函口の登録が消え、送り手は「外れた」と出る)
- 送り手の seq の欠番を飛ばすか: 取り込める端末が 30 日つながらないと、その送り手の後の operation が、投函口から直接取り込まない端末に広がらない。実際に起きたら考える (change `sender` の判断の点 6)

## 同期の改善

- 同じ (actor, seq) の食い違いを同期で見つける (change `clone-detection` の design の「ユーザーが判断する点」の 7。2026-12-25 にユーザーが、その change ではしないと決めた)。
  端末の印で見つけられない写し方 (ディスクごとの複製、同じ PC の別のユーザー、ブラウザのプロファイル) と、同じ端末で古い写しに戻すこと (バックアップからの復元、VM の巻き戻し) で、
  2 つのログが同じ actorId で書くと、同じ (actor, seq) の別の operation ができ、summary の差分ではやりとりされないので、黙って食い違ったまま戻らない (`seqConflict` もほとんど出ない)。
  案: summary に plugin・actor ごとの最後の operation の `id` (か、並びのハッシュ) を足し、相手と違えば両方が知らせ、actorId を振り直す。通信の形式 (コアの形式の版) を変える
  operation の同期 (architecture.md の「同期の追いつきの方針」「consume の失敗の扱い」) で範囲外とした事項。

- ~~プラグインを後から導入したときの扱い~~ (済み。2026-12-25。change `ensure-plugins` で確かめた): 足したプラグインは手元の summary が空なので、つながったときの取り寄せで ally から過去の operation をすべて受け取り、テーブルは形式の照合が作る
- 接続中の ally のプラグインの一覧の変更: 一覧は ally を検知したときに 1 回だけ問い合わせるので、接続中にプラグインを読み込むと反映されない
  - 直し方 (2026-12-14 にユーザーと確認): プラグインを増減したら ally に知らせ、受け取った側は一覧を問い合わせ直して取り寄せをやり直す
    (取り寄せは両方の一覧にあるプラグインが対象なので、足したプラグインの過去の operation も接続中の ally から入る)。
    今は「プラグインは接続より前に読み込む」前提で、接続中に増減する口が無いので、その口を作るときに一緒に作る
- 最後の 1 件の取り逃し: 送信に失敗しても再送せず、続く operation が届かないと欠番に気付けないので、次の接続まで取り戻せない。
  送信の失敗時の再送か、定期的な取り寄せが要る
  - 受け入れる (2026-12-14 にユーザーが決めた)。受信した operation は配り直さないが、欠番に気付いたときは接続中のすべての ally から取り寄せるので、
    A→B の送信だけが失敗しても、A が次の operation を書けば B は C からも取り戻せる。後から A-C・C-B とつながる場合も、検知のときの取り寄せで届く
- summary の計算がログの件数に比例して遅くなる。必要になったら (`plugin`, `actor`) ごとの値を持つ索引用のテーブルを足す
  (ログから再計算できる派生の情報なので、ワークスペース DB に持ってよい)
- 読み込んでいないプラグインの operation を捨てる作りの見直し (2026-11-15 の設計レビュー)。
  新しすぎる版の operation は保存・中継して broken にするのに、読み込んでいないプラグインの operation は記録せずに捨てる (`operation-log.ts`)。
  そのために、ally ごとのプラグインの一覧と、後から導入したときの取り寄せ (上の 2 項目) が要り、全 operation を持つ端末があるとは限らなくなる
  - 候補: ログは全プラグインの分を持ち、consume だけを読み込んだプラグインに限る。同期が単純になり、常駐の端末 ([4]) がプラグインのコード無しで中継できる
  - 代わりに増えるもの: 使わないプラグインの operation の保存量。body を検査 (m1) できない operation を保存・中継すること
  - 採らない (2026-12-14 にユーザーが決めた): 読み込んでいないプラグインの operation は受け取らない今の作りを続ける。送る側は新着も取り寄せも ally のプラグインの一覧で送り分け、
    受け取る側の破棄は守りとして残す。常駐の端末は用意しない ([4] の「常駐の端末」)
- ログの索引 (2026-11-15 の設計レビュー)。`operations` の索引は `UNIQUE (plugin, actor, seq)` と未適用の部分索引だけで、
  手元の operation を作るたびの `MAX(lamport)` が全件を読む (実行計画は取っていない)。`lamport` の索引を足すか、最大の lamport をメモリに持つ。
  取り寄せ (`getOperationsAfter`) は、範囲に一致した行をすべて (`lamport`, `id`) で整列してから件数を切るので、最初の同期では全件の整列になる
- c2c の送信元 (2026-11-15 の設計レビュー)。pinipi は c2c の受信ハンドラの第 1 引数に送信元の `allyId` を渡すようになった (pinipi の change `bind-c2c-responses`、2026-12-24)。
  nomie はまだ使っていない。受信ハンドラが送信元の ally を知らなかったための回り道を減らすかを決める:
  プラグインの一覧の問い合わせ、全メッセージに載せる版、中身を渡せるようになった知らせ (`blobsMayBeAvailable`) を受けたときの、すべての ally への聞き直し

## client-web

- 外枠 (`src/shell/`: 一覧・開く・作る・外す、ワークスペースの外枠、ログインのダイアログ) まで作った (2026-12-15。change `ui-shell`)。ワークスペースの中の画面はまだ無い ([3] の 4 の 3)
- 直らない consume の失敗 (`pluginRuntime` の `broken`) と同期の失敗 (`operationSync` の `failed`) の画面での扱い。
  現状はコンソールに出すだけ
- ~~本体の用意の失敗と、後から開いたタブに引き継がれたことの画面での扱い~~ (済み。2026-12-15、change `ui-shell`: 外枠が全体を差し替えて、用意の失敗 (形式の変化なら変わった持ち主と戻し方) か、
  別のタブが使い始めたことと再読み込みのボタンを出す)
- スタイル: 色の変数の定義と利用。i18n
- ユーザーのプラグイン: 1 段目 (ビルドしたものをフォルダか https から取り込む、試す用のワークスペース、プラグインの画面、web 版の CSP) は済み (2026-12-26。change `user-plugins`。
  architecture.md の「ユーザーのプラグイン」「web 版の CSP」。手本は別のリポジトリ `nomie-plugin-sample`)。残り:
  - 2 段目・3 段目 (nomie の中でソースからビルドする・GitHub の公開リポジトリから取る) は済み (2026-12-26。change `user-plugin-build`)。残り:
    本物の GitHub からは、取得までをユーザーの WSL のブラウザで確かめた (2026-12-26。プラグインの形の公開リポジトリが無いので、取り込みの最後までは確かめていない)。npm のパッケージの解決、非公開のリポジトリ (鍵)、
    手元のソースのフォルダを File System Access API で覚えて見張ること (Chromium だけ)、esbuild と vite の出力の違い (同じソースでも写しの sha が違う)
  - リポジトリの中のフォルダ (`482f/nomie-plugins` の `plugins/<名前>/`) から作ることは済み (2026-12-27)。本物の GitHub では、482F/nomie で `/` を含む ref の URL とフォルダの木の sha を、
    482f/nomie-plugins の plugins/bookmark で取り込みの最後までを Node で確かめた (2026-12-28)。ブラウザの画面からの通しは未確認。Tauri の Rust で zip を取る道は作っていない (Tauri 版もページの fetch で取る)
  - Tauri 版の写しの置き場所 (データのフォルダの中の暗号化した DB) と、Tauri の CSP は済み (2026-12-28。change `tauri-user-plugins`。Linux の Tauri で、本体のウィンドウと QuickJS の両方で確かめた)。残り:
    Windows と Android の実機での確かめ (WebView2 と Android System WebView で blob: の module・CSP・音楽の再生)。写しの UI プラグインはページの登録に残るので、
    同じ画面のウィンドウで別のデータのフォルダを開き直すと前のフォルダの写しの画面が残る (ページを読み直せば消える)。本体の用意が終わらない写しで外枠が出ないときに、写しを読まずに開き直す口 (今はプラグインの画面にだけある)。
    中身を base64 の JSON で運ぶ (大きくなったら生のバイト列の応答にする)。Tauri の Rust で GitHub の zip を取る道は作っていない (今は web と同じくページの fetch)
  - 写しを使う登録から名前を外す口 (今は写しを消すと、それを使う登録はこの端末で開けなくなる)。今あるワークスペースを写して試す用を作る口
- サーバにつながないワークスペースを後からつなぐこと (サーバに新しく作ってつなぐ) は済み (2026-12-28。change `connect-local-workspace`。architecture.md の「ワークスペースの識別子」)。残り:
  - つなぐときに名前を変える口。今は項目の名前のままサーバに作るので、サーバに同じ名前があるとき、作れたか分からないまま作れていたとき、
    作る要求が届いた後・登録を書き換える前に落ちたか項目を外したときは、その名前ではそのサーバにつなげない (nomie にサーバのワークスペースを消す口も無い)。
    作るには、開いたハンドルの名前を変えたことを画面の側に知らせる仕組みが要る
  - つないだワークスペースを、つながない状態に戻す口 (今は作らない。ほかの端末とのデータは残り、サーバの名前も残る)
  - 既存のワークスペースへの合流 (ユーザーが選ばなかった。作るなら、識別子の照合をどう扱うかから考え直す)
  - web 版で `navigator.storage.persist()` が許されないと、つながないワークスペースのデータ (この端末にしか無い) をブラウザが消しうる (今はコンソールに出すだけ)
  - apiVersion を上げるとき (共有のモジュールの名前を消すとき) の扱い。型の変化は入口の名前の固定のテストで落とせない
  - 共有のモジュールの版の約束 (`builtWith`) と、Vue を写しに入れたことを断ること、アイコン (`@mdi/js`・`UiIcon`) は済み (2026-12-27。change `plugin-shared-libs`)。残り:
    vue-router を写しに入れたことを見分けること (注入の鍵が別の Symbol になり、ルートを使う画面が壊れる)。vueutil の部品の props の変化を落とす仕組み。
    `import * as` から名前で引いたアイコンが `@mdi/js` の更新で消えても、ビルドが通ること (名前付きの import だけが誤りになる)
  - 写しが `@my/util` などをまとめてビルドしたことは、読み込みでは見分けられない (定義が `definePlugin` で作ったものでなければ断るので、多くはそこで落ちる)
  - 端末ごとに別の版の写しを入れたときの、同じワークスペースでの形式の食い違い (同じ版で body を変えないことは取り込みと開くときに確かめるが、版の違う写しが混ざる)
  - 写しの UI プラグインが使うプラグインを読み込んでいないワークスペースでは「このワークスペースでは使えません」と出る (ビルトインと同じ)
  - 他の type について、関連登録や関連検索のボタン・フォームを追加できる導線も欲しい (contribution の action で足せそう)
  - 最終的には mp3 プレイヤーや画像ビューア、タイマーなども含められるかもしれない (本質はデータの保存・共有と描画)
- record 単位の変更の購読 (`useRecord(table, id)`): 遅くなってから最適化として足す
- 特定のワークスペースだけ接続しない設定: 要るようになってから

## 端末固有の設定と鳴らす土台の続き

change `device-local-timer` (2026-12-28) で、端末固有の設定・鳴らす土台の口・web 版を作った。残り (作る順は change の tasks の「この change の後」):

1. Tauri (PC と Android の QuickJS の本体) でユーザーのプラグインを読む change
2. Android と PC の鳴らす土台 (`openspec/changes/device-local-timer/firing-native-draft.md`)。最初に、QuickJS の本体から JNI で `:ring` の ContentProvider に書けることと逆の知らせ、
   アプリの更新の後の予約、Chronometer の逆算を moto g24 で確かめる。前提の枝 (トレイ・`background-sync-core`・`media-alarm-proto`) を入れる順も決める
3. タイマー `f482.clock` (`482f/nomie-plugins` の `plugins/clock/`。`openspec/changes/device-local-timer/clock-timer-draft.md`)。アラームを同じプラグインに足し、リマインダーは別のプラグイン
- `482f/nomie-plugins` に eslint の設定を入れ、規則 `nomie/device-local-reason` を有効にする (change の tasks 2.3。nomie の `@nomie/eslint-rules` を読む)。手本 (`nomie-plugin-sample`) にも eslint を入れる
- ワークスペースからプラグインを外す操作 (ログに残るそのプラグインの operation・ほかの端末・依存するプラグインの扱いを決める)。外せば、開くときの端末固有の設定の片付けがそのまま「外したら消す」になる
- 鳴らす土台の残り: PC の自動起動、端末の最初のロック解除の前の予約し直し (direct boot)、mp3 の音、スヌーズ
- web 版の鳴らす土台の確かめ (browser-check のシナリオ): 閉じている間に過ぎた予約が `missed` になること、操作の無い開き直しの後に音を断られたときの表示、裏のタブで Worker の timer が間引かれすぎないこと
- web 版の予約と出来事はメモリだけに持つので、鳴った後に `settle` が書き終える前にページを閉じると、開き直した後は `missed` として届く (`fired` ではない)

## client-tauri

- 済み (2026-12-25。change `client-tauri-base`): client-web の画面と本体を、変えずに Windows と Android のアプリ (Tauri 2、1 つのウィンドウ、識別子 `net.f482.nomie`、データは webview の OPFS) に載せた。
  確かめたのは、ユーザーの PC の Windows (WebView2。NSIS のインストーラで入れた) と、Android のエミュレーター (API 36、debug の APK) で、`client-web/scripts/native-check.ts` による
- 実機の Android: 2026-12-25 に moto g24 (Android 14) に debug の APK (`net.f482.nomie.debug`。release と別のアプリ) をワイヤレス デバッグで入れ、`native-check.ts` で一覧・作成と投稿・web 版との行き来を確かめた。
  確認スクリプトがアプリを強制停止したあとは、Android が webview の画面の処理を起動させなくなり、白い画面が続いた (入れ直すと戻った。手で閉じて開き直すのは問題ない。エミュレーターでは起きない)。
  外から WSL の pinipi へ Tailscale でつなぐ (WSL の側は `tailscale serve` で 25891 番を tailnet に出してある。Android に Tailscale を入れ、`ws://<WSL の tailnet の IP>:25891` でつなぐ。2026-12-25 に moto g24 の nomie から Tailscale でつながった (ユーザーが確かめた)。端末のプライベート DNS とぶつかるので Tailscale の DNS は切り、名前でなく IP を使う)
- Android の署名 (2026-12-25 にユーザーが後回しにした): 鍵はユーザーの PC で作り、nomie 用のリポジトリ (ユーザーが用意する) の Actions の secret に入れ、release の APK を Actions でビルドして署名する。
  pnote では Actions を動かさず、workflow も置かない。release の APK を実機で確かめる (`client-tauri-base` の tasks の 2.4 と 5.1)
- LAN の IP の中継サーバへの `ws://` (Windows の Local Network Access、Android の平文の設定) は確かめていない (Windows は WSL の pinipi に `localhost` でつなぐ)。
  問題が起きるまで対応しない (2026-12-25 のユーザーの判断。中継サーバは、のちに VPS の `wss://` でつなぐ想定)
- Linux: 2026-12-23 に Claude の環境で試し、WebKitGTK の OPFS と Storage API を入れるコードを `lib.rs` に足した。WebKitGTK 2.50 では `createSyncAccessHandle` が `NotSupportedError` で、保存できない。
  2026-12-25 の時点では一覧は出る (端末固有の DB を保存できていない) が、ワークスペースを作ると「Backend does not support this operation」で開けない。
  確かめ方は後回し (2026-12-24 にユーザーが決めた。ユーザーは、確認は基本的に Linux の VPS で行い、Windows は Windows のネイティブの部分に要るときだけ使う方針。2026-12-25)
- CSP (`client-tauri-base` の design の Decision 6)。web 版のビルドしたものの CSP は済み (2026-12-26。change `user-plugins`。architecture.md の「web 版の CSP」)。Tauri 版の値はそれを元に決める。
  Gradle の依存は lockfile が無く、依存の検査の外にある
- ~~パスワードの置き場所~~ (済み。2026-12-25。change `os-secret-store`。architecture.md の「端末固有の情報をワークスペース DB に持たない」): Tauri 版は 2 列を暗号文にし、鍵を OS の保管庫に置く。残したこと:
  - 裏の同期 (Android) は、Rust の `secret_store::get_or_create("registration-passwords-v1")` で同じ鍵を読み、同じ形式 (`client-core/src/registration-password.ts`) で開く。Rust で開く口はまだ無い
  - 確かめたのは Windows (WSL 経由の native-check)、Android のエミュレーター、Linux の Secret Service (WebKitGTK ではワークスペースを開けないので、作って起動し直す流れは除く)。
    Android の実機と、本番の (release の) アプリは確かめていない
  - 保管庫の項目を消す口 (アンインストールでは消えない OS がある)。使う change が足す
- ~~sqlcipher で DB を暗号化する~~・~~本体を置く場所とウィンドウの間の通り道~~ (作った。2026-12-26。change `tauri-data-folder`、未 push):
  データは目印 `workspaces.nomie` のあるデータのフォルダに、フォルダごとの鍵の sqlcipher で置く (鍵は端末の鍵と合言葉で包む)。
  PC 版は、データのフォルダごとに見えない本体のウィンドウを作り、画面のウィンドウとは Rust が中継する。Android 版は 1 つのウィンドウが画面と本体を兼ねる。
  Windows では `.nomie` を関連付け、目印を開くとそのフォルダの窓を開く。確かめたのは Linux (tauri-driver)・Windows (ユーザーの PC。識別子 `net.f482.nomie.dev` の版)・Android のエミュレーター。残したこと:
  - Android の実機と aarch64 のビルド、Android の共有ストレージのフォルダ (「すべてのファイルへのアクセス」の許可)
  - Android の戻るボタン: エミュレーターでは落ちず、プロセスと DB の接続が残る (実機では異常終了した。裏の同期のスレッドと切り分ける)
  - 通り道が閉じたときの、その通り道が始めた処理の取り消し (`tauri-data-folder` の tasks 2.4)、既定のデータのフォルダを外す画面
- サービスの画面の窓 (`tauri-data-folder` の design の Decision 10。2026-12-25 にユーザーが決めた): Tauri の中で既存のサービスにログインし、独自のプラグインの挙動を載せる窓。
  PC 版だけ (Android 版は今のところ作らない。確定ではない)。nomie 自身の窓は incognito のまま、サービスの窓は PC の側の WebView の保存領域をワークスペースごとに分けて持つ
  (保存領域の名前はワークスペースの ID の HMAC。PC にデータのフォルダの場所を残さない)。作るのは、プラグインの読み込みを作るとき

- 画面の中のタブ (2026-12-28 に archive。change `tab-shell`。architecture.md の「画面の中のタブ」)。残したこと:
  - トレイの「終了」とのつなぎ込みは、トレイの作業の枝の上に積んだ (`claude-duet/tab-ui-tray`)。トレイの作業が先に入れば、その上に合わせ直す
  - Android の `window.confirm` (dialog のプラグインを入れていない。WebView が確かめを出すかは確かめていない)
  - Windows (WebView2) での確認の残り: シャットダウンでウィンドウが 1 つずつ閉じるか (トレイの「終了」で終えて開き直すのは、2026-12-28 にユーザーが手で確かめた)
  - ウィンドウの結び付きを変える所を `bind_ui`・`park_ui`・`unbind_ui` に寄せ、欄を private にする (今は呼び元ごとに保存の処理を呼ぶ)
  - `client-web/src/tauri/tab-session.ts` の単体のテスト。長い一覧でのタブごとのスクロールの位置
  - Android の実機でのタブの重さ (エミュレーターでは 10 タブで投稿から表示まで 374ms)。最後の実装を Android で確かめ直していない (戻るキー・閉じて開き直す)
  - 片方のウィンドウを閉じてから終える (Linux の台本で片方だけを閉じられない。cargo test だけ)

- 従量制の回線かの判定 (添付ファイルの取り寄せが使う。画面の側から `setMetered` で知らせる)
  - Android: 裏での同期のプラグイン (`plugins/background-sync`) が `isActiveNetworkMetered` で読み、状態の `metered` で返す (2026-12-25)。
    取り寄せに知らせる (`setMetered`) のと、回線が変わったことを画面に知らせる口は、まだ無い
  - Windows: WinRT の `ConnectionCost.NetworkCostType` で読める見込み (OS の「従量制課金接続」の設定が出る。Tauri から呼べるかは未確認)。
    足りなければ、接続先の SSID ごとに、取ってよいかを手で記録する (2026-12-24 のユーザーの案)
  - 本当の空き容量も Tauri で取れるようにする (ブラウザの答える空きは、ディスクの空きと違うことがある)

- Android の裏での同期 (2026-12-25 にユーザーが頼んだ。change `android-background-sync`)。外側 (定期と常時の切り替え、通知、権限、従量制の判定、設定の画面) まで作った。
  同期の本体はまだつながっていない (`SyncEngine` は何もしない `NotConnectedEngine`)
  - 本体をつなぐ: 本体を WebView の外 (アプリを閉じても残るプロセス) で動かし、`SyncEngine` の `runOnce` と `startContinuous` / `stopContinuous` から呼ぶ。
    本体は保管庫のパスワードを、ページを通さずに読める必要がある。保存先と本体の置き場所が決まったら、方式 (定期・常時・プッシュ) をユーザーと詰め直してから作る (2026-12-25 のユーザーの言葉)
  - 方式ごとに失うもの (2026-12-25 にユーザーに示した): 定期は、そのとき相手の端末がつながっていないと届かず、省電力の間は間隔が 1 時間以上に延びる (書いたものは書いた端末に残るので消えない)。
    常時は数秒で届くが、通知が常に出て、電池の最適化の除外が要り、生存確認 (pinipi、15 秒ごと) が電波を起こす
  - プッシュで起こす (後で足す。2026-12-25 にユーザーが「最初はプッシュ無しの定時」と決めた): LINE や Slack と同じ形で、約 10 秒で届く見込み。
    pinipi に、ワークスペースごとの端末のプッシュの宛先 (FCM のトークンか UnifiedPush の URL) を持たせ、だれかが書いたとき (30 秒に 1 回などに抑える) と端末がつないだときに、
    つながっていない端末へ中身の無い「起きて」を送る (pinipi の汎用の要件として別の change にする)。起きた端末は、その時点でつながっている相手から取る
    - FCM: Firebase のプロジェクト (無料)・アプリの設定ファイル・pinipi の送信用の鍵が要る。スマホに新しいアプリは要らない。通知を出さずに優先度の高いプッシュを使い続けると、Android が優先度を下げることがある
    - UnifiedPush (ntfy など): スマホに ntfy のアプリを入れ、VPS に ntfy を立てる (NixOS の `services.ntfy-sh`、HTTPS か tailnet の中)。ntfy のアプリが常時の通知と電池の最適化の除外で接続を保つ
  - 常時の生存確認の間隔: スマホの裏の間だけ延ばすか (pinipi の汎用の要件)
  - 確かめたこと (2026-12-25、WSL のエミュレータ (API 36) と moto g24 (Android 14) の debug 版): 既定の定期の予約と 1 回目の実行、常時のサービスと通知、
    省電力の強制 (`deviceidle force-idle`。エミュレータだけ) の間もサービスが残る、端末の起動の後に始め直す、従量制の回線で止めて通知の本文が変わる、定期に戻すとサービスが止まる。
    実機は上書きで入れ直し、登録は残った。通知の許可と電池の最適化の除外は、実機では求めていない (ユーザーが画面のボタンで選ぶ)
  - アプリが前面に無いと、Android 12 以降は常時のサービスを始められない (実機で画面が消えていたときに見つけた)。始められなければ定期の予約に切り替え、画面から選んだときは前の設定に戻して失敗を返す
  - 画面を閉じる (戻るボタンで Activity を終える) と、アプリのプロセスが native の異常終了で落ちる (`FORTIFY: pthread_mutex_lock called on a destroyed mutex`)。
    このプラグインを入れる前の版 (client-tauri-native) でも同じ。常時のサービスは `START_STICKY` で作り直されて残る。
    本体を WebView の外 (同じプロセスの Rust など) で動かすなら、Activity が終わってもプロセスと本体が残るように直す必要がある (保存先と本体の置き場所の作業に伝える)

## 変異テスト

2026-12-25 に、自作の `test/src/script/mutate.ts` を @mizchi/mutator (`pnpm run mutate`、CLAUDE.md) に置き換えた (ユーザーの判断)。
比べた結果 (workspace-folder の実装 `777a140` を `--since ee9100d`、4 コアのクラウド): mutate.ts は 93 件を 32 分で生き残り 22 件。
mutator は 166 件を 2 つの条件で計 33 分、両方で生き残り 39 件 (27 行)。mutate.ts の生き残りは、ログの行と `return await` (等価) を除いて mutator も拾い、
ほかに 12 行 (登録の並び順、次の position、`blobDevice.close()` を消すこと、await の抜け、エラーの文言など) を見つけた。変えずに走らせ直すと 4 秒。
Vitest を 5 に上げた (コードの変更は無かった)。mutator 0.5.12 以降は Vitest 4 でも動くが、公開から 7 日の決まりで、入れた日は 0.5.9 (Vitest 5 が要る) までしか選べなかった。

- workspace-folder の生き残り (`pnpm run mutate --since ee9100d`) は、2026-12-26 にテストを足して大半を埋めた (`claude-duet/test-leftovers`)。
  テストの保存先の接続は、閉じ終わりを 1 つ後のマクロタスクで知らせる (`test/src/helper/terminal.ts` の `track`。本番の保存先は閉じ終わりを後から知らせるので)。
  これで、閉じ終わりを待つ `await` の変異 (`terminal.ts` 216・278・539・645・764) が見つかるようになった。
  ほかに、登録した順 (302・340)、読めない項目の並び (304)、閉じた後の中身の端末の列 (762)、`return await noRegistration` (245・260。try の中なので、外すと用意が失敗する。
  前の「結果の変わらない変異」という判断は誤りだった)、捨てる途中に閉じたとき (`workspace-blobs.ts` 704)、捨てた後の再開 (678)、閉じたハンドルの捨てる口 (`terminal-channel/blobs.ts` 195)、`errors.ts` の文言 (113・120)。
  結果の変わらない変異は `mutator.accepted.json` に理由を書いた (`terminal.ts` 296 の比較 5 件、523)。
  残り (テストが無い。順に): `workspace-blobs.ts` の作り直しの `opened?.store.stop()` (702。止めないと、閉じた DB にかたまりを消し続けてエラーを出す見込み)、
  閉じるときの `await refreshing` (692)、端末固有の値を書いてからの `device.resume()` の await (279。SQL_YIELD では見つかる)、閉じた後の `valuesOf` の検査 (288。画面の側からは届かない防御)、
  外し終えたキーの後始末 (`terminal.ts` 654・655。消さなくても残るのは決着した Promise で、新しい外す処理の後始末を消さない条件は、競合を作るテストが要る)。
  前の引き継ぎの残り (`terminal.ts` 625、`plugin-runtime.ts` 298・308) は、まだ mutator で走らせ直していない
- dom の spec が worker_threads の Worker で動かす本体の側に、変異が届かない (Node の型の除去で直接読み、Vite を通らない)。
  そこでしか通らない箇所があるかは調べていない。Worker の側も Vite (vite-node など) を通して読めば届く見込み (未確認)
- spec ごとに固定のポート (48700 番台) を使うので、mutator を並べて走らせられない (2 つ並べると 11 分に縮むが、ポートがぶつかって 3 件を誤って「見つかった」と数えた)。
  中継サーバを空いているポート (0) で開き、実際のポートをテストに渡す形にすれば並べられる
- mutator は 0.x で、版がよく変わる (8 日で 5 版)。上げるときは、同じ変更で生き残りの数が変わらないかを見る

## 公開リポジトリへの切り替え

tsutil と pinipi の public リポジトリができたら行う (tsutil は 482f-ts-utils の v3、pinipi は 482f/pinipi、nomie は 482f/nomie の想定)。
それまでは `!!!no-push for dev` のコミット (44cd245 と c6335b7) で、兄弟ディレクトリを `link:` で参照する。
`link:` の依存を足すときは、他のコミットに混ぜず `!!!no-push for dev: ...` のコミットに分ける。

- package.json と lockfile を、GitHub から入れる形にする (pnpm の `github:482f/pinipi#path:/client` など)。
  推移的な `workspace:*` の依存 (`@pinipi/client` → `@pinipi/server`) は overrides で補う
- postinstall で、兄弟ディレクトリ (`../pinipi`、`../tsutil`) があれば `node_modules` の該当パッケージをそちらへの symlink に差し替える。
  lockfile は変えない。環境変数で無効にできるようにする
- 確かめること: 兄弟ディレクトリがある構成で symlink になること。nomie だけを clone した構成で GitHub から入り、type-check が通ること
- `!!!no-push` のコミットを外し、すべて公開できるコミットにする。CLAUDE.md と readme の手順も合わせる
- 3 つのリポジトリをまとめる親ディレクトリ (nomie.dev) の構成を決め直す (現状は nomie / pinipi / tsutil の変更を親にコミットしていない)。
  親は 3 つを gitlink で持つが `.gitmodules` が無いので、親を clone しても 3 つの中身は取れない (2026-11-15 の設計レビュー)

## ドキュメント

2026-11-15 の設計レビューで挙がった。

- 対象と非目標を、readme と architecture.md の冒頭に書く。対象が「個人で複数の端末」(「使い始めと形式の変更」) と
  「複数人 × 複数の端末」(「ワークスペースは公開範囲の最小単位」) の間で揺れている。
  複数人向けの機能 (user、allow、プライベートなチャンネル、退会) は、信頼のモデル (ログインは自己申告、全員が全データを読める) が最も薄いところ。
  「信頼できる小さなグループ」を対象にするなら、そう書いて、複数人向けの機能の優先度を決める。readme の 1 行目の「(and server)」は実態と合わない
- 核になる考え (チャンネルを持たず、record とタグと query で居場所を決め、type ごとに view を差し替える) を architecture.md の冒頭に出す。
  今は後ろの節 (「チャンネルは query と投稿時のタグ」「1 件の開き方 (view) と thumbnail」) にある
- CLAUDE.md の「構成」の節が architecture.md と spec に重なり、変更のたびに 3 か所を直している。CLAUDE.md は参照先と規約だけにする
- architecture.md の各判断に、前提・考え直す条件・守る仕組みを揃える (2026-11-15 に設計の方針を `../CLAUDE.md` に書いたときに追加)。
  今、規約と守る仕組みの対応があるのは「プラグインは信頼するコードとし、規約は仕組みで守る」の節だけ。
  「サーバは中継のみ」は「サーバは復号できない」を守る仕組みが書かれておらず、設計レビューで鍵導出の問題が見つかった (2026-11-17 に直し、守る仕組みを書いた)。
  揃えるときは、書く仕組みが実在して違反を落とすことをコードで確かめ、無いものは無いと書く。節目の全体レビュー (`../CLAUDE.md`) の点検表にする

## 参考

- https://zenn.dev/8beeeaaat/scraps/9f3be3cd5fab19 (旧 todo.md に記載されていたもの)
