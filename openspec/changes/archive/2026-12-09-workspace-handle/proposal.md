# Proposal

## Why

画面の土台 ([3] の 4) は、route の解決・`defineUi` に渡す公開面の出どころ・`watch` を包む composable の 3 か所で「今のワークスペースのハンドル」を前提にする。
今は client-web が DI の組み立て・プラグインの登録・公開・接続を自分で行い (`client-web/src/usable.ts`、`c2c-usable.ts`)、Vue の provide/inject で `Promise<Nomie>` を渡している。

2026-12-03 の explore で、Tauri 版ではウィンドウ (webview) を複数開けるようにすると決めた (web 版のブラウザのタブは、できれば)。
ウィンドウごとに JS の文脈が分かれるので、DB と接続 (client-core) を 1 か所 (以下「本体」) に置き、各ウィンドウの画面は通り道 (メッセージの送り合い) の向こうの本体に問い合わせる形になる。
ハンドルは画面と本体の境を越えることになり、その形 (送れる値、定義の引き方、例外、`watch`) は画面を作る前に決める必要がある。後から境を挟むと、ハンドルとその上の画面を作り直すため。

backlog の「次に作る順」の 1 (永続化と複数のタブの方針) を explore した結果、永続化はワークスペースの一覧・起動時にすべて開くこと・actorId とログイン中のユーザの保存を要し、
それらは端末の層と開く関数に乗るので、`workspace-handle` から client-core の部分を前に出して先に作ると決めた。永続化はこの change の次の change で作る。

## What Changes

- 本体の側 (client-core): ワークスペースを開く関数 (DI の組み立てと初期化の順を閉じ込め、接続を待たずに開く)、サーバにワークスペースを作る関数、
  端末の層 (開けるプラグインの定義の一覧を持ち、名前で指定されたプラグインでワークスペースを開く。開いているワークスペースの一覧、閉じる、一覧の変化の event)
- 境 (client-core): 本体の端末の層を通り道 (MessagePort の形) につなぐ関数と、通り道の向こうから端末の層とハンドルを使う関数。1 つの本体に複数の通り道をつなげる
  - ハンドル: 識別子・サーバ・ワークスペースの名前、`select`、ログイン中のユーザ (読むだけ) と `login` / `logout`、接続の状態、失敗の event、`close`。
    型付きの公開面 (operator・can・core) と `watch` は、定義の組で `select` して得る (`open` は開いた定義の組の分も返す)
  - `select` は定義の名前と形式 (body のスキーマの版とテーブル定義) で引く (定義は関数を含み、境を越えない)
  - 例外は種類を付けて渡し、画面の側で同じクラスに作り直す (`NotAllowedError` などの `instanceof` を保つ)
- **プラグインの API の制約**: core の関数の引数と戻り値、operation の関数の引数を JSON の値に限る。定義の時点の型エラーと、境での実行時の検査で守る。
  `undefined`・`void`・Date・interface の型・省略できる引数は使えなくなる。ビルトインの `getMessage`・`getUser`・`getTagByName` は、無いときに null を返すようにする。
  公開面から `table` を外す (画面の側は自分で import した定義の `table` を使う)
- 複数の画面の文脈が 1 つのログイン中のユーザを共有するので、ハンドルの `login` と `logout` をワークスペースごとに届いた順に 1 つずつ行い、
  operator の operation の user を、記録する時点でなく呼んだ時点の値にする (`can` と揃える)。ログインは、その handle を user にした `register` を記録してからログイン中のユーザを変える
  (登録に失敗した handle の operation が、他の画面から作られて配られないため)。
  今の `login` は、待たずに 2 回呼ぶと両方が失敗し、互いの値を上書きする (design-critic が再現した)
- 端末の層は、ワークスペースの名前を pinipi の正規化 (NFKC) に通して、同じワークスペースを見分ける
- message の `post` の `tagIds` を必須にする (省略できる引数を使えないため。operation の body は変わらない)
- operationLog を閉じられるようにする (閉じた後の処理は始めずに失敗する。閉じたワークスペースの DB に、遅れた同期の処理が触らないため)
- `watch` の実行し直しの仕組みを、plugin-runtime の `watch` と画面の側の `watch` の両方が使う 1 つの関数にする (振る舞いは変えない)
- プラグインの形式を求める関数 (今は test の helper の `describePluginFormat`) を client-core に移す (`select` の照合に使う。次の change の、テーブル定義の変化の検出にも使う)
- client-web: 本体 (端末の層と、通り道へのつなぎ) を組み立てる 1 ファイルと、画面の側の端末の層を置き、同じページの中の MessageChannel でつなぐ。
  本体を組み立てるファイルの外で import できる client-core の module を、許す一覧 (画面の側の境・エラー・定義と型) に限り、pinipi のクライアントと sql-store も禁じる (eslint)。
  `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue` を除く
- テスト: 画面の側のテストはすべて Node の MessageChannel を通す。ワークスペースを 2 つの端末の層で開き、中継サーバ経由で同期するテストを置く

### 未決事項の決め方

2026-12-03 の explore でユーザーと確認した。

- 複数のタブ (backlog の [4] の「複数のタブ」): Tauri 版はウィンドウを複数開けるようにする (必須)。web 版のブラウザのタブは、できれば。
  本体を 1 か所に置き、画面は境の向こうから問い合わせる (Tauri では本体の置き場所を固定できるので、持ち主のタブの引き継ぎが要らない)。
  web 版は当面 1 つのタブだけが使い、後から開いたタブが引き継ぐ (次の change)。本体の Tauri での置き場所 (隠したウィンドウか別のプロセス) と通り道は client-tauri で決める
- 作る順: `workspace-handle` の client-core の部分を前に出し、この change → 永続化の change の順に作る。Vue の provide/inject (2026-11-14 の版の `ui-workspace-context`) は [3] の 4 に残す
- 次の change (永続化) の方向も決めた (この change では作らない): 端末固有の情報は端末ごとの sqlite の「端末 DB」に置く。ワークスペース DB の置き場所を actorId から決める。
  テーブル定義か版が変わったワークスペース DB は、作り直しを作るまで (次に作る順の 3) は検出して開かない

2026-11-14 の explore で決めたことのうち、次は変えない: 接続に失敗しても開く (再接続は [4])、サーバにワークスペースを作る操作を開く関数と分ける、ワークスペースを 2 つ開いて同期するテストを置く。
前の版 (2026-11-14) の design から古くなったもの: pinipi の `createWorkspace` は既存の名前で偽を返すようになり (上書きしない)、パスワードからの導出は pinipi の中に移った (change `workspace-key-derivation`)。
どちらに合わせて、作る関数の事前の確かめと、client-core の導出の設定の定数を除いた。

## Capabilities

### New Capabilities

- `workspace-handle`: 画面の側から使うハンドル (公開面・`watch`・`select`・ログイン・接続の状態・失敗の event・`close`) と、境を越える値と例外の扱い
- `terminal`: 端末の層。本体の側の用意 (開けるプラグインの一覧と保存先)、通り道へのつなぎ、画面の側からの開く・閉じる・一覧・作る

### Modified Capabilities

- `plugin`: core の関数の引数と戻り値、operation の関数の引数を JSON の値に限る。公開面から `table` を外す
- `builtin-user`: 一覧に無い handle の `getUser` は null を返す。ログインは、その handle を user にした `register` を記録してから、ログイン中のユーザを変える
- `operation-log`: 手元の operation の user は、operator を呼んだ時点のログイン中のユーザ。ログを閉じた後の処理は受け付けない
- `operation-permission`: 手元の operator の allow を評価する user の説明を、呼んだ時点の値に合わせる

## Impact

- client-core: `workspace.ts` (開く関数・作る関数)、`workspace-key.ts` (同じワークスペースを見分けるキー。画面の側からも使う)、`terminal.ts` (端末の層)、`terminal-channel/` (境の両側とメッセージの型)、`watch.ts` (実行し直しの仕組み)、
  `plugin-format.ts` (形式を求める関数)、`errors.ts` (エラーのクラス。`NotAllowedError` を `plugin-runtime.ts` から移す)、`plugin/definer/` (JSON の値の型の制約)、
  `plugin-runtime.ts` (`watch` を `watch.ts` に寄せる。公開面から `table` を外す。operator の呼んだ時点のユーザを記録に渡す。user を指定して operator を呼ぶ内部の口)、
  `plugin/builtin/user/login.ts` (登録してからログイン中のユーザを変える)、`operation-log.ts` (渡されたユーザで記録する)、
  ビルトインの message・user・tag の core (無いときに null)
- client-web: `host.ts` (本体の組み立て)、`terminal.ts` (画面の側)。`usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue`・`components/HelloWorld.vue` を除く。`App.vue` の動作確認を書き直す
- test: `test/src/helper/terminal.ts` (本体と、MessageChannel の向こうの端末の層を用意する)、`workspace.spec.ts`・`terminal.spec.ts`・`terminal-channel.spec.ts`。`format-lock.ts` は client-core の形式の関数を使う
- eslint: client-web の `host.ts` の外で import できる client-core の module を許す一覧に限り、`@pinipi/client` と `@my/util/sql-store` を禁じる。
  `host.ts` を import できるのは `client-web/src/terminal.ts` だけ。test で本体の側を import できるのは helper の `terminal.ts` だけ
- document: architecture.md の「ワークスペースを開く関数とハンドル」「DI と Vue」「ユーザとログイン」「プラグインの 3 つの面」「プラグインは信頼するコードとし、規約は仕組みで守る」と、
  境の判断 (新しい節)、backlog.md の「次に作る順」と [4] の「複数のタブ」、CLAUDE.md の構成と規約
- ログの形式・コアの形式・同期の振る舞い・保存するデータは変わらない。tsutil・pinipi は変えない
