# Review

## 結論

直してから進める。この change が足す順序の不変条件は「識別子を保存してから同期を許す」。これを守るとされた workspace.spec のテストは、書かれた止め方 (識別子の表への書き込みを SQL の層で待たせる) では、`allowSync()` を保存の前に呼んでも落ちない。また、nomie の同期の門 (Decision 3) だけで足りるのに、pinipi の Decision 5 を前提として tasks の先頭で確かめさせている。同じ判断を 2 か所に置いていて、どちらを残すかが決まっていない。戻せない判断 (表 `workspace_identity` と種類 `identity`) には誤りを見つけていない。

## 指摘

### 「識別子を保存するまで同期しない」のテストは、`allowSync()` を保存の前に呼んでも通る

- 根拠:
  - tasks.md 4.1 は、保存の前で止める方法を「保存先の口を差し替えて、識別子の表への書き込みを待たせる」としている。design の Decision 2 と tasks 4.1 では、保存は `operationLog.exclusive` の中で行う。
  - ally の operation をログに書く経路は、どれも `exclusive` を通る。受信の `receive` と取り寄せの `fetchFrom` は、どちらも `pluginRuntime.applyReceived` を呼ぶ (`client-core/src/operation-sync.ts`)。`applyReceived` は `operationLog.exclusive` の中で書く (`client-core/src/plugin-runtime.ts:338`)。
  - そのため、保存の書き込みを SQL の層で止めると、`exclusive` の列は保存のところで止まる。`allowSync()` を保存の前に呼んでも、門を外しても、A の operation の書き込みは列で保存の後ろに並ぶ。その結果、spec のシナリオ「保存の前に ally が operation を送る」の THEN (書かれるのは保存のあと) は、常に成り立つ。
  - design の Decision 3 は、`exclusive` の順に頼る案を「仕組みで守れない」として退けている。ところがこのテストは、その順のおかげで通る。
- 確かさ: 書き込みの経路はコードを読んで確かめた。テストが落ちないことは、その経路からの推論 (実装は無いので走らせていない)。
- 放置した場合: workspace.ts の中で `allowSync()` と保存の順が入れ替わっても、どのテストも気づかない。この change が足す順序の不変条件を守る仕組みは、operation-sync の門の単体のシナリオだけになり、それを正しい時点で呼ぶことは書いただけの規約になる。
  直し方: 保存を `exclusive` に入る前で止めるか、保存が終わるまで B が ally の要求に応答しないことを観測する。

### nomie の門は pinipi の Decision 5 を要らなくするのに、依存として書かれている (同じ判断が 2 か所にある)

- 根拠:
  - nomie の Decision 3 は、`allowSync` の前に届いた `added` を記録するだけにし、ally からの要求を待たせ、接続の終わりで失敗させる。この門は、pinipi が `updateAllies` と要求をいつ渡すかに依らず成り立つ。
    - ログインの応答より前に届いても、同じく記録して待たせる。
    - 古いサーバや不一致で reject や失敗になれば、nomie は `fail` で接続を終え、許さない。
  - nomie の design の Context は、pinipi が「`loggedIn` を返した直後から渡すので、保存の前に届きうる」と書き、そのために門を置いている。つまり pinipi の Decision 5 は、nomie の順序に何も足していない。
  - それでも proposal.md の Impact (「`loggedIn` の前に ally を発行しないこと」) と tasks.md 1.1 は、これを前提として確かめさせている。
  - pinipi の Decision 5 は、pinipi の側に、取っておく・解放する・接続の終わりで失敗させる仕組みを足す。nomie の Decision 3 も、同じ形の仕組みを足す。
- 確かさ: 両方の design と spec、pinipi の今の `client/src/communicator/interface.ts` を読んで確かめた。pinipi のほかの利用者に Decision 5 が要るかは判断していない。
- 放置した場合: 同じ「ally とのやりとりは識別子が確定してから」の判断を、2 つのリポジトリが別々に実装し、別々にテストする。片方が壊れても他方で通るので、テストは気づかない。これは design 自身が Decision 2 で避けた形。撤回するときは 2 か所を直す。
  直し方: nomie では pinipi の Decision 5 を前提から外す (tasks 1.1 と proposal の依存)。pinipi の Decision 5 を残すかは、pinipi 単独の理由で決め直す。

### ally からの読むだけの要求まで待たせる根拠が無く、それが「いちばん自信の無い点」の原因になっている

- 根拠:
  - design が守る不変条件は「ally のデータを受け取った DB は必ず識別子を持つ」(Goals)。破れうるのは、B のログに書く経路 (`operate` の受信と、B 自身の取り寄せ) だけ。
  - `getPluginNames` と `getOperationsAfter` に答えても、B のログには何も書かれない。相手の A は、サーバの照合を通った ally。
  - それでも Decision 3 は 3 つの要求をすべて待たせる。その結果、A の側で応答の上限 (`defaultResponseTimeoutMs` の 30 秒。`operation-sync.ts`) を超える危険を design 自身が抱えている。
  - `getPluginNames` が失敗すると、A は B の `plugins` を undefined にし、その接続の間は B に配布しない (`enqueueSend`)。この影響は design の Risks の「取り寄せの失敗として知らせが出る」より大きい。
  - 推測: 許す前の `operate` も、書かずに成功で返せば足りる。許したあとの B の取り寄せが、記録した全 ally から、持っていない operation をすべて取る。そうすれば、待たせる仕組み (待たせた要求を接続の終わりで失敗させることを含む) が要らない。
- 確かさ: 書き込みの経路と A の側の扱いはコードで確かめた。`operate` を捨ててよいことは推測 (許したあとの取り寄せが失敗したときに、次の欠番の検知か次の接続まで遅れる)。
- 放置した場合: 不変条件から要らない待ちと、それを片付ける仕組みが入る。待ちが長引くと、A から B への配布が、その接続の間だけ止まる。
  - なお、design の「`exclusive` の列が長い (大きい取り寄せの適用の最中)」は、許す前の B には起きない。B は許すまで取り寄せず、未適用の再試行は接続より前に終わる (`workspace.ts` の `openWorkspace`)。

### 保存した識別子を、サーバのログインとワークスペースのログインの間に `exclusive` の中で読むと、認証の上限に掛かりうる

- 根拠:
  - pinipi のサーバは、セッションを開いてから 5 秒でワークスペースの認証を失敗として確定させる (`pinipi/server/src/communicator/interface.ts` の `createAuthed` と `authTimeoutMs ?? 5000`)。セッションは最初の要求 (`loginServer`) で開く。
  - design の Decision 2 の 1 は、`loginServer` のあとで `operationLog.exclusive` を待ってから `loginWorkspace` を送る。
  - ハンドルは接続を待たずに返る (`void connect()`) ので、画面がすぐ operator を呼ぶと、その間 `exclusive` が埋まる。
- 確かさ: 上限と開く時点はコードで確かめた。`exclusive` が 5 秒埋まることが実際にあるかは推測 (ふだんは短い)。
- 放置した場合: 埋まると、パスワードが正しいのに「失敗 (ワークスペースのログイン)」になる。原因は表に出ない。
  直し方: 識別子は、サーバへの接続の前に読む。

### `allowSync` が接続に結びついていない

- 根拠:
  - spec operation-sync の追加の要件は、「自身の接続が終わったら許していない状態に戻り、接続し直したあとは改めて許す」とだけ書く。接続していないとき (切断の後、次の接続の前) に `allowSync` を呼んだらどうなるかは決めていない。
  - 素直に実装すると、許した印が次の接続まで残り、次の接続では門が開いたまま始まる。
  - 今は害が無い。ハンドルは保存の後で状態を見て、失敗なら呼ばず (Decision 2)、ハンドルは接続し直さない。
- 確かさ: spec を読んで確かめた。害が出るのは、backlog にある自動の再接続を入れたとき (推測)。
- 放置した場合: 自動の再接続を足したときに、識別子を保存する前に同期が始まる経路ができ、気づく仕組みが無い。
  直し方: 接続していないときの `allowSync` は何もしないか例外にする、と spec に書く。

### 戻したときの扱いは「確かめていない」とされているが、コードから決まる

- 根拠:
  - `reconcileFormats` は、`open` の経路で、照合する持ち主の一覧にある記録だけを比べる。一覧に無い内部の種類の記録は、無視する (`client-core/src/db-format.ts` の手順 2。減った持ち主の検査は `loaded` の経路のプラグインと提供者だけ)。
  - そのため、この change の前の版は、`identity` の記録と表を持つ DB をそのまま開く。
- 確かさ: コードを読んで確かめた (実行はしていない)。
- 放置した場合: 戻して使ったあとで再び入れると、戻している間にサーバを作り直していれば、古い識別子の行が残っていて不一致になる。Migration Plan の「戻すときも登録し直す」で避けられるので、影響は小さい。

## ユーザーが判断すべきなのに、design に載っていない点

- **識別子の不一致で失敗したワークスペースは、そのまま書き込めるが、二度と同期せず、唯一の進み方 (外して登録し直す) で消える。** Decision 4 は「開いたまま使える」とする。client-web は接続の状態の段階をどこにも表示しない (`client-web/src` に `ConnectionState` や `stage` を読む箇所が無い。tasks 4.2 も「無ければ何もしない」)。そのため利用者は、不一致に気づかずに書き続け、書いた分は登録し直しで失われる。失敗のあとに書けるままにするか、少なくとも知らせるかは、要件として決める点。
- **pinipi の change の Decision 5 を残すか。** 上の 2 つ目の指摘のとおり、nomie はそれを使わない。残せば、pinipi の側に、要求を取っておく仕組みとそのテストが入る。

## 確かめられなかったこと

- pinipi の change も nomie の change も実装が無いので、テストは走らせていない。workspace.spec のテストが落ちないという指摘は、書き込みの経路からの推論。
- pinipi の実装で、取っておいた通知と要求を `loginWorkspace` の解決のどの時点 (同期的か、後のタスクか) に渡すか。nomie の門はどちらでも成り立つと読んだが、確かめていない。
- 許す前の `operate` を書かずに返したとき、許したあとの取り寄せですべて取り戻せること (3 つ目の指摘の推測の部分)。
- ブラウザ (sqlite-wasm の上の `exclusive`) での待ち時間。認証の上限 5 秒に掛かるかは測っていない。
