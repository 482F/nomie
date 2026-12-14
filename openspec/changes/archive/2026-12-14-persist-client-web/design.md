# Design

## ユーザーが判断する点

- 戻せない判断 (この change で決めるもの): 1 つ。OPFS の置き場所の名前 (Decision 1)
  - 端末 DB とワークスペース DB を OPFS のどのディレクトリに置くか。名前は OPFS に残り、tsutil のロックの名前 (`@482f-utils/sql-store/sqlite-wasm:` + ディレクトリ) にもなる。
    変えると、前の名前の DB は誰も開かないまま残る (試用の間は捨てて作り直せばよい。古い DB を黙って使うことは無い)
  - 決定 (2026-12-14 にユーザーが決めた。勧める案、試作の形): 端末 DB は `/nomie/terminal`、ワークスペース DB は `/nomie/workspaces/<actorId>`。
    - `/nomie` の下に置くのは、同じ origin のほかのもの (dev サーバの `localhost:<番号>` は、同じ番号で動かしたほかのプロジェクトの dev サーバとも同じ origin になる) と重ねないため
    - ワークスペース DB を 1 つのディレクトリ `/nomie/workspaces` の下にまとめるのは、後で「端末 DB を失ったこと」や「誰も指さない DB」を、そのディレクトリの一覧と端末 DB の登録を比べて見つけられるようにするため
      (画面と一緒に作る change に送った「端末 DB を失ったことの検出」の候補の 1 つ。置き場所を変えずに足せる)
    - actorId (UUID。小文字の 16 進と `-`) をそのままディレクトリの名前にする。tsutil の書き方の検査を通る
  - 別の案: 平らな名前 (`/nomie-terminal`、`/nomie-ws-<actorId>`)。一覧で見つけるには、ルートのすべての名前を接頭辞で絞ることになる。得るものが無いので勧めない
  - 別の案: 置き場所の版を名前に入れる (`/nomie/v1/...`)。形の変化は形式の記録 (A の Decision 3) が見つけるので、置き場所の版は要らない。将来の要件のための層になるので勧めない
- 戻せなくなる判断 (決定済み。この change で実際に保存し始める): A で決めた形が、この change から OPFS に残り、戻せなくなる。どれも、変えたら形式の記録が見つけて開かない (黙って古い形のまま進まない)
  - 端末 DB の登録の表 (ワークスペースとサーバのパスワードを平文で必ず保存する)。決定 (2026-12-14 にユーザーが決めた): この change では平文のまま。暗号化は別の PoC で扱い、この change では設計しない
  - 両方の DB の形式の記録の表 `table_formats` と、記録する形式の中身 (tsutil の `serializeTableDef` の出力、ログの DDL とコアの形式の版、`describePluginFormat`)。
    tsutil の `serializeTableDef` の直しは、保存し始める前に入れた (tsutil f1f62ea、nomie a1b2cc7)
  - 内部の表の分かっている変更 (ログの索引、ワークスペースの ID、下書きと blob、summary の索引用の表) と、使い始めてから作り直しの change までのビルトインの形式の変化の扱いは、
    `persist-terminal` の「ユーザーが判断する点」の決定のとおり (2026-12-14 にユーザーが承認。backlog の「次に作る順」の 1)。この change はそれを変えない
- この change の範囲の決定 (2026-12-14 にユーザーが決めた): OPFS の保存先の口、tsutil の消す API、本体の Worker と 1 つのタブだけが使うことと引き継ぎ、本体の喪失の「結果が分からない」失敗と `SessionEndedError` の写し、
  起動時の `navigator.storage.persist()` (結果は問わない。消されうることは受け入れる)、確かめるのは PC の Chromium だけ。
  入れ直す口・プラグインを足す口・端末 DB を失ったことの検出・起動時の broken の知らせ・保存の失敗の知らせは、画面と一緒に作る change に送る。
  同期は 2 台が同時に接続しているときだけ進めばよい (常駐の端末は用意しない。backlog の [4])。
  このうち本体の喪失の検出は、下の判断 3 で外すと決めた (2026-12-14 にユーザーが決めた)
- 判断を求めた点: 5 つ。決定 (2026-12-14 にユーザーが決めた): 1・2・3・5 と、上の置き場所の名前は勧める案。4 は番号を固定するが、5173 (vite の既定で、ほかのプロジェクトと重なる) ではなく、乱数で選んだ 35942 にする
  1. 端末 DB の形式が変わったときに、web 版で起きること。A で「端末 DB の形式の変化は用意の失敗」と決めたことが、この change から使う人の前に出る (端末の表に列を足すなど、端末 DB の形を変えるたびに起きる)
     - 勧める案 (a): 見える形で失敗する。画面の側のつなぐ処理が `TerminalSetupFailedError` (原因は形式の変化と違った持ち主) で reject し、この change ではコンソールに出す (画面に出すのは画面の change)。
       戻すには、開発者ツールでサイトのデータを消す (Migration Plan。すべての登録とワークスペース DB を失う)。
       サイトのデータを消すと origin (`localhost:35942`) ごと消える。番号を 35942 に固定したので、同じ origin にほかのプロジェクトのデータがあることはふつう無い (2 回目の点検の指摘は、番号の決定で小さくなった)。やり直すボタンは画面の change で足す
       - 理由: 何を失うかを使う人が決めるまで、何も消さない。使う人は今は作者だけで、開発者ツールを使える
     - 別の案 (b): 端末 DB を自動で消して作り直す。すべての登録と平文のパスワードを失い、ワークスペース DB は誰も指さないまま残る (その中の同期していない operation は、端末 DB を失ったことの検出を作るまで見えない)。勧めない
     - 別の案 (c): この change に、端末 DB を消してやり直す口 (本体の側の要求) を足す。呼ぶ画面がまだ無く、口の形は画面の要件で決まるので、この change では足さない
     - 変わるところ: (b) は用意の中に消す処理を、(c) は境の要求を足し、Decision 5 と spec と tasks に加える
  2. 前のタブを待つか、待たずに失敗にするか (Decision 1・4・6)
     - 勧める案 (a): 待つ (`ifOpen: 'wait'`)。前のタブが凍結されているか、前の本体の閉じる処理が決着しないと、新しいタブは一覧を出せない (画面は状態を待つ)。
       前のタブを再読み込みするか閉じれば進む。閉じる処理が失敗したときは、前の本体が Worker を終えて DB を手放す (Decision 4)
       - 理由: ふつうの引き継ぎ (前のタブが動いている) では、前の本体が閉じている途中の DB を待つのが正しい。待たないと、一時的な失敗が「開けなかった」項目に残る (A の Decision 7 で避けたこと)。
         凍結がどれだけ起きるかは、この環境では確かめられない (headless の Chromium では CDP の凍結が効かなかった。review)。確かめても、どちらを採るかは決まらない
     - 別の案 (b): 待たずに失敗にする (`ifOpen: 'fail'`)。端末 DB が開けなければ用意の失敗、ワークスペース DB が開けなければ「開けなかった」項目になる。ふつうの引き継ぎでも、前の本体が閉じ終わる前に開くと起きる。再読み込みで直る
     - 変わるところ: Decision 1 の開き方、Decision 6 の理由、web-host の「1 つのタブだけが使い、後から開いたタブが引き継ぐ」の待つ文
  3. 本体の喪失の検出を、この change から外すか (2026-12-14 に範囲に入れたものを縮めるので、ユーザーが決める)
     - 勧める案 (a): 外す。喪失を知らせるロック、`connectTerminal` の喪失の口 (必須の引数)、terminal の要件「本体の喪失」とそのテストを作らない。
       `ResultUnknownError` は `SessionEndedError` の写し (Decision 8) にだけ使う。状態を受け取る前の Worker の `error` は扱う (Decision 5)。
       backlog に、画面が生きていて本体の Worker だけが失われる場面が実際に見つかったら作る、と残す
       - 理由: 守る場面が、対象の PC の Chromium で起きることを確かめられない。Worker の中でメモリを使い切らせると、Worker だけでなくページごと落ちた (review。Chromium 141 の headless shell)。
         nomie は、画面が動いている本体の Worker を終えない (引き継がれた本体が自分で終えるのは、閉じたことを知らせた後。Decision 4)。起きない場面のために、必須の引数・ロック・テストの口が増える
     - 別の案 (b): 前の版の design のとおり作る (起動ごとの名前のロックを本体の Worker が持ち続け、ページがそれを求めて喪失を検出し、待っている要求を `ResultUnknownError` にする)
     - 変わるところ: 前の版の Decision 5、terminal の要件「本体の喪失」、web-host の要件「本体の喪失を検出する」、tasks の喪失の項を戻す
  4. どの origin を web 版の保存場所にするか。OPFS と Web Locks は origin ごとで、今の vite の設定は番号を固定しない (既定の 5173 が使われていれば次の番号に移る)。端末 DB が無い origin では、初めての起動と区別せずに空の一覧で始まる
     - 決定: dev サーバの番号を 35942 に固定する (`server.port: 35942`、`strictPort: true`。使えなければ起動しない)。勧める案は 5173 だったが、vite の既定でほかのプロジェクトと重なるので、ユーザーの指示で乱数で選んだ番号にした。`vite preview` (別の番号) と将来の配布先は、別の保存場所として扱う (Decision 12)
       - 理由: ほかの dev サーバがその番号を使っていた日に、登録が消えたように見える (前の origin に残り、誰も開かない) ことを防ぐ。起動しないので気づける
     - 別の案 (b): 今のまま
     - どちらも戻せる (設定だけ)。ただし、別の origin に保存したデータは、その origin でしか見えない
  5. テストの実行環境と本番の SQLite の差を、この change で揃えるか (backlog の「次に作る順」の 1 の B)。
     差は、式の深さの上限 (node:sqlite は 10000、sqlite-wasm は 1000) と、FTS3・FTS4 が node:sqlite にだけあること。
     加えて、operationLog の直列化は「トランザクションが接続全体にかかる」ことに頼るが、テストは同期的な node:sqlite でしか走らない (`SQL_YIELD=1` で 1 拍待たせて補っている)
     - 勧める案 (a): この change では揃えない。ブラウザでの確認で、複数の operator を待たずに並べて呼び、sqlite-wasm の上でも直列化が効くこと (どれも resolve し、再読み込みの後に core ですべて読める) を確かめる (Decision 10)。差は backlog に残す
       - 理由: この change は保存先と本体の置き場所を変え、文の書き方は変えない。今のビルトインは FTS3・FTS4 を使わない (client-core を grep で確かめた)。式の深さが 1000 を超える文が無いことは確かめていない
     - 別の案 (b): この change で、テストを tsutil の `openSqliteWasmInThisThread` (Node で同じ wasm を動かす) でも走らせる。差がテストに出るが、test の helper の口とテストの時間が増え、この change の範囲が広がる
- 確かめていない前提に乗る判断: 3 つ。どれも tasks の 1 で、実装の前に確かめる。崩れたら止めて報告する
  - ビルドした画面で、本体の Worker の中から DB ごとの Worker を作れる (Decision 3)。試作で `vite build` が両方の Worker のかたまりを出すことまでは確かめた。
    試作のビルドを静的なサーバで開くと動いた (review)。最終のビルドと `vite preview` は走らせていない
  - OPFS で開き直したとき、開く経路の形式の照合 (A の Decision 1・3) が sqlite-wasm で正しく動く。試作で再読み込みの後に登録が開いたことは確かめた。形式の変化を見つける経路は sqlite-wasm で走らせていない
  - 本体の Worker の module の読み込みの失敗と評価の途中の失敗が、ページの Worker の `error` になる (Decision 5。評価の途中の失敗は確かめていない)。Worker が `self.close()` の直前に送った知らせが、ページに届く (Decision 4)。
    どちらも 2 回目の点検で、小さな試しのページ (Chromium 141 headless shell) で確かめた。nomie の本体の Worker では走らせていない
- 戻せる判断 (一覧): OPFS の開き方と消し方 (端末 DB は「開く → 無ければ作る → 既にあれば開く」、ワークスペース DB は登録で「作る」・用意で「開く」・外すときに「消す」、どれも `ifOpen: 'wait'` で、ワークスペース DB の作るを除いて中止の signal。Decision 1)、
  tsutil の消す API の形と別の change にすること (Decision 2)、本体を `host.ts` の専用の Worker に置くことと、型と lint の Worker の境界 (Decision 3)、
  後から開いたタブがすぐに引き継ぐこと、引き継がれた本体が開く処理を中止し、閉じた後に Worker を終えること、引き継がれたタブは再読み込みまで何もしないこと (Decision 4)、
  本体のロックの名前 (Decision 4。保存されないが、古い版と新しい版のタブが同時にあるときは同じ名前である必要がある)、
  用意の失敗をつなぐ処理の失敗にし、`TerminalSetupFailedError` を種類の表に載せないこと (Decision 5)、`TerminalClosedError` を足すこと (Decision 7)、
  `SessionEndedError` を境の本体の側で一律に写すこと (Decision 8)、`persist()` をページで呼ぶこと (Decision 9)、ブラウザでの確認を `check` の外のスクリプトにすること (Decision 10)、
  dev サーバの番号 (Decision 12)

## いちばん自信の無い点

引き継ぎが、前の本体の閉じる処理が決着することに頼っていること (Decision 4)。`steal` は新しいタブにすぐ本体のロックを渡すが、DB のロック (tsutil のディレクトリごとのロック) は、前の本体が閉じるか Worker が終わるまで残る。
閉じる処理が失敗したときは、前の本体が Worker を終えて手放すようにした。それでも、前のタブが凍結されているか、閉じる処理が決着しないと、新しいタブは待ち続け、用意はすべての登録を待つので (Decision 6)、一覧そのものが出ない。
Chromium が Web Lock を持つタブとその Worker を実際に凍結するか (back/forward cache に入るかも) は、この環境では確かめられない (headless では CDP の凍結が効かなかった)。
待つか、待たずに失敗にするかは、確かめても決まらないので、「ユーザーが判断する点」の 2 で今決める。

## Context

- 動機は proposal.md の Why、要件は specs/ の web-host・terminal・workspace-handle
- 今の client-web (`client-web/src/host.ts`) は、本体 (端末の層と境の本体の側) を同じページに組み立て、保存先の口はメモリ (端末 DB もメモリ、開く口はいつも null、消す口は何もしない)。
  `client-web/src/terminal.ts` が同じページの MessageChannel で画面の側をつなぐ。eslint は、client-web で本体の側を import するのを `host.ts` だけに、`host.ts` を import するのを `terminal.ts` だけ (`connectHost` だけ) に限る。
  用意に失敗すると、`host.ts` はコンソールに出すだけで、画面の側は状態を待ち続ける (`host.ts` のコメントがこの change に送っている)
- client-core の端末の層 (`terminal.ts`) は保存先の口 (`TerminalStorage`: 端末 DB を開く (無ければ作る)・actorId の場所に作る・開く (無ければ null)・消す) を受け取る (A の Decision 1)。
  端末 DB の形式の記録が違えば、用意が reject する (A。端末の表を変えるたびに起きうる)。
  本体の端末の層の `close` は、閉じた印を立て、途中の `open`・`remove` を待ち、ハンドルと端末 DB を閉じる。閉じた後の `open`・`remove` は名前の無い `Error('the terminal is closed')` を投げ、境では `other` になる
- 境 (`terminal-channel/connect.ts`) の画面の側は、つなぐときに本体の状態を受け取るまで待ち、要求ごとに番号を振って応答を待つ (`pending`)。どちらも、知らせか応答が来なければ待ち続ける
- tsutil の `openSqliteWasm` は DB 1 つに Worker 1 つで、OPFS は opfs-sahpool、1 つのディレクトリが 1 つの DB (中身は直下の `.sahpool`)。`mode: 'create' | 'open'` が必須で、
  無ければ `SqliteWasmNotFoundError`、既にあれば `SqliteWasmAlreadyExistsError`。同じディレクトリは origin で 1 か所だけ (Web Locks `lockNamePrefix + directory`)、
  開いていれば既定で `SqliteWasmAlreadyOpenError`、`ifOpen: 'wait'` なら先の接続が閉じるか持ち主が終わるまで待つ。`signal` で待ちを中止でき、中止すると `signal.reason` で失敗する (中止済みの signal では、開く前に失敗する)。
  OPFS の DB を消す API は無い (tsutil の backlog に足し方がある)
- tsutil の backlog: Chromium では SharedWorker の中で dedicated Worker を作れないので、SharedWorker の中で DB を開けない。Worker が `error` を出さずに失われたら検出できない。
  背面のタブの凍結で Worker がロックとファイルを持ったまま残るかは確かめていない。`navigator.storage.persist` は利用側が決める
- pinipi の `SessionEndedError`: 接続が終わったときに、応答を待っている要求を reject する。nomie では `createWorkspaceOnServer` から境を越え、種類の表に無いので `other` になる (change `rely-on-session-end` の Decision 4 で、この change に送った)
- client-web の `tsconfig.app.json` は `lib` に `DOM` を入れ、`host.ts` も同じ設定で型検査される。client-core の `tsconfig.json` は `lib` を指定しない (既定で DOM が入る)

### 試作で確かめたこと (2026-12-14。コミットしていない)

Chromium 141 の headless と vite の dev サーバで、本体の Worker (`host.worker.ts`) の中で `createTerminal` と `serveTerminal` を動かし、ページの MessageChannel の片方を Worker に渡した。

- 口の形は OPFS に合う: 端末 DB を `mode: 'open'` で開き、`SqliteWasmNotFoundError` なら `mode: 'create'` で作る。ワークスペース DB は作るに `create`、開くに `open` (`SqliteWasmNotFoundError` なら null)
- 入れ子の Worker が動く (本体の Worker → DB ごとの sqlite の Worker)
- 再読み込みの後も残る。開き直しは、端末 DB が約 100 ms、ワークスペース DB が約 100 ms、用意の全体が約 230 ms (登録 1 つ)
- 引き継ぎ: 後のタブの本体が `navigator.locks.request(名前, { steal: true })` で本体のロックを取ると、前のタブの本体のロックの要求が `AbortError` で reject し、前の本体は端末の層を閉じた。
  後の本体は DB を `ifOpen: 'wait'` で開き、前の本体が閉じた後に開いた
- 本体の Worker が `self.close()` で終わると、その Worker の Web Lock も、入れ子の Worker の DB のロックも手放され、次のタブはふつうに開いた
- `vite build` が、本体の Worker と sqlite の Worker の両方のかたまりを出した
- review (同じ日。Chromium 141 の headless shell) で分かったこと: CDP の `Page.setWebLifecycleState` で凍結しても、ページと Worker のタイマーは止まらず `freeze` の event も出ない (凍結を確かめる手段にならない)。
  Worker の中でメモリを使い切らせると、ページごと落ちる (Worker だけが終わることはなかった)。試作のビルドを COOP/COEP の無い静的なサーバで開くと、入れ子の Worker が動き、再読み込みの後に登録が開いた
- 確かめていない: 2 つのタブがほぼ同時に引き継ぐ競合 (空の origin を含む)、Worker の module の読み込みの失敗

### 破れる不変条件と、許している箇所

Worker と OPFS と複数のタブにすると、次の 3 つの不変条件が、今の作りでは偶然守られているだけになる。

- 「origin の中で、DB を開いて使う本体は 1 つ」: 今はページごとにメモリの DB を作るので、タブを 2 つ開いても互いに触れない。
  OPFS に置くと、タブごとに本体を組み立てる作りでは、2 つの本体が同じ端末 DB とワークスペース DB を開こうとする。tsutil のディレクトリごとのロックは、同じ DB を 2 か所で開かないことまでは守るが、
  どちらの本体がどの DB を開けるかは DB ごとの先着になり、片方のタブだけが開けた登録と開けなかった登録が混ざる。
  許している箇所: `client-web/src/host.ts` が、ページを読み込むたびに無条件に本体を組み立てること
- 「端末 DB を開く口は、ほかの本体と並んでも、開くか作るかで決着する」(口の「無ければ作る」): 本体のロックは `steal` なので、引き継ぎの競合では 2 つの本体の用意が並ぶ。
  空の origin で、両方が「無い」を見てから作ると、後の本体の「作る」が `SqliteWasmAlreadyExistsError` で失敗し、用意が reject する。
  許している箇所: 試作の口の「開いて、無ければ作る」(調べてから作るまでの間に、ほかの本体が作れる)
- 「画面の側の要求 (つなぐ処理を含む) は、成功か失敗のどちらかで必ず決着する」: 今は本体が同じページにあり、本体の用意が失敗しても、画面は動かないだけで気づかれない。
  本体を Worker に置き、OPFS の端末 DB の形式が変わりうるようにすると、用意の失敗と Worker の読み込みの失敗で、画面の側のつなぐ処理が決着しない。
  許している箇所: `connect.ts` のつなぐ処理が状態の知らせだけで決着すること、`host.ts` が用意の失敗をコンソールに出すだけのこと

同じ種類の間違いを探した範囲:

- 調べてから作る: client-web の保存先の口の 4 つ。ワークスペース DB を作るのは新しい actorId (UUID) の場所で、ほかの本体と重ならない。開くは無ければ null で、作らない。消すは tsutil がロックの中で調べて消す (Decision 2)。端末 DB を開く 1 か所だけ (Decision 1)
- 相手が失われたときに、応答を待つ要求が決着しない: 要求と応答を番号で突き合わせる箇所を、nomie の `client-core/src`・`client-web/src`、tsutil の `src`、pinipi の client で探した。
  nomie では `connect.ts` だけ。状態を受け取った後に本体の Worker だけが失われる場合は、この change では扱わない (「ユーザーが判断する点」の 3)。
  tsutil の sqlite-wasm の呼ぶ側は、Worker の `error` で待っている要求を失敗にするが、`error` を出さずに失われた Worker は検出しない (tsutil の backlog。Non-Goals)。pinipi の要求は `SessionEndedError` で決着する (pinipi の spec)

### 案の比較 (複数のタブ)

- 案 1 (その箇所だけ): タブごとに本体を組み立て、DB のロックの先着に任せる。上の「開けた登録と開けなかった登録が混ざる」が起き、どちらのタブで書いたかで operation の置き場所が分かれる
- 案 2 (種類ごと): origin で 1 つだけの本体のロックを置き、ロックを持つ本体だけが DB を開く。後から開いたタブが引き継ぐ (`steal`)。2026-12-03 の explore で決め、2026-12-14 に範囲をユーザーが決めた
- 案 3 (種類ごと): SharedWorker に本体を置き、すべてのタブがつなぐ。Chromium では SharedWorker の中で DB の Worker を作れない (tsutil の backlog) ので、今の tsutil では置けない

案 2 を採る (Decision 4)。

### 案の比較 (用意の失敗)

- 案 1 (その箇所だけ): `host.ts` が用意の失敗をコンソールに出す (今の作り)。画面の側は状態を待ち続け、使う人は Worker のコンソールを見ないと気づけない
- 案 2 (種類ごと): 状態を受け取る前に届く知らせを、状態・用意の失敗・閉じたの 3 つにし、つなぐ処理はどれかで必ず決着する。届く前に Worker の `error` が出たら、ページがつなぐ処理を失敗にする
- 案 3: つなぐ処理に時間切れを持つ。前の本体を待つ用意 (Decision 4・6) と止まった本体を見分けられず、待ち時間の値が判断になる

案 2 を採る (Decision 5)。

## Goals / Non-Goals

**Goals:**

- client-web で、端末 DB とワークスペース DB を OPFS に置き、再読み込みの後も登録・actorId・ログイン中のユーザ・operation が残る
- origin で DB を開いて使う本体を 1 つにし、後から開いたタブが引き継ぐ。空の origin で 2 つのタブが並んでも、どちらかが使える
- 本体の用意の失敗 (端末 DB の形式の変化を含む) と Worker の読み込みの失敗で、画面の側のつなぐ処理が、種類の分かる失敗で決着する
- tsutil に、開いていない OPFS の DB を消す API を足す (別の change)

**Non-Goals:**

- パスワードの暗号化・「保存しない」選択肢 (別の PoC で扱う。2026-12-14 にユーザーが決めた)
- 保存した接続の設定を入れ直す口、登録のプラグインを足す口、端末 DB を失ったことの検出、起動時の再試行の broken の知らせ、保存の失敗の知らせ (画面と一緒に作る change)
- 端末 DB の形式が変わったときに、消してやり直す口 (「ユーザーが判断する点」の 1。画面の change)
- 状態を受け取った後に本体の Worker だけが失われたときの検出 (「ユーザーが判断する点」の 3。backlog)
- 複数のタブを同時に使うこと (タブが閉じたことの知らせ、境の両側のコードの版の照合。backlog の [4] の「複数のタブ」)
- Firefox・Safari・モバイルの確認 (2026-12-14 にユーザーが決めた)
- 保存領域が消されたときの回復 (`persist()` の結果は問わない。消されうることは受け入れる)
- 本体の Worker が生きていて、DB ごとの Worker だけが `error` を出さずに失われたときの検出 (tsutil の backlog)
- テストの実行環境と本番の SQLite の差を揃えること (「ユーザーが判断する点」の 5)
- 自動の再接続、ワークスペースの ID (backlog の「次に作る順」の 2)

## Decisions

### Decision 1: OPFS の保存先の口

client-web の保存先の口を、tsutil の `openSqliteWasm` の OPFS で実装する。置き場所は「ユーザーが判断する点」の勧める案 (端末 DB は `/nomie/terminal`、ワークスペース DB は `/nomie/workspaces/<actorId>`)。

- 端末 DB を開く (口の「無ければ作る」): `mode: 'open'` で開き、`SqliteWasmNotFoundError` なら `mode: 'create'` で作り、それが `SqliteWasmAlreadyExistsError` なら (ほかの本体が先に作った) もう一度 `mode: 'open'` で開く。
  3 回目の失敗はそのまま投げる (用意の失敗)。端末 DB は nomie のどこからも消さない (消す API はワークスペース DB にだけ使う) ので、作れなかった後の「開く」が「無い」になることは無く、回数は増えない。
  前の本体が作るのを中止して空の DB が残っても、表が 1 つも無ければ作る経路 (A の Decision 1) で用意できる。端末 DB を失ったことと初めての起動を区別しないのは A のまま (画面と一緒に作る change)
- 作る: `mode: 'create'`。開く: `mode: 'open'` で、`SqliteWasmNotFoundError` なら null を返す (ほかの失敗はそのまま投げ、「その他の失敗」の項目になる)
- 消す: tsutil の消す API (Decision 2) を、`ifOpen: 'wait'` と本体の中止の signal で呼ぶ。理由は下の開く処理と同じ: 持ち主が失われたか閉じている途中の DB では、ロックが手放されるのは `close` が解決するより後になる
  (tsutil の `close` は、接続を持つ Worker が失われた後、ロックが手放されるのを待たずに解決する。tsutil の change `delete-sqlite-wasm-opfs` の review)。待たずに消すと、`remove` の途中で登録だけが消え、DB が誰も指さないまま残る。
  A の口の「開いている間は呼ばない」はそのまま。守るのは test の helper の消す口の検査 (`test/src/helper/terminal.ts`。その actorId の接続が閉じ終わっていなければ reject する) で、Node のテストの中だけ。
  web 版でこれを破ると、失敗せずに nomie 自身が閉じるまで待つ (閉じなければ、引き継がれて中止されるまで待つ)。web 版の実行時の検査は無い
  - 中止されて消さずに終わると、登録は消えて DB だけが残る (誰も指さない DB。「ユーザーが判断する点」の置き場所の決定にある、一覧と登録を比べて見つける候補)。起きるのは、`remove` の途中で引き継がれたときだけ
- 開く・作るは、どれも `ifOpen: 'wait'` にする (「ユーザーが判断する点」の 2)。理由: 引き継いだ本体は、前の本体が閉じるまで DB を開けない (Decision 4)。
  前の本体はハンドルを閉じてから端末 DB を閉じるので、ふつうは端末 DB を開けた時点でワークスペース DB も手放されている。
  ただし前のタブが再読み込みや強制終了で終わったときは、入れ子の Worker のロックが手放される順は決まっていない (確かめていない) ので、ワークスペース DB も待つ。
  作るは新しい actorId のディレクトリで、待つことは起きない (待っても来ない経路)
- 端末 DB の開く・作る (3 つの呼び出しのすべて) と、ワークスペース DB の開く・消すに、本体の中止の signal を渡す (Decision 4。引き継がれたら待ちを取り下げる)。
  - 端末 DB の作るにも渡す: 空の origin で 2 つの本体が並ぶと、負けた本体の作るは勝った本体の DB のロックを待つ (`ifOpen: 'wait'`)。渡さないと取り下げられず、負けたタブのつなぐ処理が決着しない (3 回目の点検)。
    中止で空の端末 DB が残っても、表が無ければ作る経路で用意できる
  - ワークスペース DB の作るには渡さない: 新しい actorId のディレクトリなので待つことが無く、ロックを取った後に中止が届くと、tsutil は DB のファイルを作り終えてから失敗し、
    端末の層は作る口が失敗したときに消さないので、誰も指さない空のワークスペース DB が残る (2 回目の点検)
- 置き場所の規則 (ディレクトリの名前) は口の実装 (`host.ts`) の 1 か所にだけ書く。端末 DB には actorId だけを保存する (A の Decision 1)
- 採らなかった案 (種類ごと防ぐ): tsutil に「無ければ作る」の `mode` を足す。tsutil の「失われた DB の代わりに空の DB を黙って作らない」に反し、要る箇所は端末 DB の 1 か所だけ
- 前提: 試作で、作る・開く・無いことの区別が口の形に合うことを確かめた。開く経路の形式の照合を sqlite-wasm で走らせることと、形式の変化を見つける経路は tasks 1.1 で確かめる
- 守る仕組み: 型 (口の型 `TerminalStorage`)。tsutil の実行時の検査 (`mode` 必須、ディレクトリの書き方、開いている DB を消さない (待ってから消す))。test の helper の消す口の検査 (開いている間に消さない。Node のテストだけ)。
  ブラウザでの確認のスクリプト (Decision 10。空の origin で 2 つのタブをほぼ同時に開く。`check` には入らない)
- 考え直す条件: 端末 DB を消す処理を足すとき (「ユーザーが判断する点」の 1 の (b)(c)。作れなかった後の「開く」が「無い」になりうるので、回数の上限の理由を考え直す)。Tauri 版を作るとき (ファイルに置く。口の実装を替える)
- 戻せない (置き場所の名前は OPFS に残る)。開き方と消し方 (`mode` の順・`ifOpen`・ワークスペース DB の作るを除いて signal を渡すこと) は戻せる

### Decision 2: tsutil に、開いていない OPFS の DB を消す API を足す (tsutil の別の change)

tsutil の `sqlite-wasm.ts` に、OPFS のディレクトリを受け取り、その DB を消す関数を足す。nomie の change には含めず、tsutil の change として起票する
(tsutil の CLAUDE.md の「汎用ライブラリとして扱う」。前の例: `persist-terminal` の前提の `serializeTableDef` の直しは、tsutil の change `serialization-matches-ddl` で入れた)。

求める振る舞い (tsutil の change で spec と API の形を決める。ここに書くのは nomie が頼ること):

- 開いていない DB を消す: 保存先のロック (`lockNamePrefix + directory`。開く処理と同じ名前) を取り、`.sahpool` を消し、ディレクトリが空になったらディレクトリも消す (入れ子の DB のディレクトリを巻き込まない。tsutil の backlog の方針)。消し終わってからロックを手放す
- 開いている DB は消さない: tsutil の既定 (`ifOpen: 'fail'`) では、ロックが取れなければ何も消さずに `SqliteWasmAlreadyOpenError` で失敗する。
  開く処理と同じ `ifOpen: 'wait'` と `signal` を持ち、nomie は `'wait'` で呼ぶ (Decision 1。2026-12-14 にユーザーが決めた。tsutil の design の「ユーザーが判断する点」の 2)
- DB が無ければ何もしない (nomie の口の「無ければ何もしない」)
- ディレクトリの書き方の検査は、開く処理と同じ (`assertValidTarget` の OPFS の部分を共有する)
- Worker の中でも、ページでも呼べる (OPFS の非同期の API と Web Locks だけを使い、DB の Worker を作らない)
- tsutil のブラウザの検査 (`*.browser.spec.ts`) で、消した後に `mode: 'open'` が `SqliteWasmNotFoundError` になること、開いている DB を既定の扱いで消すと失敗して中身が残ること、
  入れ子の DB が残ること、閉じた直後に消せること、Worker がエラーで止まった直後に待つ扱いで消せること、待ちを中止すると何も消えないことを確かめ、`pnpm run check:all` を通す (サンドボックスの外)

- 理由 (tsutil に置く): `.sahpool` の置き方とロックの名前は tsutil の内部の判断で、nomie が OPFS を直接触ると、同じ規則を 2 か所に書くことになる (試作はディレクトリごと消していた。入れ子を巻き込み、開いている DB も消しうる)
- 守る仕組み: tsutil のブラウザの検査。nomie の側は、ブラウザでの確認のスクリプト (Decision 10) で、`remove` の後にディレクトリが無いことを確かめる
- 戻せる (API の形はコードだけ。消すことは戻せないが、消す対象は nomie の `remove` が決める)

### Decision 3: 本体を専用の Worker に置く

`client-web/src/host.ts` を本体の Worker の入口にする (端末の層・境の本体の側・保存先の口の組み立てを、今と同じくこのファイルだけが持つ)。
`client-web/src/terminal.ts` (ページ) は `new Worker(new URL('./host.ts', import.meta.url), { type: 'module' })` で Worker を作り、MessageChannel の片方を渡してつなぐ。
ワークスペース DB と端末 DB は、本体の Worker の中で tsutil が作る DB ごとの Worker に置く (入れ子の Worker)。

- 理由: 本体をページに置くと、タブを閉じたり再読み込みしたりするたびに本体ごと終わるのは同じだが、画面の描画と DB の処理が同じスレッドで競う。
  また、architecture.md の「画面と本体を分ける」の、境の向こうに本体を置く形を、web 版でも実際に通す (同じページの MessageChannel では、構造化複製できない値や用意の失敗の扱いが試されない)
- Worker の境界 (Window だけの API とページの module を、本体の側に入れない):
  - 型: `host.ts` を `client-web/tsconfig.app.json` から外し、`lib` を `ESNext` と `WebWorker` (DOM なし) にした `client-web/tsconfig.host.json` で検査する (`tsconfig.json` の references に足す)。
    `host.ts` から見た client-core は宣言ファイル (`skipLibCheck`) なので、client-core の `tsconfig.json` の `lib` も `ESNext` と `WebWorker` にする
    (client-core の本体の側は Worker で動き、画面の側の module も Window だけの API を使わない)。tsutil と pinipi のソースは、それぞれを読み込むプロジェクトの `lib` で検査される
  - lint: `host.ts` は client-web の相対の import をしない (ページの module (`terminal.ts` など。Worker を作る) を本体に入れない)。どこからも `host.ts` を import しない。
    `terminal.ts` の `connectHost` の import の許可を外す。client-web で本体の側を import できるのは `host.ts` だけのまま
- Worker を作る `new URL('./host.ts', ...)` を `terminal.ts` だけに限る仕組みは無い (lint の `no-restricted-imports` は `new URL` を見ない)。限る理由も今は無い (作っても、本体のロックで 1 つになる)
- 前提: 入れ子の Worker は dev サーバで動いた (試作)。ビルドしたものは tasks 1.2 で確かめる (vite の `worker.format` の設定が要るかもここで分かる)。
  型の境界は確かめた (2026-12-14。作業ツリーの外の一時的な設定で、`host.ts` と client-core の `src` を `lib` を `WebWorker` にして tsc にかけ、どちらもエラーが無かった)。
  実装で DOM だけの型に当たって通らなければ、止めて報告する
- 守る仕組み: 型 (`tsconfig.host.json` と client-core の `lib`)。eslint (本体の側を import できるのは `host.ts` だけ、`host.ts` は相対の import をせず、どこからも import されない)。ブラウザでの確認 (Decision 10)
- 戻せる

### Decision 4: 1 つのタブだけが使い、後から開いたタブが引き継ぐ

本体の Worker は、端末の層を用意する前に、origin で 1 つの本体のロック (`nomie:host`) を `steal: true` で取る。ロックを持っている間だけ端末の層を持つ。

- 引き継がれた (ロックの要求が `AbortError` で reject した) 本体は、次の順に行う:
  1. 開く処理の待ちを取り下げる: 保存先の口の開く処理に渡した signal を、`TerminalClosedError` を理由に中止する (tsutil の `signal`)。待っている開く処理とこれから呼ぶ開く処理はすぐ失敗するので、用意は短く終わる
     (端末 DB を開く前なら用意が `TerminalClosedError` で reject し、開いた後ならワークスペース DB が「その他の失敗」の項目になって resolve する)
  2. 用意が resolve していれば、本体の端末の層を `close` する (途中の `open`・`remove` を待ち、ハンドルと DB を閉じる。A の Decision 5)。閉じたことは通り道の向こうに知らせる (Decision 7)。
     reject していれば、境の本体の側が閉じたを知らせる (Decision 5)
  3. `close` が決着したら (成否によらず)、境の本体の側を終える (`end`。Decision 7): 新しい要求を受けるのをやめ、受けた要求に応答し終えてから、すべての通り道に最後の知らせ (`terminalEnded`) を送る。
     `end` が決着したら、`self.close()` で Worker を終える。Worker が終わると、入れ子の DB ごとの Worker も終わり、DB のロックは手放される (試作で確かめた)。
     閉じる経路の途中の失敗 (ワークスペースの `close` は、`operationLog.close()` が reject すると接続を閉じない) があっても、新しいタブは待ち続けない
- 引き継いだ本体は、DB を `ifOpen: 'wait'` で開き (Decision 1)、前の本体が閉じるか Worker が終わるのを待つ
- 引き継がれたタブは、再読み込みするまで何もしない (画面に「別のタブで使っている」を出すのは画面の change。この change ではコンソールに出す)。自動で取り戻さない (2 つのタブが取り合い続けるため)
- `steal` を使うのは、前のタブが凍結されていたりロックを手放さなかったりしても、後のタブが本体のロックで止まらないため (止まるのは DB のロックの待ちだけになる)。
  `steal` で取ったロックの持ち主はいつも 1 つなので、2 つのタブがほぼ同時に引き継いでも、ロックを持つ本体は 1 つ。負けた本体は、開く処理を中止して閉じる
- 名前は保存されないが、古い版と新しい版のタブが同時にあるときに引き継ぎが効くよう、変えるときは両方の版で同じ名前を使う期間を置く (守る仕組みは無い)
- 前提: 前の本体の `close` が決着すること (「いちばん自信の無い点」)。Worker が `self.close()` の直前に送った知らせと応答が、ページに届くこと (tasks 1.3)
- 守る仕組み: Web Locks (ロックの持ち主は 1 つ)。tsutil のディレクトリのロック (本体のロックが破れても、同じ DB を 2 か所で開かない)。
  ブラウザでの確認 (Decision 10 の引き継ぎと、2 つのタブの競合)。テスト (Node: `end` の途中に送った要求は、応答されるか、最後の知らせで `TerminalClosedError` になり、どちらでも決着する。Decision 7)
- 考え直す条件: 前のタブを待って一覧が出ないことが、実際に起きたとき (「ユーザーが判断する点」の 2)。web 版で複数のタブを同時に使うと決めたとき (backlog の [4] の「複数のタブ」)
- 戻せる

### Decision 5: 用意の失敗と、状態の前の Worker の失敗で、つなぐ処理を決着させる

- 境の本体の側 (`serveTerminal`) は、端末の層の代わりに用意の promise を受け取り、通り道をすぐにつなぐ (用意の前に渡された通り道を `host.ts` が待たせる今の作りを、境に移す)。
  用意が resolve したら状態を送る (今のまま)。reject したら、理由が `TerminalClosedError` なら閉じた (`terminalClosed`。Decision 4 の引き継ぎ) を、それ以外なら用意の失敗 (`setupFailed`) を送る。
  用意の失敗の原因は、形式の変化 (違った持ち主) か、その他の失敗 (名前と message) で、開けなかった項目の理由と同じ関数で分ける。用意の失敗の後につないだ通り道にも、同じ知らせを送る
- 画面の側のつなぐ処理 (`connectTerminal`) は、状態の前に用意の失敗を受けたら `TerminalSetupFailedError` (原因を持つ) で、閉じたを受けたら `TerminalClosedError` で reject する。reject した後に届いた知らせは捨てる
- `TerminalSetupFailedError` は `errors.ts` に置くが、種類の表には載せない (表は要求の応答の失敗の写しで、用意の失敗はつなぐときの知らせで越える。原因は JSON の値のまま持つ)
- 本体の Worker の入口 (`host.ts`) は、一番外のコードの最後の文で (境の本体の側を作り、ページから通り道を受ける listener を置いた後に) ページに「起動した」(`started`) を知らせる。
  それより前の一番外のコードの失敗は、どれも「起動した」の前の `error` になる (4 回目の点検)
- ページ (`client-web/src/terminal.ts`) は、「起動した」を受ける前で、かつつなぐ処理が決着する前に Worker の `error` を受けたら、種類によらず (読み込みの失敗は message の無い `Event`、評価の途中の失敗は `ErrorEvent`)、
  `TerminalSetupFailedError` (その他の失敗。名前は `WorkerLoadError`、message は `ErrorEvent` の message か、無ければ「本体の Worker を起動できなかった」の固定の文) で reject し、Worker を終える (`terminate()`)。
  「起動した」の後の `error` (動いている Worker の中の捕捉されない失敗。Worker を止めない) は、用意の失敗にせず、コンソールに出すだけ (Non-Goals)。
  「起動した」の後の用意の失敗は、境の知らせ (上) で決着する
  - 理由: 2 回目の点検で、Chromium の module Worker の読み込みの失敗の `error` は message の無い `Event` で、捕捉されない失敗では Worker が動き続けることを確かめた。
    用意の間は開いたワークスペースが中継サーバにつなぎ始めるので、その経路の捕捉されない失敗 1 つで、用意できたはずの本体を終えないようにする
- 理由: 決着させる場所を、状態の前の知らせ (`connect.ts`) と、ページの Worker の `error` の 2 か所にする。端末 DB の形式の変化は A の決定で用意の失敗なので、端末の表を変えるたびに起きる
- 前提: Worker の module の読み込みの失敗も、評価の途中の失敗も、ページの Worker の `error` になる (読み込みの失敗は 2 回目の点検で Chromium 141 headless shell で確かめた。評価の途中の失敗は仕様の知識。tasks 1.3 で両方を確かめる)
- 守る仕組み: 型 (知らせの型の union と原因の型)。テスト (Node: 端末 DB の形式の記録を書き換えて用意すると、つなぐ処理が `TerminalSetupFailedError` (端末 DB の持ち主) で reject する。
  用意が `TerminalClosedError` で reject すると、つなぐ処理も `TerminalClosedError` で reject する)。ブラウザでの確認 (Decision 10。端末 DB の記録を書き換えて再読み込みする)。
  ページの Worker の `error` の扱いは、tasks 1.3 の確認だけ (読み込めない Worker を作る口を、確認のためにページに足さない)
- 考え直す条件: 端末 DB を消してやり直す口を足すとき (「ユーザーが判断する点」の 1)。状態の後の本体の喪失を扱うとき (同じく 3。同じ閉じた状態に入れる)
- 戻せる

### Decision 6: 用意は、登録をすべて開こうとして決着してから resolve するまま

`persist-terminal` のいちばん自信の無い点 (用意がすべての登録を待つ) を考え直した。待つままにする。

- 理由: B で開く処理が待つのは、引き継ぎで前の本体が閉じるのを待つときだけで、前の本体はすべての DB を 1 回の `close` でまとめて閉じる (閉じる処理が失敗しても Worker を終える。Decision 4)。
  1 つの登録だけが長く待つ場面は、今の作りでは起きない。試作では、登録 1 つの用意が約 230 ms だった
- 「開いている途中」の状態を足さない (A の Decision 7 と同じく、状態と知らせが増え、要る場面がまだ無い)
- 前提: 前の本体の `close` が決着すること (Decision 4)。崩れると一覧そのものが出ない (「いちばん自信の無い点」)
- 考え直す条件: 前のタブを待って一覧が出ないことが実際に起きたとき。登録が増えて用意が目に見えて遅いと分かったとき (どちらも、項目に「開いている途中」を足す)
- 戻せる

### Decision 7: 本体の端末の層が閉じたことを知らせ、閉じた後の要求を `TerminalClosedError` にする

- `errors.ts` に `TerminalClosedError` を足し、種類の表に載せる (`terminalClosed`。項目なし)。本体の側の端末の層の閉じた後の `open`・`remove` はこれを投げる (今は名前の無い `Error`)
- 本体の端末の層は、`close` で一覧の項目をすべて除いて知らせた後に、閉じたの event を出す (ハンドルと端末 DB が閉じ終わるのは待たない。画面の側はそれを待つ必要が無い)。
  境の本体の側はそれを、つないだすべての通り道に知らせる (`terminalClosed`)。閉じた後につないだ通り道には、状態の後にすぐ知らせる
- 画面の側は、知らせを受けたら端末の層を閉じた状態にして、閉じたの event を出す。閉じた後の画面の側の `open`・`remove`・`createWorkspaceOnServer` は、送らずに `TerminalClosedError` で失敗する
- 境の本体の側に `end` を足す (引き継がれた本体が Worker を終える前に呼ぶ。Decision 4): 新しい要求を受けるのをやめ、受けた要求に応答し終えたら、すべての通り道に最後の知らせ (`terminalEnded`) を送って resolve する。
  画面の側は、最後の知らせを受けたら、待っているすべての要求 (ハンドルの要求も) を `TerminalClosedError` で reject する。
  通り道は送った順に届くので、本体が応答した要求の応答は最後の知らせより先に届き、残るのは本体が受けなかったか受ける前に終えた要求だけ (その要求は実行されていない)
  - 理由: 「閉じた」を送ってから Worker が終わるまでの間に、画面が「閉じた」を処理する前に送った要求は、`self.close()` の後に着くと誰も応答しない。画面の側の `pending` は応答でしか消えないので、
    不変条件「画面の側の要求は必ず決着する」が引き継ぎの経路で破れる (2 回目の点検。ブラウザで、長いタスクの終わりに送った要求が応答されないことを起こした)。
    許していた箇所は、`connect.ts` の要求が本体の応答だけで決着すること。決着させる場所を、最後の知らせを受ける 1 か所に足す
- 理由: 引き継がれたタブで、画面が「閉じた」を知り、閉じた後の要求が `other` の失敗にならないようにする
- 守る仕組み: 型 (種類の表から失敗の型を導く)。テスト (境を通したテストの `instanceof`、閉じたの知らせのテスト、`end` の途中と後に送った要求がどれも決着するテスト)
- 戻せる

### Decision 8: 境の本体の側で、`SessionEndedError` を「結果が分からない」に写す

`errors.ts` に `ResultUnknownError` を足し、種類の表に載せる (`resultUnknown`。項目なし)。
境の本体の側 (`serve.ts`) は、要求の失敗が pinipi の `SessionEndedError` なら、`ResultUnknownError` (cause に元の失敗) にしてから失敗の種類にする。要求の種類によらず 1 か所で写す。

- 今これが起きるのは `createWorkspaceOnServer` だけ (ほかの要求は接続を待たない)。作る要求の前に終わった (作られていないと分かる) ときも「結果が分からない」になる。
  呼んだ側が作り直すと、作られていれば `WorkspaceExistsError` で分かるので、分からない側に倒しても困らない
- 理由: 接続の要求を待つ処理を後から足したときも、写し忘れない (要求ごとに写すと、足すたびに書く)
- 採らなかった案: `createWorkspaceOnServer` の中だけで写す。足した要求で写し忘れても、`other` として境を越えて気づかない
- 守る仕組み: テスト (workspace-handle の「サーバのログインに応答する前にサーバが接続を切る」で、失敗が `ResultUnknownError` であることを確かめる。境を通したテストの `instanceof`)
- 戻せる

### Decision 9: 起動時に、ページで `navigator.storage.persist()` を求める

`client-web/src/terminal.ts` (ページ) が、本体の Worker を作るときに `navigator.storage.persist()` を呼び、結果をコンソールに出す (`console.info`)。結果を待たず、結果によって何も変えない。

- ページで呼ぶのは、`persist()` が Window だけにある (TypeScript の `lib.webworker.d.ts` の `StorageManager` に `persisted()` はあるが `persist()` は無い。ブラウザでは tasks 1.2 で確かめる)
- 呼べない環境 (`navigator.storage.persist` が無い) では呼ばない。失敗はコンソールに出す (`console.warn`。ブラウザでの確認がページの失敗として落ちないように `console.error` にしない)
- 守る仕組み: 本体の側で呼ばないことは、`host.ts` の型の境界 (Decision 3) が止める。呼んでいることは、ブラウザでの確認でコンソールの出力を見る
- 戻せる

### Decision 10: ブラウザでの確認は、複数のページを開くスクリプトで行い、`check` には入れない

`client-web/scripts/` に、vite の dev サーバ (とビルドしたものの preview) を立て、headless の Chromium で複数のページを開いて、次を確かめるスクリプトを置く (試作の `proto.ts` の形)。
既存の `browser-console.ts` は 1 つのページのコンソールを見るもので、そのまま残す (共通の部分は 1 か所にまとめる)。

- 再読み込みの後に登録と operation が残る (開く経路の形式の照合が sqlite-wasm で通る)
- 複数の operator を待たずに並べて呼ぶと、どれも resolve し、再読み込みの後に core ですべて読める (operationLog の直列化を sqlite-wasm で通す。「ユーザーが判断する点」の 5)
- 後から開いたタブが引き継ぎ、前のタブの画面の側が閉じたになる
- 2 つのタブをほぼ同時に開くと、本体は 1 つだけが残り、どちらのタブも止まらない。空の origin (端末 DB の無い状態) でも同じ
- `remove` の後に、そのワークスペース DB のディレクトリが無い
- ワークスペース DB の形式の記録を書き換えて開き直すと「形式の変化」の項目に、端末 DB の記録を書き換えて開き直すとつなぐ処理が `TerminalSetupFailedError` になる (sqlite-wasm で形式の変化を見つける経路を通す)。
  記録は、確認用のページ (`client-web/scripts/` の下の HTML。dev サーバだけが配り、ビルドに入れない) から tsutil で DB を直接開いて書き換える。
  本体の Worker に確認用の口は足さない。確認用のページの module には、sql-store と、client-core の `workspace.ts`・`internal-tables.ts` を import してよい eslint の例外を置く
  (client-core の 2 つは、形式の記録の表の名前と型を確認用のページに二重に書かないため。実装で足した。2026-12-14 にユーザーが承認)
- スクリプトの dev サーバは、今の `browser-console.ts` と同じく番号を固定しない (`port: 0`、`strictPort: false`)。使っている保存場所 (Decision 12) に触れない。
  vite は 0 を未指定として扱い、既定の 5173 (使われていれば次の番号) で配るので、毎回別の origin にはならない (実装で分かった。2026-12-14 にユーザーが承認)。
  確認の保存場所が空なのは、シナリオごとに新しいブラウザのコンテキストを使うため

- 理由: 引き継ぎと再読み込みは、ページを複数開くか読み込み直す必要があり、vitest の browser mode (1 つのページの中で走る) では書きにくい。tsutil は Worker・OPFS・Web Locks の単体を browser mode で確かめている
- サンドボックスの中では Chromium が起動しないので、サンドボックスの外で走らせる (tsutil の `check:all` と同じ)。`check` に入らないので、走らせ忘れても気づかない (書くだけの規約)
- 守る仕組み: 無い (CLAUDE.md の手順に書く)
- 考え直す条件: ブラウザでしか起きない間違いが、このスクリプトを走らせずにコミットされたと分かったとき (nomie にも `test:browser` を置く)
- 戻せる

### Decision 11: 動作確認の画面は、登録済みのワークスペースを使う

`App.vue` は、一覧に同じワークスペースの開いた項目があればそれを使い、無ければ開く。operator を呼んで core で読み、結果をコンソールに出す (今の `tagSample`)。

- 理由: 永続化すると、再読み込みの後は同じワークスペースが登録済みなので、今の作りでは 2 回目に `AlreadyOpenError` になり、`browser-console.ts` が失敗する
- 開けなかった項目 (形式の変化など) なら、その理由をコンソールに出す (`console.warn`)。つなぐ処理が失敗したら (用意の失敗、引き継がれた)、その失敗をコンソールに出す (用意の失敗は `console.error`、閉じたは `console.info`)
- 戻せる (画面は ui-shell で置き換える)

### Decision 12: dev サーバの番号を 35942 に固定する

`client-web/vite.config.ts` に `server.port: 35942` と `strictPort: true` を足す (今はどちらも無い。2026-12-14 にユーザーが決めた)。35942 が使われていれば、別の番号に移らずに起動しない (「ユーザーが判断する点」の 4)。

- `vite preview` (既定は 4173) と将来の配布先は、別の origin なので別の保存場所になる。web 版の登録は dev サーバの `localhost:35942` に置く、と CLAUDE.md に書く
- ブラウザでの確認のスクリプトは、設定を上書きして `port: 0` のまま (Decision 10。実際は 5173 か次の番号で配る)
- 守る仕組み: vite の `strictPort` (番号が使えなければ起動しない)
- 考え直す条件: 配布先を決めるとき (その origin が web 版の保存場所になる)
- 戻せる (設定だけ。ただし別の origin に保存したデータは、その origin でしか見えない)

### operation と同期について

operation の形式・ログ・同期の手順は変えない。冪等性・順序・競合の解決・未導入のプラグインの扱いに影響は無い。
「結果が分からない」で返った要求 (今は `createWorkspaceOnServer` だけ) は自動でやり直さない。

## Risks / Trade-offs

- [前のタブが凍結されているか、前の本体の `close` が決着しないと、新しいタブは一覧を出せない (Decision 4・6)] → 「いちばん自信の無い点」と「ユーザーが判断する点」の 2。
  前のタブを再読み込みするか閉じれば進む。閉じる処理が失敗したときは、前の本体が Worker を終えて手放す
- [端末 DB の形式が変わると、web 版はつなぐ処理の失敗で止まる] → 「ユーザーが判断する点」の 1。失敗の種類はコンソールに出る。戻すにはサイトのデータを消す (Migration Plan)。すべての登録とワークスペース DB を失う
- [状態を受け取った後に本体の Worker だけが失われると、待っている要求は決着しない] → 「ユーザーが判断する点」の 3。PC の Chromium でそうなる経路は見つかっていない (メモリ不足ではページごと落ちた)。backlog に残す
- [ブラウザが保存領域を消すと、その端末にしか無い operation を失う] → `persist()` を求める (Decision 9)。結果は問わない (2026-12-14 にユーザーが受け入れた。web 版は試用、Tauri 版はファイル)
- [端末 DB だけが失われると、空の一覧で始まり、ワークスペース DB は誰も指さないまま残る] → 検出は画面と一緒に作る change。置き場所を `/nomie/workspaces` の下にまとめたので、後でディレクトリの一覧と比べて見つけられる
- [保存したパスワードは平文で OPFS に残る] → 2026-12-14 にユーザーが受け入れた (暗号化は別の PoC)。ブラウザのプロファイルを読める者は、ワークスペース DB の中身も平文で読める
- [引き継がれたタブは、再読み込みするまで使えない] → 1 つのタブだけが使う決定のとおり。画面に出す文言は画面の change
- [競合で負けた本体が中止の前に開いたワークスペースは、一度中継サーバにつなぐ] → すぐに閉じる (Decision 4)。正しさは崩れない
- [引き継がれた本体の `end` は、受けた `createWorkspaceOnServer` の応答を待つ。中継サーバが応答しないと、Worker を終えるのが遅れる] → ふつうは端末の層の `close` で DB は手放されているので、新しいタブは待たない。
  閉じる処理が失敗して DB を持ったままのときだけ、新しいタブがその DB を待つ。pinipi の接続に時間切れは無い。起きる頻度は低いと見て、この change では扱わない
- [dev サーバの origin と preview・配布先の origin は、別の保存場所] → Decision 12。番号を固定し、使えなければ起動しない
- [本体の Worker が生きていて、DB の Worker だけが `error` を出さずに失われると、その DB の要求は決着しない] → tsutil の backlog のまま (この change では検出しない)
- [ブラウザでの確認は `check` に入らない (Decision 10)] → 走らせ忘れても気づかない。tasks の仕上げで走らせ、完了の報告に結果を書く
- [テストは node:sqlite で走り、OPFS の上の sqlite-wasm で走るのはブラウザでの確認だけ] → 「ユーザーが判断する点」の 5。式の深さの上限と拡張の差は揃えない。
  operationLog の直列化は、ブラウザでの確認で並べた operator を通すだけ (割り込みの順を網羅しない)
- [古い版のタブと新しい版のタブが同時にあり、本体のロックの名前が違うと、両方が本体を持とうとする] → DB のロックが同じ DB を 2 か所で開くことは防ぐが、後の本体は待ち続ける。名前を変えるときは同じ名前の期間を置く (Decision 4。守る仕組みは無い)

## Migration Plan

client-web は今メモリ上の DB なので、移す保存済みのデータは無い。この change から、dev サーバの origin (`localhost:35942`) の OPFS にデータが残り始める。

- 端末 DB の形式が変わって用意が失敗したとき (「ユーザーが判断する点」の 1) と、この change を戻すときは、ブラウザの開発者ツールでサイトのデータを消す
  (Chromium の Application の Storage の「Clear site data」。origin の OPFS がすべて消え、すべての登録とワークスペース DB と、同期していない operation を失う)
- 戻すときはコミットを戻してから、上のとおり消す (OPFS に残った `/nomie` は、誰も開かないまま残る)
