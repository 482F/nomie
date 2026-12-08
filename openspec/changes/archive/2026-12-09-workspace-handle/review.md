# Review

## 結論

直してから進める。方向と、ユーザーと確認済みの判断 (境を置く、JSON の値に限る、ログインを列にする、ユーザを全ウィンドウで 1 つにする) に新しい問題は見つからなかった。
ただし、design に書かれた境の検査の手順では、core の戻り値の `undefined` が検査を通り抜け、spec と食い違う。また、design がいちばん自信が無いとする写しのうち、別の通り道から閉じる経路をどのテストも通らない。どちらも design と tasks を少し直せば済む。

## 指摘

### core の関数が `undefined` を返すと、境の検査を通り抜けて画面に `undefined` が届く

- 根拠:
  - design.md:141-142 では、送る前にメッセージ全体からプロパティの値の `undefined` を落とし、そのあとで `findNonJson` をかける。
    design.md:123 では、core の応答は値を持つ成功で、operator などの応答は値の無い成功になる。
    core の戻り値が `undefined` なら、応答の値のプロパティが先に落とされ、値の無い成功と同じ形になって検査を通る。画面の側の呼び出しは `undefined` で resolve する
  - `findNonJson(undefined)` 自体は `[]` を返すので、落とす前に調べれば外れとして見つかる (`tsutil/src/json/index.ts:35-65`)
  - これは specs/workspace-handle/spec.md:66 の「本体の側の core の関数が JSON の値でない値を返したときも、画面の側の呼び出しは `NotJsonError` で失敗する」と食い違う。
    design.md:138 の「`any` の値は、境の実行時の検査で落ちる」も、`undefined` については成り立たない。
    戻り値のオブジェクトの中のプロパティの `undefined` も、同じく黙って落ちる (省略できるプロパティを許すため、こちらは design の意図どおり)
  - この change で直す種類の間違いは、まさに `undefined` を返す core である (`getMessage`・`getUser`・`getTagByName`、helper の `getItemIdByName`)。型の制約を `any` やキャストで通り抜けた分を拾うのが実行時の検査の役目のはずだが、いちばん起きやすい値を拾わない
- 確かさ: 確かめた (design の手順と `findNonJson` のコードを読んだ。実装は無いので、動かしてはいない)
- 放置した場合: 移し忘れた core や、型を迂回したテスト用のプラグインの core は、境を越えて `undefined` を返し続ける。画面の側の `=== null` の判定が黙って外れる。spec の「JSON でない戻り値」のシナリオ (Date) は通るので、テストでは見つからない
- 直し方: core の戻り値は、応答に包む前にその値だけを `findNonJson` で調べる (一番外の `undefined` を外れにする)。spec の「JSON でない戻り値」に `undefined` を返す場合を足す

### 別の通り道から閉じたときの写しの更新を、どのテストも通らない

- 根拠:
  - specs/workspace-handle/spec.md:208 は「同じ本体の別の通り道のハンドルも、閉じたになる」と書くが、シナリオが無い。
    「ハンドルを閉じる」の 2 つ (spec.md:210-218)、specs/terminal の「識別子で閉じる」「ハンドルを直接閉じる」「開いて閉じる」(terminal/spec.md:109-126) は、どれも 1 本の通り道だけで閉じて確かめる
  - tasks 4.1-4.3 で 2 本の通り道を使うのは、「後からつないだ通り道」「別の通り道からのログイン」「開いている途中に、別の通り道から開く」「閉じている途中に、2 つの通り道から開く」だけ。
    閉じる操作をした通り道とは別の通り道で、ハンドルが閉じたになり、`watch` が止まり、写しの一覧から除かれ、`removed` が出ることを確かめるテストは無い
  - design.md:30-33 は、写しをいちばん自信の無い点に挙げる。design.md の「端末の層」の、閉じたの知らせを 1 つにまとめる判断 (前の点検の指摘を受けて直したもの) も、閉じる操作をした通り道の側の振る舞いでしか確かめられない
- 確かさ: 確かめた (spec のシナリオと tasks を照らし合わせた)
- 放置した場合: Tauri の複数のウィンドウで、別のウィンドウが閉じたワークスペースの写しと `watch` が残る不具合が出ても、テストが落ちない
- 直し方: specs/terminal か specs/workspace-handle に「別の通り道から閉じる」シナリオを 1 つ足し、tasks 4.3 で確かめる (2 本目のハンドルの状態、`watch` が呼ばれないこと、一覧と `removed`)

### ワークスペースを見分けるキーを、画面の側から使えない

- 根拠:
  - design.md:176 は、(サーバの URL、`normalizeWorkspaceName` を通した名前) の組を作る関数を `workspace.ts` に 1 つ置く。
    一方、design.md:90 の画面の側に許す一覧には `workspace.ts` が無く、`@pinipi/client/**` も禁じる (design.md:91)。ハンドルが持つのは「ワークスペースの名前」だけで、正規化した名前かどうかは書かれていない (specs/workspace-handle/spec.md の「ハンドル」)
  - architecture.md:651 は、URL を開いた端末が、ワークスペースを名前で探すとする。backlog.md:42-44 は、名前で見分ける箇所は正規化を通した名前で比べ、規則を nomie にもう一度書かないとする
  - そのため画面の側で手に入る比べ方は、生の名前の文字列の一致だけになる。全角と半角のように、正規化すると同じになる名前を取り違える
- 確かさ: 許す一覧と関数の置き場所の食い違いは確かめた。ui-shell が名前の突き合わせを画面の側でするか、本体への問い合わせにするかは推測 (登録済みの一覧は次の change で本体の側に置かれる)
- 放置した場合: ui-shell で、lint の許す一覧を広げるか、正規化の規則を画面の側にもう一度書くか、生の名前で比べる誤りが入る
- 直し方: ハンドルの状態に見分けるキーか正規化した名前を載せる。またはキーを作る関数を、画面の側に許す module に置く

### tasks 4.2 の「読み込みの失敗」の確かめ方が、spec のシナリオと両立しない

- 根拠: specs/workspace-handle/spec.md:25 では、2 回目の `open` は同じ設定 (同じワークスペース) で開いて resolve する。
  tasks.md:59 は、そのワークスペースに接続した pinipi の communicator で、「成功する `open` が接続済みになるまで待っても ally の追加が通知されない」ことを確かめるとする。
  2 回目の `open` が接続済みになれば、その communicator には 2 回目の分の ally の追加が 1 回届く
- 確かさ: 確かめた (文の上の食い違い)
- 放置した場合: 書いたとおりに実装するとテストが落ちる。実装の途中で、期待値を変えるか止めるかの判断が要る
- 直し方: 「ally の追加が 1 回 (2 回目の `open` の分) だけ届く」と書く

### 閉じたワークスペースの部品が、pinipi の物理接続のリスナから参照され続ける

- 根拠: pinipi のクライアントは、同じ URL の物理接続をプロセスの中で共有する (`pinipi/client/src/communicator/websocket.ts:16-20`)。
  セッションごとに物理接続へ足すリスナは、セッションが終わっても外れない (`pinipi/client/src/communicator/interface.ts:200-213`。`handlers` から消す処理も無い。pinipi の backlog.md:11-13)。
  そのリスナは c2c の受信ハンドラを経て、閉じたワークスペースの operationSync・pluginRuntime・operationLog を参照する。
  design.md:267-277 の「ハンドルの `close`」と Risks は、この残り方を書いていない
- 確かさ: リスナが外れないことはコードで確かめた。閉じた部品が GC されずに残ることは、参照をたどって読んだ推測 (計測していない)
- 放置した場合: 同じサーバに別のワークスペースを開いている間は、閉じて開き直すたびに、閉じた DI の部品が残る (DB は閉じるので、残るのは JS のオブジェクト)。
  この change から開閉が画面の操作になり、次の change で本体が長く動き続けるので、今の client-web より起きやすい
- 直し方: Risks に書き、pinipi の backlog の項目を、永続化か常駐の端末より前に直すかを決める

### spec の `login('Alice')` が、ハンドルの `login(handle, displayName)` の形と合わない

- 根拠: specs/workspace-handle/spec.md:121 はハンドルの `login(handle, displayName)` を定め、spec.md:149 のシナリオは引数 1 つで呼ぶ。
  表示名を省略できるかは design に無い。この change は「省略できる引数は使えない」という方針をプラグインの API に入れるが、ハンドルの API がそれに従うかも書かれていない
- 確かさ: 確かめた
- 放置した場合: 実装で、引数を省略可能にするか、シナリオを変えるかを決めることになる (design に書いていない判断)
- 直し方: どちらかに揃える

## ユーザーが判断すべきなのに、design に載っていない点

無い。冒頭に挙げられた判断は、どれもユーザーと確認済みになっている。戻せない判断は無い、という記述も確かめた (operation と c2c の形式・鍵・保存するデータは変わらない。識別子はメモリの上だけにある)。

## 確かめられなかったこと

- Tauri の本体の置き場所と、ウィンドウの間で順序を保つ通り道 (環境が無い。ユーザーは試作せずに進めると確認済み)
- 実際の definer に JSON の値の型の制約を入れたときの、推論と補完。message の `TimelineOption` の `after?: never` のような、省略できる `never` のプロパティが通るか (tasks 1.1 が先頭で確かめ、崩れたら止める)
- ブラウザの MessagePort が、`onmessage` に代入した時点で受け取り始めること。dev の中継サーバが無いとき、Chromium の WebSocket の失敗が console のエラーになって `browser-console.ts` が落ちるか (tasks 5.1)
- eslint の `allowImportNames` が `regex` の pattern と組めることは、9.39.2 の規則のスキーマで確かめた。実際に落ちるかは走らせていない (tasks 5.2)
- テストは走らせず、試作もしていない。コードで確かめたのは次のとおり
  - `currentUser.get()` を読むのは `plugin-runtime.ts:217` (`can`)、`operation-log.ts:163` (`recordLocal`)、`login.ts:32` の 3 か所で、design の列挙と合う
  - operationSync は、取り寄せの失敗 (`exclusive` の reject を含む) を `runFetchQueue` の `catch` で捨てる (`operation-sync.ts:270`)。閉じた後に遅れて `exclusive` が reject しても、未処理の reject にならない
  - DI の `main` は、`adapt` の失敗を呼び出し元の reject まで伝える (`tsutil/src/di/injectable.ts:111-133, 186-197`)。接続の `close` は、登録の前でも後でも同じ実行役を閉じる (`tsutil/src/sql-store/interface.ts:160-188`)
  - pinipi の `connect` は resolve した時点で `hac` を持つ。`hac` を中断すると、`updateAllies` の removed と `disconnect` を同期的に出す (`pinipi/client/src/communicator/interface.ts:480-540`)
  - 中継サーバのポート 48702〜48704 は、どの spec ファイルも使っていない (使用中は 48700 と 48701)
