# Review

## 結論

直してから進める。design が名前を挙げた不変条件「画面の側の要求は必ず決着する」と「DB を開いて使う本体は 1 つ」に、用意 (createTerminal) の段階の穴がある。端末 DB の形式の変化 (A の決定で、端末の表を変えるたびに起きる) と、初めての起動で 2 つのタブが並ぶ競合で、画面が状態を受け取れずに止まったままになる。加えて、いちばん自信の無い点を確かめる tasks 1.3(c) は、この環境では凍結が効かず、「待ち続けない」という誤った結果を出しうる。

## 指摘

### 用意が失敗したとき、画面は決着しないまま止まる (喪失にも失敗にもならない)

- 根拠:
  - `client-web/src/host.ts:64` のコメントが「用意に失敗したら … 画面の側は状態を受け取れずに待つ。本体の喪失と一緒に次の change で扱う」と、この change に送っている。design にも specs にも、この経路の扱いが無い
  - 用意が reject する経路は実在する。`client-core/src/terminal.ts:151-152`・`91-103` (端末 DB の形式の照合の失敗で reject)。persist-terminal の design は「端末 DB の形を変えるたびに起きうる」「端末 DB は用意の失敗」と書いている (archive の design.md:27・67・129)
  - Decision 5 の喪失の検出は、本体の Worker が終わったときだけ働く。用意に失敗した Worker は生きたまま喪失を知らせるロックを持ち続ける。`connectTerminal` は `state` の知らせを受けるまで待つ (`terminal-channel/connect.ts:399`) ので、画面の側は決着しない
  - 同じく、本体の Worker が喪失を知らせるロックを取る前に失われると (module の読み込みの失敗など。Worker の `error` になる)、ページはロックの名前を受け取らない。tasks 4.2 は Worker の `error` をコンソールに出すだけとしている
- 確かさ: 確かめた (コードを読んだ。ブラウザでは走らせていない)
- 放置した場合: 端末の表に列を足すなどの変更のたびに、web 版は起動しても空白のまま止まる。手がかりは Worker のコンソールだけで、戻すには開発者ツールで OPFS を消す (Migration Plan の手順) しかないことに、使う人は気づけない。「必ず決着する」を design の Goals に掲げながら、用意の段階が仕組みの外にある

### 初めての起動で 2 つの本体が並ぶと、勝った本体の用意が `SqliteWasmAlreadyExistsError` で失敗する

- 根拠:
  - Decision 4 は、引き継がれた本体も「用意の後に閉じる」(負けた本体の用意は止めない)。そのため 2 つの本体の用意は並行に走り、本体のロックは用意を直列にしない
  - Decision 1 の端末 DB の開き方は「`open` で開き、`SqliteWasmNotFoundError` なら `create`」(試作 `/home/user/scratch/host.worker.ts:18-28`)。tsutil の `open` は、ロックを取って `.sahpool` が無ければロックを手放して失敗する (`tsutil/src/sql-store/sqlite-wasm.ts:256-258`・`287-291`)。調べてから作るまでの間に、もう一方の本体も「無い」を見られる
  - その後、先に `create` した本体が DB を持ち、後の本体は `ifOpen: 'wait'` で待ってから `create` し、既にあるので `SqliteWasmAlreadyExistsError` (`sqlite-wasm.ts:269-274`)。これは口の「無ければ作る」の外の失敗で、用意がそのまま reject する。上の指摘のとおり、その画面は止まる
  - 後から `steal` した本体 (勝った方) が後の `create` に回りやすい。勝った本体が端末の層を持てず、負けた本体は閉じるので、どのタブも使えない
  - tasks 1.3(a) と web-host の「2 つのタブをほぼ同時に開く」は、タブ A で端末 DB を作った後に B と C を開くので、この経路を通らない
- 確かさ: 確かめた (コードを読んで経路をたどった。ブラウザで起こしてはいない)
- 放置した場合: 新しい origin・OPFS を消した後・新しいブラウザのプロファイルで、2 つのタブがほぼ同時に開くと、どのタブも使えなくなる。design は「DB を開いて使う本体は 1 つ」を本体のロックで守るとしているが、用意の間は守られていない。同じ種類の間違い (用意の中の「調べてから作る」) は、今は端末 DB の開き方の 1 か所

### tasks 1.3(c) の凍結の確認は、この環境では凍結が効かず、誤って「待ち続けない」と出る

- 根拠: Chromium 141 headless shell (`/tmp/pwb`、playwright 1.56.1) で、Worker に Web Lock を持たせたページに CDP の `Page.setWebLifecycleState { state: 'frozen' }` を送った。3 秒の間、ページと Worker の 500 ms ごとのタイマーはどちらも止まらず、`freeze` の event も出なかった (`document.visibilityState` は `visible`)。試作の形でこれを行うと、前の本体はふつうに引き継ぎを処理して閉じるので、B は待たずに開き、「凍結しても待ち続けない」と読めてしまう
- 確かさ: 確かめた (凍結が効かないこと)。凍結が見えているページでは受け付けられないのか、headless だからかは推測
- 放置した場合: いちばん自信の無い点 (前のタブの凍結で新しいタブが一覧を出せない) が、確かめたことにされて進む。確認の手順には、凍結が効いたこと (タイマーが止まる、`freeze` の event) を確かめる段が要る。
  また、効いた場合も、強制した凍結で B が待つのはほぼ自明で、design が知りたい「Chromium が Web Lock を持つタブを実際に凍結するか」(と back/forward cache に入るか) には答えない。1.3(c) の結果で決めるとしている「待つか、待たずに失敗にするか」は、確かめても決まらない判断で、実質はユーザーに今判断を求めるもの

### 本体の喪失の検出が守る場面が、対象のブラウザで起きることを確かめていない (規模)

- 根拠:
  - backlog の動機は「Worker がブラウザに強制終了されたときに画面が検出できず」(`document/backlog.md` の「次に作る順」の 1 の B)。design の Context は「ブラウザによる強制終了 (メモリ不足など) は確かめていない」
  - Chromium 141 headless shell で、Worker の中でメモリを使い切らせた。Worker だけが終わることはなく、ページごと落ちた (playwright の `crash`、`page.evaluate` が `Target crashed`)。この場合、喪失を知らせる相手の画面も残らない
  - nomie のコードは本体の Worker の `terminate()` も `self.close()` も呼ばない (design の確認 1.3(b) と web-host の「本体の Worker が終わる」は、テストのために外から `terminate()` する)
- 確かさ: メモリ不足でページごと落ちることは確かめた。ほかに「画面が生きていて本体の Worker だけが失われる」経路が PC の Chromium に無いことは推測
- 放置した場合: `connectTerminal` の必須の引数、喪失を知らせるロック、terminal の要件「本体の喪失」とそのテスト、test の helper の口が、実際には起きない場面のために増える。`../CLAUDE.md` の「規模を大きくする根拠は、名前を挙げられる不変条件か、実際に起きた間違いの種類に限る」に照らすと、守る場面が起きることを先に確かめるか、起きないなら縮める判断が要る (`ResultUnknownError` は `SessionEndedError` の写しで実際に要る)

### 引き継がれた本体の Worker を残すので、新しいタブは前の本体の閉じる経路がすべて成功することに頼る

- 根拠:
  - Decision 4「本体の Worker は閉じた後も残り」。DB のロックは、その接続を閉じるか Worker が終わるまで手放されない (`sqlite-wasm.ts:281-285`)
  - ワークスペースの `close` は、`operationLog.close()` が reject すると `connection.close()` を呼ばない (`client-core/src/workspace.ts:490-491`)。端末の層の `close` は、ハンドルの閉じる失敗を待ってから端末 DB を閉じる (`terminal.ts:467-473`) ので、新しい本体は端末 DB を開けた後、その 1 つのワークスペース DB を待ち続け、用意は全体を待つので (Decision 6) 一覧が出ない
  - design の比較は「前の本体が自分で閉じる」に頼ることを挙げているが (いちばん自信の無い点)、凍結でない場合に、閉じた後に Worker を終えればロックは確実に手放される (Decision 5 がこの性質に頼っている) ことは比べていない
- 確かさ: `close` の経路は確かめた。`operationLog.close()` が実際に reject しうるかは確かめていない (推測)
- 放置した場合: 閉じる経路のどこかの失敗が、前のタブを閉じるか再読み込みするまで、新しいタブを止め続ける。Risks に載っていない

### origin が変わると、保存したものが黙って見えなくなる

- 根拠: OPFS と Web Locks は origin ごと。`client-web/vite.config.ts` は `server.port` も `strictPort` も指定しない (vite の既定は、5173 が使われていれば次の番号に移る)。`vite preview` も別の番号。端末 DB が無いと、初めての起動と区別せずに空の一覧で始まる (A の Decision 1)
- 確かさ: 設定は確かめた。vite の既定の振る舞いは文書の知識 (推測)
- 放置した場合: ほかの dev サーバが 5173 を使っていた日に、登録が消えたように見える (前の origin に残り、誰も開かない)。design は「置き場所の名前」を戻せない判断に載せているが、置き場所は origin を含む。どの origin で使うかは「ユーザーが判断する点」に無い

### 引き継がれた本体は、DB のロックの待ちを取り下げない

- 根拠: tsutil の開く処理は `signal` で待ちを中止できる (`sqlite-wasm.ts:44-49`・`559-568`) が、Decision 1・4 は使わない。引き継がれた本体は、前の本体を待ち、すべての DB を開き、接続を始めてから閉じる (`terminal.ts:262-268`、`openWorkspace` は接続を始める)
- 確かさ: 確かめた (コードを読んだ)
- 放置した場合: 競合のたびに、引き継ぎの時間が負けた本体の用意 1 回分だけ延び、負けた本体が中継サーバへ一度つなぐ。前の本体が凍結されていれば、負けた本体も勝った本体も一緒に止まる。正しさは崩れないが、1.3(a) で測る時間に効く

### 本体の Worker の側で使えない API を、型も lint も止めない

- 根拠: `client-web/tsconfig.app.json` は `lib` に `DOM` を入れ、`host.ts` も同じ設定で型検査される。Decision 9 の「`lib.webworker.d.ts` の `StorageManager` に `persist()` は無い」は事実だが (typescript 5.9.3 の lib.webworker.d.ts:8316 で確かめた)、`host.ts` はその lib で検査されないので、守る仕組みにならない。eslint の `host.ts` の規則は `webPatterns` だけで (`eslint.config.ts:200-203`)、`host.ts` がページの module (`terminal.ts` など。Worker を作る) を import することも止めない
- 確かさ: 確かめた
- 放置した場合: Window だけの API や、ページの module の import が本体の側に入っても、`check` は通り、ブラウザでの確認 (`check` の外) を走らせるまで出ない。小さいが、design の「守る仕組み」に書かれていない

## ユーザーが判断すべきなのに、design に載っていない点

- 端末 DB の形式が変わったときに web 版がどうなるか。今の design のままだと起動して止まり、戻すには開発者ツールで OPFS を消す (Migration Plan)。A で「端末 DB は用意の失敗」と決めたことが、この change から実際に使う人の前に出る
- 前のタブを待つか、待たずに失敗にするか (Decision 4・6)。design は tasks 1.3(c) の結果で決めるとしているが、上の指摘のとおり確認ではこの判断の材料が出ない
- どの origin (dev サーバの番号、preview、将来の配布先) を web 版の保存場所とするか
- backlog の B に載っていた、テストの実行環境と本番の差 (式の深さの上限 1000 と 10000、FTS3・FTS4 が node:sqlite にだけある) を、実際に保存し始めるこの change でも揃えないこと。design は Risks に「この change では変えない」と書くだけで、proposal の「未決事項の決め方」に無い。同じく backlog の B の「operationLog の直列化が、トランザクションが接続全体にかかることに依存し、テストは同期的な node:sqlite でしか走っていない」は design に触れられていない
- 本体の喪失の検出 (Decision 5) を、起きる場面を確かめずに作り込むこと (上の規模の指摘)

## 確かめられなかったこと

- Chromium (headless でない、PC の通常の版) が、Web Lock を持つタブや、その Worker を実際に凍結するか。back/forward cache に入ったページが本体と DB のロックを持ち続けるか
- 本体の Worker が強制終了されたとき、Web Lock が手放される時点と、入れ子の Worker の OPFS の SyncAccessHandle が手放される時点の順。ロックが先に手放されると、次の本体の `installOpfsSAHPoolVfs` が失敗しうる (tsutil は再試行しない。その登録は「その他の失敗」の項目になる)。推測で、走らせていない
- `operationLog.close()` が reject しうるか
- 初めての起動の競合 (2 つ目の指摘) を、ブラウザで実際に起こしてはいない
- 参考: 試作のビルド (`/home/user/scratch/dist`) を、COOP/COEP を付けない静的なサーバで Chromium 141 headless shell に開くと、入れ子の Worker が動き、再読み込みの後に登録が開いた (vite の既定の `worker.format` (iife) のまま)。design の未確認の前提のうち Decision 3 は、試作の範囲では成り立った。最終のビルドと `vite preview` は走らせていない
