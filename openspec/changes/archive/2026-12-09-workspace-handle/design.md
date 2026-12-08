# Design

## ユーザーが判断する点

- 戻せない判断: 無い。保存するデータの形式・端末の間の通信の形式・鍵の導出・ID は変えない。境のメッセージの形式は、1 つの端末の中の同じ版のコードの間でだけ使い、保存しない
- 確かめていない前提に乗る判断: 2 つ。どちらも「Tauri でも、本体を置く場所と、ウィンドウの間の通り道を用意できる」に乗る
  1. 画面と本体を分け、画面は通り道の向こうから使う (この change の方向そのもの)
     - 前提: 未確認 (client-tauri が無い)。候補は隠したウィンドウ (見えない webview の JS と timer が間引かれないかが未確認) と、別のプロセス (Node などで本体を動かし、ウィンドウとは localhost の WebSocket でつなぐ)。
       別のプロセスと WebSocket なら、置き場所も順序を保つ通り道も作れる見込みが高い。払うものは、実行環境を同梱する大きさ、node:sqlite で sqlcipher (backlog の client-tauri) が使えないこと、
       通り道の保護 (localhost の WebSocket には、同じ端末の任意の Web ページや他のプロセスもつなげる。WebSocket に CORS はかからない。
       本体は復号済みのワークスペースのデータを持ち operation を作れるので、起動ごとのトークンや Origin の検査が要る。一般に知られた性質で、Tauri では確かめていない)
     - 考え直す条件: client-tauri を作るときに、どの置き場所にも本体を置けないと分かったとき
     - 撤回で変わる範囲: 境・画面の側の写し・例外の作り直し (この change の 4 と 5)。本体の側 (3) と、プラグインの API の制約 (1) は残せる
     - 守る仕組み: 無い (Tauri で確かめるまで)
     - 先に Tauri の試作で確かめることもできる (隠したウィンドウが WebSocket と timer を止めずに動くか、ウィンドウの間で順序を保つ通り道があるか)。この design は、確かめずに進める前提で書いている
  2. 境を越える値を JSON の値に限る (プラグインの書き方が変わる)
     - 得失: どの通り道でも送れる (Tauri の通り道が JSON のテキストに限られても、別のプロセスとの WebSocket でも)。代わりに、core の関数の引数と戻り値、operation の関数の引数に、interface の型・`undefined`・Date・`void`・省略できる引数を使えない (無いことは null)。
       この制約は、境を越えない依存先面 (依存元のプラグインが同じ本体の中で呼ぶ core と operation) にもかかる
     - 前提: Tauri の通り道で構造化複製ができるかは未確認。できると分かっても、別のプロセスに置くなら JSON か バイト列になる
     - 考え直す条件: client-tauri で、本体の置き場所と通り道が構造化複製を運べると分かり、制約がプラグインを書く邪魔になっていると分かったとき
     - 撤回で変わる範囲: 型の制約を緩め、境の実行時の検査を構造化複製の検査に替える。プラグインの側は直さずに済む (広げる向きの撤回)
     - 守る仕組み: 定義の時点の型 (`any` は通る)、境の実行時の検査、画面の側のテストがすべて通り道を通ること (test の lint で守る)

ユーザーと確認済み (2026-12-03): 1 は試作せずに進める。2 は JSON の値に限る。並行したログインは、届いた順に 1 つずつ行う。
ログイン中のユーザは、同じワークスペースの全ウィンドウで 1 つにする (1 つのウィンドウでログインし直すと、全ウィンドウのユーザが変わる。次の change で、ワークスペースごとに端末 DB に保存する。
ウィンドウごとにする案は、operation の user がウィンドウで変わり、「この端末のユーザ」が決まらない)。
次に作る順の 2 (常駐の端末とワークスペースの ID) は、永続化の後に置く

## いちばん自信の無い点

画面の側の写しと、`watch` の組み直し。本体の状態 (一覧・ログイン中のユーザ・接続の状態・読み込んだプラグイン) を画面の側に写し、本体の知らせで更新する。
1 本の通り道では知らせが本体で起きた順に届くので、写しは本体の状態に追いつくが、前の版より仕組みが増え、写しと本体がずれる不具合はテストの入力でしか見つからない。
`watch` の実行し直しは本体と共通の関数にして、振る舞いを 1 か所に閉じる。

## Context

- 動機は proposal.md の Why、要件は specs/workspace-handle・specs/terminal・specs/plugin・specs/builtin-user・specs/operation-log
- 今の client-web は `usable.ts` の `createNomie` で DI のスコープを組み (sqlStore → pluginManager → currentUser → operationLog → pluginRuntime → c2c → operationSync)、
  `builtinPluginDefs` を読み込んで公開し、`Promise<Nomie>` を provide/inject で渡す。接続は `c2c-usable.ts` の `useC2c`、ログインは `WorkspaceSession.vue` のボタンで手で行う。retryUnapplied は呼んでいない
- test の c2c の端末 (`test/src/helper/c2c.ts` の `createClient`) は同じ順の DI の組み立てを別に持つ
- DI (`@my/util/di/injectable.ts`) は init の時点で依存先を同期的に引く。スコープを破棄する口は無い。tsutil の `SqlStore` は `close` を持つ (2026-11-20 の作り直し)
- pinipi のクライアントは `connect({ server: { url, pass }, workspace: { name, pass } })` の後に `loginServer` / `workspaceExists` / `createWorkspace` / `loginWorkspace` を持つ。
  `connect` が resolve した時点で `connected: true` と `hac` を持ち、以後はどの段階でも `hac.abort()` で接続を終えられる。
  パスワードからの導出は pinipi の中で行う (change `workspace-key-derivation`)。`createWorkspace` は既存の名前なら偽を返す (上書きしない)。
  接続が終わると `disconnect` の event を出す。切断時に応答待ちの c2s の要求を reject しない (pinipi の backlog)。
  ワークスペースの名前は NFKC に揃えてから使い、その関数 `normalizeWorkspaceName` を `@pinipi/client/workspace-secret.ts` から export している
- plugin-runtime の公開面 (`expose`) は operator・can・core・table を持ち、core の関数は 1 回ずつ `exclusive` の中で呼ぶ。`NotAllowedError` は `plugin-runtime.ts` にあり、`plugin` と `type` を持つ。
  `watch` は追跡用の面を通した core の呼び出しで依存 (呼んだプラグインと `pluginManager.getDependencies` の推移的な依存先) を集め、`changed` で実行し直す。
  実行し直しの状態 (実行中・待機・停止、実行中に出た `changed`) は `watch` の中に書かれている
- 手元の operation の user は、記録する時点のログイン中のユーザ (`operation-log.ts` の `recordLocal`)。`can` は呼んだ時点の値で判定する。
  builtin-user の `login` は、ログイン中のユーザを先に handle にしてから `register` を出し、失敗したら呼んだ時点の前の値に戻す。
  `login` を待たずに 2 回続けて呼ぶと、後の `login` が先の `register` の記録の前にユーザを切り替えるので、両方が `NotAllowedError` になり、戻すときに互いの値を上書きする
  (design-critic が既存の `setupPlugins` で再現した。event は `alice, bob, null, alice`)。今は 1 つの画面のボタンからしか呼ばれず、表に出ていない
- 定義 (`PluginDefinition`) は関数 (consume・operation・core) を含むので、構造化複製でも JSON でも境を越えない
- tsutil の rpc は要求と応答だけで、例外を文字列 (stack) にして返す。tsutil の `findNonJson` は、JSON のテキストを経て往復できない値の位置を返す (`undefined` には `[]` を返す)
- プラグインの形式 (type ごとの版と body のスキーマの直列化、テーブル定義の直列化) を求める関数は、test の helper (`test/src/helper/format-lock.ts` の `describePluginFormat`) にある
- Node の MessagePort は、`addEventListener` で受けるときも `start()` を呼ばずに届く (design-critic が Node 24 で確かめた)。ブラウザの MessagePort は `start()` を呼ぶまで届かない (HTML の仕様。ブラウザでは未確認)。
  どちらも `onmessage` に代入すると、その時点で受け取り始める
- 前の版 (2026-11-14) の design は、ハンドルを画面と同じ文脈に置く形だった。この版では画面と本体の間に境を置く (proposal.md の Why)

## Goals / Non-Goals

**Goals:**

- 画面は、通り道の向こうの端末の層とハンドルだけを使う。web (同じページの中)・test (Node)・後の Worker と Tauri で、画面の側のコードが同じになる
- 境を越えられない値と定義の使い方を、定義の時点の型と境の実行時の検査で落とす (Tauri を作るまで制約が使われずに破れることを防ぐ)
- 本体の側は、DI の組み立てと初期化の順を 1 か所に閉じ込める。常駐の端末 (次に作る順の 2) も同じ本体の側を使える
- 複数の画面の文脈が 1 つのログイン中のユーザを共有しても、切り替えが互いを取り消さず、operation に付く user が呼んだときの値になる

**Non-Goals:**

- 永続化した DB、端末 DB、起動時にすべて開くこと、actorId とログイン中のユーザの保存、本体を Worker に置くこと、web の 1 つのタブだけが使う仕組み (次の change)
- Tauri の本体の置き場所と通り道 (client-tauri)
- 画面の文脈が閉じたことや、本体が落ちたことの検出。境の向こうの呼び出しのやり直し
- 境の両側のコードの版の照合 (同じページ・同じ Worker の組み立てでは常に同じ。web の複数のタブを作るときに足す)
- バイト列を境で送ること (blob の change で要れば広げる)
- サーバの URL の正規化 (`ui-shell`。端末の層は URL の文字列をそのまま比べる)
- Vue の provide/inject と `defineUi`・`useWatch` ([3] の 4)
- 自動の再接続 ([4])、横断検索と通知

## Decisions

### 本体の側・境・画面の側に分ける (戻せる)

- client-core の本体の側: `workspace.ts` の開く関数 `openWorkspace` と作る関数 `createWorkspaceOnServer`、`terminal.ts` の端末の層 `createTerminal`、それらが組み立てる部品 (pluginManager・operationLog など)
- 境: `terminal-channel/` に、本体の端末の層を通り道につなぐ `serveTerminal` (`serve.ts`) と、通り道の向こうから使う `connectTerminal` (`connect.ts`)、両者が使うメッセージの型を置く
- 画面の側: `connectTerminal` が返す端末の層とハンドル。画面はこれだけを使う
- エラーのクラス (`NotAllowedError` と、この change で足すもの) は `client-core/src/errors.ts` に置き、本体と画面の両方がそこから import する (`NotAllowedError` は `plugin-runtime.ts` から移す)
- 守る仕組み: client-web の `host.ts` 以外のファイルが import できる client-core の module を、許す一覧に限る (eslint の `no-restricted-imports` の `patterns` で、client-core の全体を禁じてから一覧を除く)。
  許すのは `terminal-channel/connect.ts`・`terminal-channel/type.ts`・`errors.ts`・`workspace-key.ts`・`plugin/type.ts`・`plugin/definer/**` (定義の型)・`plugin/builtin/**` (定義)。
  あわせて `@pinipi/client/**` と `@my/util/sql-store/**` も `host.ts` の外では禁じる (接続と DB は本体だけが持つ)。
  `host.ts` は通り道をつなぐ関数 `connectHost(port)` だけを export し、`host.ts` を import できるのは `client-web/src/terminal.ts` だけ、import できる名前は `connectHost` だけにする
  (eslint の `no-restricted-imports` の `allowImportNames`。nomie の eslint は 9.39.2。効くことは tasks 5.2 で確かめる)。
  test では、`workspace.ts`・`terminal.ts`・`terminal-channel/serve.ts` を import できるのは helper の `test/src/helper/terminal.ts` だけにする (eslint)。
  どの規則も、パッケージ名での import と相対パスでの import の両方を押さえる (今の規則と同じく、相対パスは正規表現で書く)。
  同じファイルに当たる `no-restricted-imports` の設定は、後のものが前のものを置き換える (`eslint.config.ts` のコメント。design-critic が 9.39.2 で確かめた)。
  そのため、除くファイルの違う規則 (test の `helper/sql-store.ts` と `helper/terminal.ts`、client-web の `host.ts`) は、ファイルの組ごとに設定を分け、それぞれに今の規則の pattern も並べる。
  `no-restricted-imports` は動的な `import()` を見ない (design-critic が eslint 9.39.2 の実装で確かめた)。同じ pattern の一覧から、`import()` を禁じる `no-restricted-syntax` の規則も作る。
  今の client-core の境界の規則 (client-web・test・vue・`node:` を import しない) にも同じ穴があるので、同じ一覧から一緒に作る (パッケージごとの pattern の一覧を 1 か所に置き、静的と動的の両方の規則をそこから導く)
  本体の側の用意の失敗 (同じ名前の別の定義) も、helper を通して確かめる
- 常駐の端末は画面を持たないので、本体の側の端末の層を直接使う
- 比べた案:
  - 本体の側のハンドルをそのまま画面に渡し、境は Tauri を作るときに挟む: web と test で境の制約が使われず、破るコードが動き続ける (explore で退けた)
  - 本体の側にも画面の側と同じ形のハンドルを置き、テストを両方に通す: 同じ振る舞いの実装が 2 つになる。画面の側だけにすれば、境を通る経路が 1 つで、テストもそれだけでよい
  - 禁止する module を列挙する: 本体の部品 (plugin-runtime など) を画面で組み立て直すことを防げない (design-critic の指摘)

### 通り道 (戻せる)

- 通り道は `{ postMessage(message: unknown): void; onmessage: ((event: MessageEvent) => void) | null }` の形 (client-core も既定の lib で DOM の型を持つ)。
  ブラウザの MessagePort・Worker と、グローバルの `MessageChannel` の port は、そのまま渡せる (design-critic が tsc で確かめた。受け取り手の引数を `{ data: unknown }` にすると、strictFunctionTypes で通らない)。
  `node:worker_threads` の `MessageChannel` は、@types/node が `onmessage` を宣言していないので使わない。test の helper は Node 24 のグローバルの `MessageChannel` を使う。
  Worker と Tauri のウィンドウ間は、それを使う change で同じ形に包む
- 受け取りは `onmessage` への代入で始める (`addEventListener` と `start()` を使わない)。ブラウザと Node で `start()` の要否が違い、呼び忘れが Node のテストで見つからないため、`start()` の要らない入口だけを使う。
  通り道は境の専用なので、`onmessage` を 1 つだけ持てば足りる
- 1 つの画面の文脈につき 1 本の通り道。応答と知らせ (event) を同じ通り道で送るので、画面の側は本体で起きた順に受け取る (MessagePort は送った順に届ける)
- `serveTerminal(terminal)` は、端末の層と各ハンドルの event に 1 回だけリスナを足し、つないだ通り道の集合に知らせを配る `{ connect(port) }` を返す。
  `connect` は通り道を集合に加えて今の状態の全体を送るだけで、通り道ごとのリスナや購読を本体に足さない (購読は画面の側で行う)。
  端末の層の `added` では、そのハンドルにリスナを足してから、ハンドルの今の状態 (読み込んだプラグイン・形式・依存先・ログイン中のユーザ・接続の状態) を読んで、`added` の知らせに載せる。
  ハンドルを作ってからリスナを足すまでの変化 (接続のすぐの失敗など) を、写しが取りこぼさないため
  通り道の向こうが閉じたことを本体が知れなくても、残るのは集合の中の参照だけ (Risks)
- 1 つの本体に複数の通り道をつなげる (Tauri の複数のウィンドウ、後の web の複数のタブ)。この change では、テストで 2 本をつないで確かめる
- メッセージは client-core の判別できる共用体の型 (要求・応答・知らせ) にする。要求は通り道ごとの連番を持ち、応答は成功か失敗を持つ。
  成功は、値を返す要求 (core の関数) なら値を、値を返さない要求 (operator・`login`・`logout`・`close`・端末の層の `close`・`createWorkspaceOnServer`) なら値の無い成功を持つ
- 比べた案: tsutil の rpc を使う (要求と応答だけで、例外が文字列になり種類を保てない。知らせを同じ順で届ける仕組みも rpc の外に要る。tsutil を変えるほどの共通性が無い)

### 境を越える値は JSON の値に限る (前提に乗る。冒頭の 2)

- core の関数の引数と戻り値、operation の関数の引数 (operator と can の引数) を、JSON の値 (null・文字列・真偽値・有限の数と、それだけからなる配列とプレーンなオブジェクト。配列とオブジェクトは readonly でもよい) に限る
- 型: definer の `.core()` と `.operation()` が、関数ごとに引数と (core の) 戻り値の型を調べ、JSON の値でなければ「引数が JSON でない」「戻り値が JSON でない」の型エラーにする
  - tsc 5.9.3 の単体の試作で確かめた (design-critic も再現した): type の別名のオブジェクト・readonly の配列・省略できるプロパティ・branded の文字列は通る。interface の型・Date・`undefined` を含む戻り値・`void`・省略できる引数は型エラーになる。
    実際の definer の型引数の推論と補完 (`definer.completion.spec.ts`) が保たれるかは未確認 (tasks 1.1 で確かめる。保てなければ止めて報告する)
  - 無いことは null で返す。ビルトインの `getMessage`・`getUser`・`getTagByName` を変える (specs/builtin-user。message と tag の spec は無いときの値を書いていない)。
    省略できる引数は、必須にするか、引数のオブジェクトの省略できるプロパティにする。message の `post(text, tagIds = [])` は `tagIds` を必須にし、test の helper の `addItem(name, thenFail = false)` と
    `getItemIdByName` (undefined を返す) も直す。呼び出しの側 (`plugin-runtime.watch.spec.ts` の 6 か所、収束のテストの message の fixture など) も合わせる。operation の body は変わらない
  - 無いときの値を確かめる既存のテストの期待値を、spec の変更 (null) に合わせて直す。対象は `rg -n "getMessage|getUser\(|getTagByName|getItemIdByName" test/src` の結果 (2026-12-03 に 75 行) のうち、
    これらの関数の「無いとき」の値と型 (`toBeUndefined()`、`{ value: undefined }`、`X | undefined`) を確かめている箇所だけで、`undefined` を `null` に変える以外は変えない。
    直した箇所は、完了の報告に列挙する。行の番号で列挙しないのは、1.1 より前の作業で番号がずれ、design-critic の 2 回の列挙にも漏れがあったため
  - `any` は型の制約を通る (design-critic が試作で確かめた)。`any` の値は、境の実行時の検査で落ちる
- 実行時: 境の両側は、メッセージ (要求・応答・知らせのすべてと、その外枠。接続したときの状態の全体や、`added` に載せるハンドルの状態も含む) を JSON のテキストにして通り道に送り、受け手はそれを読み戻す。
  メッセージの型 (判別できる共用体) も JSON の値の型に制約する
  - core の戻り値は、応答に包む前に、その値だけを `findNonJson` で調べる (一番外の `undefined` を外れにする。包んでから落とすと、値の無い成功と同じ形になって通り抜けるため。design-critic の指摘)
  - 送る前に、メッセージの全体からオブジェクトのプロパティの値の `undefined` を落とし (型の「省略できるプロパティ」が `undefined` を許すため。JSON のテキストにするときと同じく、受け手にはプロパティが無い)、
    `findNonJson` で調べる。外れたら送らない: 画面の側の要求なら、その呼び出しを `NotJsonError` で reject する。本体の側の応答 (core の戻り値) なら、`NotJsonError` の失敗の応答を送る。
    本体の側の知らせなら、送らずに本体の側のコンソールに出す (リスナから投げない。Node では未処理の例外になり、本体を別のプロセスに置く案ではプロセスが落ちるため)。失敗は位置を持ち、値を持たない
  - 理由: 通り道は構造化複製で運ぶ (ブラウザの MessagePort、test の Node の MessageChannel)。値をそのまま渡すと Date や Map も届き、JSON のテキストしか運べない通り道を作るまで漏れが見つからない
    (design-critic が Node 24 で確かめた)。テキストにすれば、どの通り道でも同じ値が届き、検査を呼び忘れる経路も無い
  - 配列の中の `undefined` は落とさずに外れにする。`-0` と配列の添字以外のプロパティは `findNonJson` を通り、テキストにすると `0` に変わり、プロパティは消える (JSON の通り道と同じ。外れにはしない)
  - 払うもの: メッセージごとの `JSON.stringify` と `JSON.parse`。同じページでは小さい
- 知らせの detail は、本体の側で JSON の値に変換してから送る。ally から受け取った値をそのまま載せない: `incompatibleAlly` の `version` は ally が決める値 (バイト列もありうる) なので、JSON の値でなければ null にする。
  失敗は名前と message の文字列にする
- 守る仕組み: 型 (定義の時点。`any` は通る)、実行時の検査 (境がメッセージの全体をテキストにする)、テスト (画面の側のテストはすべて通り道を通る。test の lint で守る)
- 公開面から `table` を外す。テーブル定義は `Set` を持ち JSON の値でない。画面の側は、自分で import した定義の `table` を使う (thumbnail の登録などは定義から引く)
- 比べた案:
  - 構造化複製できる値 (`undefined`・Date・Map・バイト列): Tauri の通り道か別のプロセスとの通り道が運べないと送れない。広げるのは後からでも型の制約を緩めるだけで済み、狭めるのは使っているプラグインを直すことになる
  - バイト列を含める (`Json<Uint8Array>`。c2c と同じ範囲): 今の使い手が無く、`findNonJson` が Uint8Array を受け付けないので tsutil の変更が要る。blob の change で要れば広げる

### 定義は名前と形式で引く (戻せる)

- プラグインの形式を求める関数 `describePluginFormat` を test の helper から client-core の `plugin-format.ts` に移す (type ごとの版と body のスキーマの直列化、テーブル定義の直列化。JSON の値)
- 画面の側の `open(connection, defs)` と `select(defs)` は、定義の名前と形式で、本体のワークスペースが読み込んだプラグインと照合する。
  名前が同じで形式の違う定義は、読み込んでいないものとする (前の版の「同じ名前の別の定義の公開面を、宣言した定義の型で渡さない」を、境を越えても保つ)
- 照合のために、ハンドルの状態として、本体はそのワークスペースが読み込んだプラグインごとの名前・形式・推移的な依存先の名前を画面の側に渡す (読み込みは開くときだけなので、開いた後は変わらない)。
  `select` はこの写しと照合するので同期的に返す
- 形式が同じで core の関数の違う定義は見分けない。両側は同じ版のコードから組み立てるので起きない (Non-Goals の版の照合)
- 比べた案: 名前だけで引く (test の helper は同じ名前で版の違う item の定義を 2 つ持ち、本体と画面で取り違える)
- 次の change (永続化) のテーブル定義の変化の検出も、この関数を使う

### 端末の層は開けるプラグインの定義の一覧を持つ (戻せる)

- `createTerminal({ plugins, storage, checkReadScope })` の `plugins` は、開けるプラグインの定義の一覧。依存先もたどって名前ごとにまとめ、同じ名前の別の定義があれば作る時点で失敗する。user の定義は常に含める
- 本体の側の `open(connection, names)` は、プラグインの名前の一覧で開く。画面の側の `open(connection, defs)` は、定義の名前と形式を送り、本体は一覧の定義と形式を照合してから開く (違えば `FormatMismatchError`)
- 理由: 定義は境を越えない。次の change で登録したワークスペースを保存するときも、保存するのは名前
- 比べた案: 画面の側がプラグインのコードを本体に渡す (関数は境を越えない。要るのは動的な読み込みの change)

### 同じワークスペースの見分け方 (戻せる)

- 端末の層は、サーバの URL の文字列と、`normalizeWorkspaceName` (pinipi) を通したワークスペースの名前の組で、同じワークスペースかを見分ける。この組を作る関数を client-core に 1 つ置き (`workspace-key.ts`)、次の change の登録の突き合わせも使う。
  画面の側 (ui-shell の URL とワークスペースの突き合わせ) も同じ関数を使えるよう、`workspace-key.ts` は画面の側に許す一覧に入れる (中で pinipi の正規化を呼ぶが、画面の側は pinipi を直接 import しない)
  (backlog の「名前でワークスペースを見分ける箇所は pinipi の正規化を通した名前で比べる。規則を nomie にもう一度書かない」)
- サーバの URL は正規化しない (Non-Goals)。同じサーバを違う書き方の URL で開くと、2 つ開ける

### 閉じている途中のワークスペースを開く (戻せる)

- 同じワークスペースのハンドルが閉じている途中なら、`open` は閉じ終わるのを待ってから開く (reject しない)。閉じている途中のハンドルは一覧に無い (前の版と同じ)
- 待っている `open` は「開いている途中」に数える。閉じている途中に同じワークスペースの `open` が 2 つ来たら、後の方は `AlreadyOpenError` になる (Tauri の 2 つのウィンドウから同時に開く場合)
- 理由: 前の版は閉じている途中のハンドルと新しいハンドルを並べていたが、次の change でワークスペース DB を OPFS に置くと、同じ DB を同時に 2 か所で開けない (tsutil の sql-store の「同じ保存先を同時に開けるのは 1 か所だけ」)。
  今から待つ形にすれば、次の change で spec を変えずに済む
- 比べた案: 閉じ終わるまで `alreadyOpen` で reject する (閉じてすぐ開き直す画面の操作が失敗する)

### 開く関数と初期化の順 (本体の側。戻せる)

- `openWorkspace({ connection, plugins, storage, checkReadScope })` の `storage` は `() => Promise<SqlConnection>` で、開いた接続を返す
  (client-web は `openSqliteWasm` のメモリ DB、test は helper の `sql-store.ts` が `SQL_YIELD` に合わせて作る node-sqlite のメモリ DB)。次の change で、ワークスペースごとの保存先を受け取る形に広げる。
  接続を DI に登録するのは client-core (`interface.ts` の `sqlStoreI` で登録する。tsutil の両方の実装の `initSqlStore` と同じ 3 行)。DI のスコープは client-core の中に閉じ、組み立ての側 (`host.ts` と test の helper) は DI に触らない
  (design-critic の指摘。前の版の `(scope) => Promise<void>` は、architecture.md の「tsutil の DI は client-core の内側だけで使う」に例外が要り、組み立ての失敗で接続を閉じられなかった)
- DI の順は今の client-web と同じ: currentUser (初期値 null) → sqlStore → pluginManager (`checkReadScope`) → operationLog (新しい actorId) → pluginRuntime → c2c communicator (pinipi の websocket) → operationSync
- 失敗したときの後始末: DI の組み立てが失敗したら、`storage` が返した接続を `close` で閉じてから reject する (登録の前でも後でも、接続の `close` で閉じられる。tsutil の sql-store の spec)。
  読み込みに失敗したら、operationLog と sqlStore を閉じてから reject する (接続はまだ始めていない)。次の change で OPFS に置くと、閉じないと同じワークスペースを開き直せないため。
  どちらの後始末もテストで確かめる: 組み立ての失敗は、文を失敗させる実行役で作った接続 (tsutil の `createSqlConnection`) を `storage` に渡して起こし (operationLog の表の作成で失敗する)、
  接続の `close` が呼ばれたことを数える。読み込みの失敗も、接続を包んで `close` を数える
- 閉じる経路は node:sqlite と sqlite-wasm で違いうる (sqlite-wasm の `close` は Worker を終える)。テストの 1 つのシナリオ (開いて閉じ、同じ設定で開き直す) を、
  tsutil の `openSqliteWasmInThisThread` のメモリ DB (Node で同じ wasm を動かす) を保存先にして走らせる。Worker を通る経路はブラウザでしか通らない (tasks 5.1 の動作確認)
- そのあと渡された定義を読み込み (user を含む)、`retryUnapplied` を待ってから接続を始めて返す。operationSync は接続するまで何もしないので、architecture.md の順 (actorId → プラグイン → retryUnapplied → 同期 → 接続) を守る
- actorId は開くたびに `crypto.randomUUID()` で作る (保存先は毎回新しいメモリ上の DB。次の change で変える)

### 接続は待たずに、状態の機械で知らせる (戻せる)

- 接続の状態は `{ status: 'connecting' } | { status: 'connected' } | { status: 'failed'; stage: 'connect' | 'serverLogin' | 'workspaceLogin' } | { status: 'disconnected' } | { status: 'closed' }`。
  失敗の原因の値は境を越えないことがあるので、状態には持たせず、本体の側でコンソールに出す
- 開く関数は `connect` → `loginServer` → `loginWorkspace` を待たない非同期の処理として始めて返す。`loginServer` / `loginWorkspace` が偽ならその段階の失敗にして接続を終える
- c2c の `disconnect` の event を状態に反映する: 接続済みなら切断、接続中なら今の段階の失敗にする (pinipi が応答待ちの要求を reject しないため)
- 失敗と切断の後は接続し直さない (再接続は [4])

### ログイン中のユーザの切り替えと operation の user (戻せる。問題への対処)

- 破れた不変条件: architecture.md の「ユーザとログイン」の「ログインが失敗したのにログイン中、という状態を残さない」と、切り替えが呼んだ順に効くこと。
  許していた箇所は 2 つ: `login` が `register` の記録までの間に他の切り替えを受け付けること、operation の user を記録する時点に読むこと (呼んでから記録までの間の切り替えが入る)
- 同じ種類の間違いが起こりうる他の箇所 (`currentUser.get()` を呼ぶ箇所を grep した。client-core と client-web): `can` は呼んだ時点で読むので起きない。`recordLocal` は記録する時点で読む (下で直す)。ほかに読む箇所は無い
- 案:
  - その箇所だけ: `login` が、自分の設定した値のままのときだけ前の値に戻す。並行した 2 つの `login` は、先の方が `NotAllowedError` のまま残る (先の `register` が後のユーザで記録される)
  - 種類ごと防ぐ (採る): ハンドルの `login` と `logout` を、ワークスペースごとの 1 本の列で呼んだ順に 1 つずつ行う (前の切り替えが終わるまで次を始めない)。
    あわせて、operator の operation の user を、記録する時点でなく operator を呼んだ時点の値にする (`can` と揃える)。
    さらに `login` は、ログイン中のユーザを先に変えずに、その handle を user にした `register` を記録し、記録できてからログイン中のユーザを変える (前の値に戻す処理が要らなくなる)。
    そのため plugin-runtime に、user を指定して operator を呼ぶ内部の口 (`operateAs`) を足す。公開面にもハンドルにも出さず、本体の `login` だけが使う。
    「`login` だけが使う」は、client-core の lint で、`workspace.ts` の外での `operateAs` のプロパティの参照を禁じて守る (`no-restricted-properties`)。
    「手元で作る operation の user は null か規則に合う handle」(architecture.md の「ユーザとログイン」、spec current-user) は、今は `currentUser.set` の検査で守っている。
    operationLog が currentUser を読まなくなるので、検査を operationLog の記録 (`recordLocal`) に移す: 渡された user が null か規則に合う handle でなければ、記録せずに失敗する (specs/operation-log)。
    `operateAs` の呼び手が増えても、規則に合わない user は記録されない
    ログインの途中にほかの画面で作った operation は、前のユーザで記録される (ログインが終わるまでは前のユーザのため)。登録に失敗した handle の operation が配られることは無い
- 振る舞い: 続けて呼んだ `login(alice)`・`login(bob)` は両方成功し、最後は bob。`login` の途中に呼んだ `logout` は、`login` が終わってから効く。
  ログイン中のユーザの変化の event は、`register` の記録の後に出る (specs/builtin-user の「ログイン」を変える)
- 守る仕組み: 列はハンドルの `login`・`logout` の中にあり、ハンドルはログイン中のユーザを設定する口を他に持たない。テスト (specs/terminal の「知らせの順」、specs/workspace-handle の「ログインの途中のログアウト」、specs/operation-log の呼んだ時点のシナリオ)
- 列は builtin-user の `login` 関数の中には置かない (DI のスコープごとの部品でなく、関数のため)。test の helper から `login` を直接呼ぶテストは、今までどおり順に待つ。
  `login` 関数は、user の公開面の代わりに、`getUser` と「user を指定した `register`」を受け取る形にする

### ハンドルの形 (戻せる)

- ハンドルと端末の層の関数も、プラグインの API と同じく省略できる引数を持たない (`login(handle, displayName)` の表示名も必須。登録済みの handle なら使われない)

- ハンドル (画面の側の端末の層の `get(id)`・`list()` と `open` が返すもの) は、識別子・サーバ・ワークスペースの名前、`select`、ログイン中のユーザ・`login`・`logout`、接続の状態、失敗の event、`close` を持つ。
  キーごとの公開面と `watch` は持たない (識別子から引く側は定義を知らず、型も作れない)
- 公開面と `watch` は、定義の組で `select` して得る `{ plugins, watch }` が持つ。`open(connection, defs)` は `{ handle, plugins, watch }` を返し、`plugins` と `watch` は `handle.select(defs)` と同じものになる
  (開いた定義は必ず読み込まれているので、無いことを扱わずに使える)
- 1 本の通り道の中では、同じ識別子のハンドルは同じオブジェクト (`open` の `handle` と `get(id)` が等しい)。[3] の 4 の composable は、識別子から `get` で引いて `select` する
- 比べた案: ハンドルが `open` の定義のキーごとの公開面を持つ (前の版の形。識別子から引いたハンドルと形が分かれ、別の通り道からは型を作れない)

### 画面の側の写し (戻せる)

- 画面の側は、本体の状態のうち同期的に読むもの (開いているワークスペースの一覧、各ハンドルの読み込んだプラグイン・ログイン中のユーザ・接続の状態) を写しとして持ち、本体からの知らせで更新する
- `connectTerminal(port)` は、本体から今の状態の全体を受け取ってから resolve する。以後は変化の知らせで写しを更新し、写しを更新してから画面の側の event を出す
- 写しを持たない案 (読むたびに問い合わせる) は採らない: ログイン中のユーザと接続の状態は画面の描画で同期的に読みたく、`select` は `defineUi` が描画の前に同期的に呼ぶ

### `watch` の実行し直しを 1 つの関数にする (戻せる)

- plugin-runtime の `watch` から、実行し直しの状態の機械 (実行・待機・停止、実行中の `changed` で捨てて実行し直す、受け取り手の例外を投げ直す、追跡用の面を使える間) を `watch.ts` の関数に取り出す。
  受け取るものは、追跡しながら core を呼ぶ手段、プラグインの名前から推移的な依存先を引く手段、`changed` の購読
- plugin-runtime の `watch` (本体の側) と画面の側の `watch` (`open` と `select` が返すもの) の両方がこれを使う。画面の側の core の呼び出しは境の要求、依存先は写し、`changed` は本体からの知らせ
- change-notification の振る舞いは変えない。既存の `watch` のテスト (`plugin-runtime.watch.spec.ts`) は、`post` の引数と、`getMessage` の無いときの値と型の直し (上の「境を越える値」) の外は変えずに通す
- 応答と `changed` の順が入れ替わっても取りこぼさない: `changed` の購読は読む関数の実行より先に始め、実行中の `changed` は実行し直し、実行の後の `changed` は依存と照合する。
  入れ替わると余分に実行し直すことはある (同じ通り道では入れ替わらない)
- 比べた案: 画面の側に別に書く (同じ振る舞いを 2 か所に書き、片方だけ直す間違いを招く)

### 例外は種類と、種類ごとの項目を付けて渡す (戻せる)

- 本体は失敗を、種類と message と種類ごとの項目で返す: `notAllowed` (`plugin`・`type`)、`notJson` (`path`)、`formatMismatch` (`plugin`)、`workspaceClosed`、`workspaceExists`、`alreadyOpen`、`other`
- 画面の側は種類から `errors.ts` のクラスを作り直して reject する (`NotAllowedError` は今のコンストラクタの引数 `{ plugin, type }` をそのまま渡せる)。`other` は message だけの `Error`。stack は境を越えない
- 種類とクラスの対応は `errors.ts` の 1 つの表 (種類 → クラスと、種類ごとの項目の取り出し) に置き、メッセージの失敗の型、本体の側の「エラーから種類へ」、画面の側の「種類からクラスへ」をすべてこの表から導く。
  表に無いクラスのエラーは `other` になる。クラスを足すときに表を直し忘れると、境を通したテストの `instanceof` で落ちる
- broken の知らせは operation (JSON の値) と、失敗の名前と message を渡す

### ハンドルの `close` (戻せる)

- 1 回目で: 閉じた印を立てる (以後のハンドルの呼び出しは `WorkspaceClosedError`) → 状態を閉じたにして知らせる → 接続を終える → 本体が pluginRuntime・operationSync・c2c に足したリスナを明示的に外す →
  operationLog を閉じる (下) → sqlStore を閉じる。2 回目以降は 1 回目と同じ Promise を返す
- operationLog に `close()` を足す: 呼んだ後の `exclusive` は処理を始めずに `WorkspaceClosedError` で reject し、呼ぶ前に列に入った処理が終わったら resolve する (specs/operation-log)。
  接続を終えた後も、応答を受け取り済みの同期の処理 (operationSync の取り寄せの続き) が遅れて `exclusive` に入ることがあるので、閉じた後の DB に触らせないため (design-critic の指摘)。
  遅れた処理の失敗は、operationSync が今と同じく捨てる
- 接続の終え方: `connected` なら、どの段階 (サーバのログイン・ワークスペースのログインの応答待ち、接続済み) でもすぐに `hac.abort()` する。
  `connect` の途中なら、`connect` が resolve した直後に `hac.abort()` し、次の段階に進まない (`close` は `connect` の決着を待たない。pinipi が応答待ちを reject しないため)
- 画面の側は、閉じたの知らせで、そのワークスペースの `watch` をすべて止める。閉じる前に送った要求は、本体が順に処理して応答する (閉じた印の後なら `workspaceClosed`)
- 前の版は「DB は閉じない」だったが、tsutil の `SqlStore` が `close` を持つようになったので閉じる

### 失敗の知らせ (戻せる)

- ハンドルの `addEventListener` で `broken`・`syncFailed` (operationSync の `failed`)・`incompatibleAlly` を出す。detail は JSON の値にして渡す (失敗は名前と message)
- client-web は今と同じく、`broken` を `console.error`、`syncFailed` と `incompatibleAlly` と接続の失敗を `console.warn` に出す (画面での扱いは backlog の「client-web」)

### 端末の層 (戻せる)

- 本体の側: `{ open(connection, names), get(id), list(), close(id), addEventListener('changed') }`。`changed` の detail は `{ id, type: 'added' | 'removed' }`
- `open` は、同じワークスペース (上の「見分け方」) が一覧にあるか開いている途中なら `AlreadyOpenError` で失敗し、閉じている途中なら閉じ終わるのを待つ。
  それ以外は `crypto.randomUUID()` の識別子で開き、resolve したら一覧に加えて `added` を出す
- ハンドルが閉じたになったら一覧から除いて `removed` を出す
- 境 (`serveTerminal`) は、端末の層の一覧とは別に、識別子からハンドルを引く表を持ち、ハンドルが閉じ終わるまで残す。閉じている途中のハンドルへの要求も、そのハンドルに渡す
  (閉じた印の後なので `WorkspaceClosedError` になり、2 回目の `close` は 1 回目が終わったときに resolve する)。表に無い識別子への要求は `WorkspaceClosedError` にする
- 境は、端末の層の `removed` を画面の側へそのまま送らない。ハンドルの状態が閉じたになったとき、1 つの「閉じた」の知らせを送り、画面の側はそれで、ハンドルの状態を閉じたにし、そのワークスペースの `watch` を止め、
  写しの一覧から除き、画面の側の `removed` を出す (この順で)。2 つの知らせの届く順に頼らない (design-critic の指摘。リスナを足した順では `removed` が先に届く)
- 画面の側: `{ open(connection, defs), createWorkspaceOnServer(connection), get(id), list(), close(id), addEventListener('changed') }`。`get` と `list` は写しを読む
- 作る関数は画面の側の端末の層から呼ぶ (本体で行う)。作っても端末の状態は変わらない

### サーバにワークスペースを作る (戻せる)

- `createWorkspaceOnServer(connection)` は、別の DI のスコープに c2c communicator だけを用意し、`connect` → `loginServer` → `createWorkspace` を行い、`finally` で接続を終える。
  `createWorkspace` が偽 (既存の名前) なら `WorkspaceExistsError`、`loginServer` が偽なら reject する
- 前の版の `workspaceExists` での事前の確かめと、その競合の Risk は、pinipi が上書きしなくなったので要らない

### client-web

- `client-web/src/host.ts`: 端末の層 (sqlite-wasm のメモリ DB、`builtinPluginDefs`、`checkReadScope: import.meta.env.DEV`) と `serveTerminal`。失敗の知らせをコンソールに出す
- `client-web/src/terminal.ts`: 同じページの `MessageChannel` の片方を `host.ts` の `connectHost` に渡し、もう片方で `connectTerminal` した画面の側の端末の層を export する。
  次の change で本体を Worker に移すときは、`host.ts` を Worker に移して port を渡す形に変える
- `App.vue` は画面の側の端末の層でワークスペースを 1 つ開き、`saveTag` と `getTagByName` を行って結果をコンソールに出す (動作確認用。`ui-shell` で置き換える)
- `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue`・使っていない `components/HelloWorld.vue` を除く

### test

- `test/src/helper/terminal.ts`: 本体の端末の層 (保存先は helper の `sql-store.ts` が返す node-sqlite のメモリ DB の接続。`SQL_YIELD` の条件を保つため。`checkReadScope: true`、渡された定義の一覧) と `serveTerminal` を用意し、Node の `MessageChannel` の向こうで `connectTerminal` した画面の側の端末の層を返す。
  同じ本体に 2 本目の通り道をつなぐ口と、後始末 (全ハンドルを閉じて port を閉じる) を持つ
- `test/src/client-core/workspace.spec.ts`: ハンドル (中継サーバ 48702、切断の scenario は 48703 のサーバを止める)。
  接続できないサーバは `ws://localhost:1` (特権のポートなので、どの spec ファイルも bind しない。CLAUDE.md のポートの説明に書く)
- `test/src/client-core/terminal.spec.ts`: 端末の層と 2 つの端末の層の同期 (中継サーバ 48704)
- `test/src/client-core/terminal-channel.spec.ts`: 境 (JSON でない値、例外の種類、2 本の通り道、写しの順、形式の照合)
- 既存の helper (`setupPlugins`、c2c の端末) は変えない

### operation と同期への影響

- operation の形式・コアの形式・同期の手順・順序 (Lamport と tie-break)・競合の解決は変えない。新しい operation も足さない。冪等性は今のログの重複の除外のまま
- operation の user を読む時点が、記録する時点から operator を呼んだ時点に変わる (specs/operation-log)。形式は変わらない。1 つの画面からだけ使う間は、結果は変わらない
- 開くたびに新しい actorId と新しい DB になるので、同じ端末で開き直したワークスペースは、別の actor として ally から全 operation を取り寄せる (今の client-web と同じ。次の change で変える)
- user プラグインを常に読み込むので、どのハンドルも user の operation をやりとりする。読み込んでいないプラグインの operation は今と同じくやりとりしない

## Risks / Trade-offs

- [本体が落ちたことを画面が知れない] 同じページの通り道では起きない。次の change で本体を Worker に置くと、Worker がブラウザに強制終了されたときに検出できず (tsutil の backlog)、待っている呼び出しは終わらない →
  次の change と client-tauri で、検出と「結果が分からない」失敗を決める。operator は自動でやり直さない (やり直すと operation が二重になる)
- [閉じた通り道の参照が本体に残る] MessagePort には閉じたことを確実に知る event が無い。本体は通り道ごとのリスナを持たないので、残るのは集合の中の参照と、閉じた port への送信 (何も起きない) だけ →
  通り道の開け閉めが繰り返される client-tauri と web の複数のタブで、閉じたことの知らせを通り道のメッセージに足す
- [通り道ごとのリスナを足していないことを、テストで確かめられない] 公開した interface からは見えない → 「1 回だけリスナを足す」形を `serveTerminal` の作りで守る。守る仕組みは無い
- [省略できるプロパティの `undefined` を落とす] 型は `{ note: undefined }` も許すので、落とさないと型を通ったコードが実行時に失敗する。落とすと、受け手は「無い」と「undefined」を見分けない (JSON と同じ) → 配列の中の `undefined` は落とさずに失敗にする
- [interface で書いた戻り値の型が「JSON でない」になる] 原因が分かりにくい → CLAUDE.md の規約に「core と operation の境を越える型は type の別名で書く」と書き、型エラーの文言に interface の可能性を含める
- [型の制約で definer の推論か補完が崩れる] 単体の試作でしか確かめていない → tasks 1.1 で `definer.completion.spec.ts` を通す。崩れたら止めて報告する
- [core の呼び出しごとに往復がある] 同じページの MessageChannel では小さい。変化のたびに、開いている全ウィンドウの `watch` が読み直して本体の 1 本の列に並ぶ → 遅さが見えたら、record 単位の購読 (backlog の「client-web」) を早める
- [閉じたワークスペースの部品が、pinipi の物理接続のリスナから参照され続ける] pinipi は同じ URL の物理接続をプロセスの中で共有し、セッションごとに足したリスナをセッションの終了後も外さない (pinipi の backlog の既知の問題)。
  そのリスナが c2c の受信ハンドラを通して、閉じたワークスペースの operationSync などを参照し続ける (design-critic がコードで確かめた。GC されずに残るかは計測していない)。
  この change から開閉が画面の操作になり、次の change で本体が長く動くので、今より起きやすい → backlog に、pinipi の直しを永続化か常駐の端末より前に行うかを決める項目を足す (tasks 6.3)
- [ログインが遅いと、後のログアウトも待つ] 切り替えを 1 本の列にしたため。`login` は `register` の記録 (`exclusive` の列) を待つので、追いつきの最中は遅れる → 待つ間の見せ方は `ui-shell` のログインのダイアログで決める
- [test の helper (c2c の端末) と開く関数で、DI の組み立てが 2 か所にある] helper は細かい制御 (`diffLimit`、`responseTimeoutMs`、probe、内部の部品の直接の参照) が要るので残す → 初期化の順を変えるときは両方を直す
- [閉じると配っていない operation が失われる] 保存先がメモリ上の DB なので、閉じると (画面の再読み込みでも) 失われる。今の client-web と同じ → 次の change の永続化で解消する
- [`App.vue` の動作確認でサーバに接続できない] dev の中継サーバが無いと接続の失敗が出る。`browser-console.ts` が WebSocket の失敗で終了コード 1 になる場合は、中継サーバ (pinipi の server) を立てて確かめる
- [`.vue` が型検査されない] `App.vue` の型の誤りは `pnpm run check` で見つからない (`ui-shell` で直す) → 組み立ては `.ts` に置き、`.vue` には呼ぶだけを書く

## Migration Plan

- 保存したデータは無いので、移行は無い。client-web の DI の組み立てを置き換え、`usable.ts` などを除く
- 戻すときは、この change のコミットを戻す。ビルトインの core が null を返すようにした変更と、operation の user を読む時点の変更も一緒に戻る
