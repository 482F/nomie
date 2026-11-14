# Design

## Context

- 動機は proposal.md の Why、要件は specs/workspace-handle・specs/terminal・specs/ui-workspace-context
- 今の client-web は `usable.ts` の `createNomie` で DI のスコープを組み (sqlStore → pluginManager → currentUser → operationLog → pluginRuntime → c2c → operationSync)、
  `builtinPluginDefs` を読み込んで公開し、`Promise<Nomie>` を provide/inject で渡す。接続は `c2c-usable.ts` の `useC2c` が Vue の `watch` で行い、
  ログイン (loginServer / createWorkspace / loginWorkspace) は `WorkspaceSession.vue` のボタンで手で行う。retryUnapplied は呼んでいない。`App.vue` は `WorkspaceSession` を使っていない
- test の c2c の端末 (`test/src/helper/c2c.ts` の `createClient`) は同じ順の DI の組み立てを別に持ち、接続のたびに loginServer → (1 回だけ) createWorkspace → loginWorkspace を行う
- DI (`@my/util/di/injectable.ts`) は init の時点で依存先を同期的に引くので、依存されるものから順に init する。スコープを破棄する口は無い。`SqlStore` にも close は無い
- pinipi のクライアント (`../pinipi/openspec/specs/client-communicator`) は、`connect` の後に `loginServer` / `workspaceExists` / `createWorkspace` / `loginWorkspace` を持ち、
  接続が終わると `disconnect` の event を出す。物理接続は URL ごとにプロセスで共有する。
  既知の問題 (`../pinipi/document/backlog.md`): `createWorkspace` は既存の名前のパスワードを上書きする / 切断時に応答待ちの c2s の要求が reject されない / セッションの終了時に物理接続のリスナが外れない
- pinipi の `connect` は、ワークスペースのパスワードからサーバに渡す値の導出 (`passStretchingNum`) と c2c の鍵の導出 (`cryptoOpt`: `hashAlgorithm`・`salt`・`stretchingNum`) の設定を、呼ぶ側から受け取る。
  今は client-web と test の helper が別々の値を書いている
- pluginManager の `getPlugins` は、読み込んでいない定義を渡すと読み込む (テーブルを作る)。定義から読み込み済みのものを、読み込まずに引く口は無い
  (内部には定義 → 読み込みの Map と、名前 → インスタンスの Map がある)
- client-web の `.vue` は `pnpm run check` で型検査されない (change `ui-shell` で直す)。`.ts` は検査される

## Goals / Non-Goals

**Goals:**

- 画面と test が、同じ 1 つの関数でワークスペースを開き、初期化の順序を知らずに済む
- 後の change (`ui-shell` の route の解決、`message-timeline` の `defineUi` と `useWatch`) が、ハンドルと識別子の形を作り直さずに乗れる
- 接続の成否によらず、開いたワークスペースを手元で使える

**Non-Goals:**

- 永続化した DB、登録の保存、起動時に登録済みのワークスペースをすべて開くこと、actorId とログイン中のユーザの保存 ([4])
- 自動の再接続 ([4])。失敗と切断は状態で知らせるだけ
- 横断検索と通知 (端末の層に後から足す。[5] など)
- 画面: 外枠・route・ワークスペースの一覧と「開く」「作る」のフォーム (`ui-shell`)、`defineUi`・`usePlugins`・`useWatch` (`message-timeline`)
- URL の `<server>` の符号化と、サーバの URL の正規化 (`ui-shell`。端末の層は URL の文字列をそのまま比べる)
- pluginRuntime の `invalidOperation` と `seqConflict` をハンドルから知らせること (要る画面ができたら足す)
- test の helper (`setupPlugins`、c2c の端末) を開く関数で書き直すこと

## Decisions

### ファイルと名前

- client-core の `workspace.ts` に、開く関数 `openWorkspace`、作る関数 `createWorkspaceOnServer`、接続の設定の型 `WorkspaceConnection`、ハンドルの型 `WorkspaceHandle<Defs>` と、
  定義の型を問わないハンドルの型 (`AnyWorkspaceHandle`) を置く。`terminal.ts` に端末の層 `createTerminal` を置く
- 接続の設定は `{ server: { url, pass }, workspace: { name, pass } }`。ワークスペースの名前は文字列で受け取り、pinipi の型 (`WorkspaceName`) には中で変える
  (型は `connect` の引数の型から導き、client-core に `@pinipi/server` の依存を足さない)

### 保存先は scope に sqlStore を init する関数で受け取る

- `openWorkspace({ id, connection, plugins, storage, checkReadScope })` の `storage` は `(scope: Scope) => void` で、渡された DI のスコープに sqlStore を init する
  (client-web は `(scope) => scope.init(initSqlStore, ':memory:')` を sqlite-wasm で、test は node-sqlite で書く)
- 比べた案: initter と引数の組を受け取る (initter の引数の型を保ったまま受け渡す型が重い) / `SqlStore` のインスタンスを受け取る (DI のスコープに既にあるインスタンスを登録する口が tsutil に無い)
- [4] で DB のパスがワークスペースごとに要るようになったら、`storage` にワークスペースの識別子を渡す形に広げる

### 初期化の順序

- DI のスコープを組む順は今の client-web と同じ: currentUser (初期値 null) → sqlStore (`storage`) → pluginManager (`checkReadScope`) → operationLog (新しい actorId) → pluginRuntime → c2c communicator (pinipi の websocket) → operationSync
- そのあと、渡した定義を読み込み、`{ user: userPluginDef }` も読み込み (渡した定義か依存先に同じ定義があれば同じインスタンスになる。同じ名前の別の定義なら reject)、公開面を作り、
  `retryUnapplied` を待ってから、接続を始めてハンドルを返す
- architecture.md の順 (actorId → プラグイン → retryUnapplied → 同期 → 接続) との対応: operationSync は c2c の受信と ally の検知に反応するだけなので、DI で先に用意しても、接続するまで何もしない
  (operation-sync の spec の「プラグインは接続より前に読み込む」を守る)
- actorId は開くたびに `crypto.randomUUID()` で作る (保存先は毎回新しいメモリ上の DB。「ワークスペース DB を新しく作ったら新しくする」)。retryUnapplied は今は対象が無いが、順序を [4] のために固定する

### 接続は待たずに、状態の機械で知らせる

- 接続の状態は `{ status: 'connecting' } | { status: 'connected' } | { status: 'failed'; stage: 'connect' | 'serverLogin' | 'workspaceLogin'; error?: unknown } | { status: 'disconnected' } | { status: 'closed' }`
- 開く関数は、`connect` → `loginServer` → `loginWorkspace` を待たない非同期の処理として始めて、ハンドルを返す。
  `loginServer` / `loginWorkspace` が false を返したら、その段階の失敗にして接続を終える。`connect` の reject は `connect` の段階の失敗
- c2c の `disconnect` の event を状態に反映する: 接続済みなら切断、接続中なら今の段階の失敗にする。
  pinipi は切断時に応答待ちの c2s の要求を reject しないので、Promise の決着だけを見ると、ログインの途中で切れたときに接続中のまま止まるため
- 失敗と切断の後は接続し直さない (再接続は [4])。サーバに無い名前は `loginWorkspace` が false を返すだけで、開く関数は作る操作を呼ばない
- 比べた案: 接続が終わるまで開く関数を待たせる (オフラインやサーバの遅さで画面が開かない) / 接続をハンドルの外 (呼び出し側) に任せる (今の `useC2c` と同じく、画面ごとに接続の手順を書き直す)

### パスワードからの導出の設定は client-core の定数

- `passStretchingNum: 100`、`cryptoOpt: { hashAlgorithm: 'SHA-512', salt: 'nomie-c2c:' + ワークスペースの名前, stretchingNum: 10_000 }` を `workspace.ts` の定数 (と名前から salt を作る関数) にし、開く関数と作る関数の両方が使う。呼び出し側からは変えられない
- salt に名前を含めるのは、同じパスワードの別のワークスペースで同じ鍵にならないため (名前はメンバーに知られているので秘密にはしない)
- 今は永続化したデータも配った端末も無いので、値は自由に決められる。変えると変える前の端末と通信できないので、[4] の後に変えるときは互換性の扱いを決める
- test も同じ定数で動かす (node の PBKDF2 で 1 回の接続あたり数 ms)。速さのために test だけ値を変える口は作らない (作ると「同じワークスペースの全端末で揃っている」を test が確かめなくなる)

### user プラグインは常に読み込み、ログインはハンドルのメソッドにする

- `login(handle, displayName)` は builtin-user の `login` に、ハンドルの `currentUser` と user の公開面を渡して呼ぶ。`logout()` は `currentUser.set(null)`
- ハンドルの `currentUser` は `get` と `addEventListener('changed')` だけを持つ (部品の `set` を出さない)。ログインを `login` に通し、一覧に無い handle で `register` を出し損ねないため
- 比べた案: user の定義を渡したときだけ `login` を持たせる (型で出し分ける)。ログインのダイアログは外枠 (`ui-shell`) に置き、どのワークスペースでも使うので採らない。
  operation の付帯情報の user はどのワークスペースにもあり、ユーザの一覧はどのワークスペースにも要る

### `select` は定義の同一性で引き、読み込まない

- pluginManager に `findPlugin(def)` を足す: その定義から読み込み、名前から引けるインスタンス (`getPlugins` が名前の重なりで失敗したものを除く) を返し、無ければ undefined。読み込まない
- `select(defs)` は各定義を `findPlugin` で引き、1 つでも無ければ undefined、すべてあれば `{ plugins: 公開面, watch }` を返す。公開面は pluginRuntime の `expose`、`watch` は pluginRuntime の `watch` に、引いたインスタンスの組を渡す
- 名前ではなく定義の同一性で引く: 同じ名前の別の定義 (版の違うもの) の公開面を、宣言した定義の型で渡さないため。`defineUi` (`message-timeline`) は宣言した定義でこれを呼び、undefined なら「このワークスペースでは使えない」にする
- 比べた案: 開くときに渡した定義だけを引けるようにする (依存先として読み込んだ tag を、tag の定義を宣言した UI プラグインが使えない) / `getPlugins` で引く (読み込んでいない定義を読み込んでしまい、接続中に読み込むと ally のプラグインの一覧の変更が反映されない)

### close

- `close()` の 1 回目で: 閉じた印を立てる (以後の公開面・`watch`・`select`・`login`・`logout` の呼び出しは `WorkspaceClosedError` で失敗する) → 状態を閉じたにして event を出す →
  ハンドルが始めた `watch` をすべて止める → 接続を終える (接続済みなら `hac.abort()`。接続中なら、接続の処理が次の段階に進む前に打ち切る) →
  ハンドルが pluginRuntime・operationSync・c2c に足したリスナを明示的に外す → `operationLog.exclusive` に空の処理を入れて、実行中の記録と適用が終わるのを待って resolve する。2 回目以降は 1 回目と同じ Promise を返す
- 公開面の関数は、閉じた印を見てから pluginRuntime の公開面を呼ぶ薄い包みにする (`plugins` と `select` の両方)
- DB は閉じない (`SqlStore` に close が無い。メモリ上の DB は参照が外れれば捨てられる)

### 失敗の event

- ハンドルの `addEventListener` で `broken` (pluginRuntime の `broken` の detail をそのまま)、`syncFailed` (operationSync の `failed`)、`incompatibleAlly` (operationSync の `incompatibleAlly`) を出す
- client-web は今と同じく、`broken` を `console.error`、`syncFailed` と `incompatibleAlly` を `console.warn` に出す (画面での扱いは backlog の「client-web」)。接続の失敗は `console.warn`

### 端末の層

- `createTerminal({ storage, checkReadScope })` は `{ open(connection, plugins), get(id), list(), close(id), addEventListener('changed') }` を返す。
  `changed` の detail は `{ id, type: 'added' | 'removed' }`
- `open` は、サーバの URL と名前が等しいワークスペースが一覧にあるか開いている途中なら reject し、無ければ `crypto.randomUUID()` の識別子で `openWorkspace` を呼ぶ。
  resolve したら一覧 (挿入順の Map) に加えて `added` を出してから返す。reject したら予約を外す
- ハンドルの接続の状態が閉じたになったら (端末の層の `close` でも、ハンドルの `close` でも) 一覧から除いて `removed` を出す。`close(id)` はハンドルの `close` を待つ
  (一覧から除くのは閉じ始めた時点なので、閉じている途中のハンドルは一覧に無い)
- 閉じている途中のハンドルは「同じワークスペースを 2 つ開かない」に数えない。閉じてすぐ同じ設定で開くと、閉じ終わるまでの短い間だけ 2 つのハンドルが並ぶ
  (古い方は閉じ始めてすぐ接続を終え、新しい方は鍵の導出と接続に時間がかかるので、害は小さい)。
  比べた案: 閉じ終わるまで予約を残す (閉じてすぐ開き直すと reject される)
- 開く定義の組はワークスペースごとに渡す (ワークスペースごとに読み込むプラグインが違ってよい。`select` が無いことを返すのはそのため)
- 作る関数 (`createWorkspaceOnServer`) は端末の層に持たせない。作っても端末の状態は変わらず、画面は「作る」の後に `open` を呼ぶ

### サーバにワークスペースを作る

- `createWorkspaceOnServer(connection)` は、別の DI のスコープに c2c communicator だけを用意し、`connect` → `loginServer` → `workspaceExists` → (無ければ) `createWorkspace` を行い、
  `finally` で接続を終える。既存の名前なら `WorkspaceExistsError` で reject する。`loginServer` が false なら reject する
- `workspaceExists` と `createWorkspace` の間に別のクライアントが同じ名前を作ると、上書きしてしまう (下の Risks)

### client-web

- `client-web/src/terminal.ts` で端末の層を 1 つ作る (storage は sqlite-wasm のメモリ DB、`checkReadScope: import.meta.env.DEV`)。plugin の定義の組 (`builtinPluginDefs`) は `open` のときに渡す
- `client-web/src/workspace-context.ts` の `createWorkspaceContext(terminal)` が `{ provideWorkspaceId, useWorkspaceId, useWorkspaceHandle }` を返し、`terminal.ts` が作った端末の層で呼んで export する
  - `provideWorkspaceId(id: MaybeRefOrGetter<string>)` は `computed` にした識別子を provide する。`useWorkspaceId()` は inject し、無ければ throw する
  - `useWorkspaceHandle()` は `useWorkspaceId()` の識別子で端末の層から引いた結果を `shallowRef` に持ち、識別子の `watch` と端末の層の `changed` で引き直す。リスナは `onScopeDispose` で外す
  - 端末の層を module の singleton にして composable から直接 import しない: node の test で sqlite-wasm を読み込まずに試すため。
    端末の層を provide しない: architecture.md の「DI と Vue」のとおり、部品の木で渡すのは識別子だけにする
- `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue`・使っていない `components/HelloWorld.vue` を除く。
  `App.vue` は端末の層でワークスペースを 1 つ開き (接続の設定は今の `WorkspaceSession.vue` の値)、識別子を provide して、子の部品が `useWorkspaceHandle` で受け取ったハンドルで `saveTag` と `getTagByName` を行い、結果をコンソールに出す (動作確認用。`ui-shell` で置き換える)

### test

- `test/src/client-core/workspace.spec.ts`: 開く関数・ハンドル・作る関数。中継サーバは helper の `startRelayServer` (48702)。切断の scenario は別のポート (48703) のサーバを立てて止める。
  接続できないサーバは、bind していない localhost のポートを使う。broken は `itemV2PluginDef` と `itemPluginDef` で作る
- `test/src/client-core/terminal.spec.ts`: 端末の層 (多くは接続できないサーバの設定で足りる。同期は workspace.spec.ts の 2 つの端末の層の scenario で確かめる)
- `test/src/client-web/workspace-context.spec.ts`: test の package.json に `vue` と `@nomie/client-web` を足す。
  provide/inject の木は `createSSRApp` と `vue/server-renderer` の `renderToString` で部品の setup を走らせて確かめ (DOM が要らない)、
  識別子とハンドルの変化は `effectScope` の中で `createWorkspaceContext` の中身 (inject を除いた引き直し) を試す。部品の test の仕組み (@vue/test-utils と happy-dom) は `ui-shell` で入れる
- 保存先は node-sqlite のメモリ DB、`checkReadScope: true`

### operation と同期への影響

- operation の形式・コアの形式・同期の手順・順序 (Lamport と tie-break)・競合の解決は変えない。新しい operation も足さない
- 開くたびに新しい actorId と新しい DB になるので、同じ端末で開き直したワークスペースは、別の actor として ally から全 operation を取り寄せる (今の client-web の読み込みのたびと同じ)
- user プラグインを常に読み込むので、どのハンドルも user の operation をやりとりする。読み込んでいないプラグインの operation は今と同じくやりとりしない (「導入していないプラグインの operation はやりとりしない」)

## Risks / Trade-offs

- [`workspaceExists` と `createWorkspace` の間の競合] 2 つのクライアントが同じ名前をほぼ同時に作ると、後の方がパスワードを上書きする → 名前の打ち間違いで既存のワークスペースを壊すことは防げる。
  根本の対処は pinipi の backlog の「既存の名前でのワークスペースの作成」(既存ならエラーにする) で、pinipi 側の別の change にする (nomie の change には含めない)
- [ログインの途中の切断] pinipi が応答待ちの要求を reject しないので、`loginServer` などの Promise は決着しないまま残る → `disconnect` の event で状態を失敗にする。残った Promise は決着しても状態を変えない (閉じた・失敗の後の決着は捨てる)
- [開いて閉じるたびに pinipi の物理接続のリスナが溜まる] pinipi の既知の問題 → この change では扱わない。test で多数の端末を開くと `MaxListenersExceededWarning` が出うる (CLAUDE.md の既知の警告と同じ)
- [DB を閉じない] メモリ上の DB では問題にならない → [4] の永続化で、tsutil の `SqlStore` に close を足す
- [閉じると、ally に配っていない operation が失われる] 保存先がメモリ上の DB なので、失敗・切断の間に手元で記録した operation は、閉じると (画面の再読み込みでも) 失われる。
  「失敗しても公開面は使える」と合わせると、オフラインで作業してから閉じると作業が消える。今の client-web の再読み込みと同じで、後退ではない →
  [4] の永続化で解消する。それまで、配っていない operation があるワークスペースを閉じるときに警告するかは `ui-shell` で決める (tasks.md の 5.2 で backlog に足す)
- [test の helper と開く関数で、DI の組み立てが 2 か所にある] helper は細かい制御 (`diffLimit`、`responseTimeoutMs`、probe、初期ユーザ、内部の部品の直接の参照) が要るので残す →
  初期化の順を変えるときは両方を直す。開く関数のオプションに足すのは、画面か端末の層で要るようになってから
- [`App.vue` の動作確認でサーバに接続できない] dev の中継サーバが無いと、接続の失敗で `console.warn` が出る。ブラウザが WebSocket の接続の失敗をエラーとして出し、`browser-console.ts` が終了コード 1 になる場合は、
  中継サーバ (`pinipi` の server) を立てて確かめる
- [`.vue` が型検査されない] `App.vue` と子の部品の型の誤りは `pnpm run check` で見つからない → composable と端末の層の組み立ては `.ts` に置き、`.vue` には呼ぶだけを書く

## Migration Plan

- 永続化したデータは無いので、移行は無い。client-web の DI の組み立てを置き換え、`usable.ts` などを除く
- 戻すときは、この change のコミットを戻す (client-core に足した関数は他から使われていない)
