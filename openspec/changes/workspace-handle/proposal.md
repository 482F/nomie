# Proposal

## Why

画面の土台 ([3] の 4) は、route の解決・`defineUi` に渡す公開面の出どころ・`watch` を包む composable の 3 か所で「今のワークスペースのハンドル」を前提にする。
今は client-web が DI の組み立て・プラグインの登録・公開・接続を自分で行い (`client-web/src/usable.ts`、`c2c-usable.ts`)、Vue の provide/inject で `Promise<Nomie>` を渡している。
画面を作ってからハンドルに差し替えると 3 か所を作り直すので、先に、ワークスペースを開く関数とハンドル、開いているワークスペースを持つ端末の層、識別子だけを渡す Vue の DI を client-core と client-web に作る。

backlog の [3]「message の縦の一本」の 4「画面の土台」の 1 つ目の change (`workspace-handle`) にあたる。
architecture.md の「ワークスペースを開く関数とハンドル」「DI と Vue」を、永続化と起動時にすべて開くことを除いて実装する (それらは [4] に残す)。

## What Changes

- ワークスペースを開く関数を client-core に足す。DI の組み立てと初期化の順 (actorId → プラグイン → retryUnapplied → 同期 → 接続) を閉じ込め、ハンドルを返す
  - 保存先 (sqlStore) は外から渡す (client-web は sqlite-wasm、test は node-sqlite。どちらもメモリ上)
  - 接続は開く関数の中で始め、終わるのを待たずにハンドルを返す。接続に失敗してもハンドルは使える (オフラインで使えることを優先する)。接続の状態はハンドルから読める。再接続は [4]
  - ワークスペースのパスワードからの導出の設定 (salt・ストレッチ回数など) を client-core の定数にする (同じワークスペースの全端末で揃っている必要がある)
- ハンドルを足す: 識別子・サーバ・ワークスペースの名前、渡した定義から型の決まる公開面 (`plugins`)、`watch`、読み込んだ定義から公開面と `watch` を引く口 (`select`)、
  ログイン中のユーザ (`currentUser`。読むだけ) と `login` / `logout`、接続の状態、失敗の event (broken・同期の失敗など)、`close`
  - user プラグインは、渡した定義に無くても `login` のために読み込む
- サーバにワークスペースを作る関数を、開く関数と分けて足す。サーバに同じ名前のワークスペースがあれば作らずに失敗する
  (名前の打ち間違いで黙って作らないため。pinipi の `createWorkspace` は既存の名前のパスワードを上書きするので、`workspaceExists` で先に確かめる)
- 端末の層を client-core に足す: 開いているワークスペースの Map (識別子 → ハンドル)、開く・閉じる、一覧の変化の event。
  識別子は端末の層が開くときに割り当てる。同じサーバと名前のワークスペースを 2 つ開かない。ワークスペースの一覧はメモリ上に持つ (永続化と登録の保存は [4])。
  サーバにワークスペースを作る関数は、端末の層を通さずに呼ぶ (作っても端末の状態は変わらない)
- pluginManager に、定義から読み込み済みのプラグインを (読み込まずに) 引く関数を足す (`select` が使う)
- client-web の DI を置き換える: 端末の層を 1 つ作るモジュール、Vue の provide/inject で今のワークスペースの識別子だけを渡す口と、識別子から端末の層のハンドルを引く composable。
  `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue` を除く (接続の手作業の確認は、次のテストに置き換える)。画面は増やさない (外枠と route は change `ui-shell`)
- テスト: ワークスペースを 2 つ (2 つの端末の層で同じワークスペースを) 開き、中継サーバ経由で同期するテストを置く。
  今は client-web の DI の組み立てを通る同期を、画面での手作業でしか確かめていない (sqlite-wasm を通ることのテストは tsutil の backlog の、sqlite-wasm の作り直し)

### 未決事項の決め方

backlog の [3] の 4 の 1 に書いた範囲を、2026-11-14 の explore で次のように決めた (ユーザーと確認)。

- ハンドルと「DI と Vue」を [4] から [3] の 4 に前に出す。後から入れると、route の解決・`defineUi` に渡す公開面の出どころ・`watch` を包む composable の 3 か所を作り直すため
- 接続に失敗しても開く (オフラインで使えることを優先する。再接続は [4])
- サーバにワークスペースを作る操作は、開く関数と分ける (名前の打ち間違いで黙って作らないため)
- 永続化と登録の保存は [4] に残し、ワークスペースの一覧はメモリ上に持つ
- ワークスペースを 2 つ開いて中継サーバ経由で同期するテストを置く

propose で決めた細部 (ハンドルの形、識別子の割り当て、接続の状態の形、作る関数が既存の名前で失敗すること、鍵の導出の設定の置き場、`close` の後の扱い、client-web の残し方) は design.md に書く。
backlog の未決事項のうち、この change が新たに決めるものは無い。

## Capabilities

### New Capabilities

- `workspace-handle`: ワークスペースを開く関数 (初期化の順・保存先の受け取り・接続を待たずに開くこと) とハンドル (公開面・`watch`・`select`・ログイン・接続の状態・失敗の event・`close`)、サーバにワークスペースを作る関数
- `terminal`: 端末の層。開いているワークスペースの一覧 (識別子 → ハンドル)、開く・閉じる、一覧の変化の event
- `ui-workspace-context`: 画面の部品が今のワークスペースを知る仕組み (Vue の provide/inject で識別子だけを渡し、端末の層からハンドルを引く)

### Modified Capabilities

(無し。plugin・operation-sync・change-notification・current-user の要件は変えない。operation-sync の「接続はアプリが行う」の「アプリ」が、開く関数になる)

## Impact

- client-core: `workspace.ts` (開く関数・ハンドル・作る関数) と `terminal.ts` (端末の層) を足す。`plugin-manager.ts` に定義から読み込み済みのプラグインを引く関数を足す
- client-web: `terminal.ts` (端末の層の組み立て。sqlite-wasm・`builtinPluginDefs`・開発時だけの読む範囲の検査) と、provide/inject の composable (`workspace-context.ts`) を足す。
  `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue` を除き、`App.vue` の動作確認を端末の層で書き直す
- test: `test/src/client-core/workspace.spec.ts`・`test/src/client-core/terminal.spec.ts` (中継サーバのポートは未使用の 487xx) と
  `test/src/client-web/workspace-context.spec.ts` (Vue の reactivity だけを node で使う) を足す。test の package.json に `vue` と `@nomie/client-web` を足す。
  既存の helper (`setupPlugins`、c2c の端末) は変えない
- document: architecture.md の「ワークスペースを開く関数とハンドル」「DI と Vue」(状態)、backlog.md の [3] の 4 の 1 と「client-web」、CLAUDE.md の構成の説明
- ログの形式・コアの形式・同期の振る舞い・プラグインの定義は変わらない。tsutil・pinipi は変えない
