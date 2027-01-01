# nomie

プラグインで拡張できるナレッジ管理クライアント。
複数の端末がオフラインでも使え、操作 (operation) を pinipi の中継サーバ経由で端末間に配布して同期する (operation-based CRDT)。

## 構成

- `client-core/` (`@nomie/client-core`): 画面に依存しない処理
  - `plugin/definer/`: プラグインの定義の builder (`definePlugin()`)。`define()` は素のデータ (`PluginDefinition`) を返す。
    索引の提供者 (派生データのテーブルと書き口だけを持ち、operation を持たない) の builder `defineIndex()` と、
    提供者のテーブルを作る `createIndexTableDef` (`source` 列と主キー (`source`, `id`) を足す) は `plugin/definer/define-index.ts`。
    プラグインは `.indexes({ ... })` で提供者を宣言し、consumer が書き口を `derived` で受け取る。
    `.allow` で type ごとの許可の判定を書き、参照先が未着であることは consumer か allow が `throw new WaitingError(reason)` で示す。
    `plugin/type.ts` に定義・読み込んだプラグイン・依存先面・公開面・索引の提供者の型、
    `plugin/store.ts` にリポジトリが受け取る読む側・書く側の store と、提供者の書き口の store、
    読む側の store の文が読むテーブルを `EXPLAIN` で求める部品 (`createReadTableFinder`。読む範囲の検査に使う)。
    `plugin/builtin/` にビルトインプラグイン (tag・message・user。リポジトリは定義の中の `repository`) と索引の提供者 (searchable・中身の参照の blobRefs・本文の部分一致の text。本文と語のそろえ方は `text/normalize.ts`)。
    user のログインの関数 `login` (部品 `currentUser`・user の `getUser`・user を指定した `register` を受け取り、`register` を記録してからログイン中のユーザを変える) は `plugin/builtin/user/login.ts`。
    ビルトインの一覧は `plugin/builtin/index.ts` (`builtinPluginDefs` と `builtinIndexDefs`)、
    形式の固定ファイルは `plugin/builtin/<プラグインか提供者の名前>/format.json`
  - `device-mark.ts`: 端末の印 (登録の行の写しと違えば、用意で actorId を振り直す。`terminal.ts`)。ページが印を決める `decideDeviceMark`
  - `host-start.ts`: 本体の Worker の起動の引数 (端末の印と、登録のパスワードの持ち方)。ページが決める `decideHostStart` と、本体が最初のメッセージを読む `readHostStart`
  - `registration-password.ts`: 登録のパスワードの 2 列の暗号文 (AES-256-GCM、鍵は OS の保管庫) と平文の読み書き。2 列に触ってよいのはここだけ (eslint の `no-restricted-syntax`)
  - `current-user.ts`: ワークスペースの DI スコープごとのログイン中のユーザの部品 (`currentUserI` / `initCurrentUser`。`get` / `set` / `changed` の event。初期値は init の引数) と、
    handle の規則 (`handlePattern` / `isValidHandle` / `assertValidUser`)。`set` は規則に合わない handle を throw する。
    pluginRuntime が依存し、公開面の operator と `can` を呼んだ時点の値を、手元の operation の user と許可の判定に使う (operationLog は読まず、記録に渡された user を同じ規則で検査する)。pluginRuntime より先に init する
  - `core-format.ts`: コアの形式 (operation の外枠と c2c のメッセージ) の版とスキーマ、外枠の検査。
    固定ファイルは `core-format.json` (版ごとのメッセージのスキーマ)
  - `blob/`: 大きい中身 (添付ファイルなど) の保存と取り寄せ。組み合わせるのは `workspace-blobs.ts` (ワークスペース 1 つの中身の口)。
    `blob-id.ts` (番号の書式と検証。書式はここにだけ書く)、`blob-db.ts` (中身の DB。どの文も 1 本の列を通す。ログの列の中から入ってよく、逆は待ち合って止まる)、
    `blob-store.ts` (中身とかたまりの表を読み書きする唯一の場所)、`blob-sync.ts` (ally からの取り寄せと、渡すこと)、`blob-device.ts` (端末に 1 本の取り寄せの列・従量制・空き容量)、
    `blob-references.ts` (使っている record を読む)、`device-parts.ts` と `device-values.ts` (プラグインの端末の部分と、端末固有の値。値はフォルダの端末固有の DB に置く)、
    `blob-format.ts` (取り寄せの通信の版とスキーマ。固定ファイルは `blob-format.json`)。`plugin/device/keep-all.ts` は、すべて手元に置くプラグインが使う共通の端末の部分
  - `queue.ts`: 1 つずつ順に行う列
  - `plugin-manager.ts`: プラグインの読み込み (`getPlugins` が依存先と宣言した索引の提供者を定義からたどり、
    DB に触らない読み込み (store と repository の用意、書き口の用意、各部分の関数の呼び出し) の後で、持ち主の組の全体の形式を照合してテーブルを作る (`db-format.ts`)。
    同じ名前の別のプラグインか提供者はエラー。同じ pluginManager の `getPlugins` の並行な呼び出しは入口でエラー。
    提供者はプラグインの名前の一覧に出ず、`getIndexByName` で引く)。記録に書くプラグインの形式は `describeRecordFormat` (`describePluginFormat` に宣言した提供者の名前の一覧を足す)。
    SQL のテーブル名 → 持ち主 (プラグイン・提供者と、内部の表の一覧のワークスペース DB の持ち主の表と索引) の表を持ち、別の持ち主とテーブル名が重なる読み込みはテーブルを作らずにエラー。
    pluginManager は operationLog に依存する (ログの照合が済んでから用意される)。
    `getDependencies(name)` は自分と推移的な依存先の名前の集合。
    `initPluginManager` の `{ checkReadScope: true }` で、読む側の store が文の読むテーブルを文脈ごとの範囲 (core・query・operation は自分と推移的な依存先、
    consume と allow は自分だけ、提供者の query は提供者だけ) と比べ、外れたら実行の前に例外を投げる (既定は無効。client-web は開発時だけ有効)
  - `plugin-runtime.ts`: 画面向けの公開 (operator の記録と consume、`can` の許可の判定。公開面は `table` を持たない)、受信した operation の外枠の検査・適用と再試行。
    user を指定して operator を呼ぶ内部の口 `operateAs` は、`workspace.ts` のログインと送り手の登録 (`registerSender`) だけが使う (lint の `no-restricted-properties`)。
    公開面の core は 1 回の呼び出しごとに operationLog の `exclusive` の中で読み、Promise を返す (`exclusive` の中から公開面を呼ぶと止まる)。
    operation を適用する処理の 1 回の呼び出しごとに、applied になったプラグインの名前を `changed` で出す (索引の提供者は載せない)。
    `watch(plugins, fn, { next, error })` は、追跡用の面 (core だけ) で読んだプラグインと推移的な依存先の `changed` で `fn` を実行し直す (止める関数を返す。実行し直しは `watch.ts` の `watchReads` で、画面の側の `watch` と共通)。
    受信した operation の consume の結果を 4 つの状態 (applied / ignored (allow で拒否) / waiting (`WaitingError`) / broken) に分け、
    waiting は受信のたび、broken は `retryUnapplied` だけで再試行する。適用は `applied` (`origin: 'local' | 'received'`)、
    broken は `broken` の event で知らせる。ログを書く手段 (`takeWriter`) を取り出す唯一の場所
  - `operation-log.ts`: operation のログ (付帯情報の付与、重複と重なりの区別、状態の `status` 列、summary と差分、処理の直列化、`close` の後の処理の拒否)。
    `adapt` が、作るか開くか (`initOperationLog` の `mode`) を受け取って、ワークスペース DB の内部の持ち主の形式を照合する。
    ログにプラグインの operation があるかを返す `hasOperations` (プラグインの照合が使う) もここに置く
  - `db-format.ts`: DB ごとの形式の記録の照合 (`reconcileFormats`。持ち主の種類と名前ごとの形式を記録の表 `table_formats` に持ち、
    何かを作る前に 1 つのトランザクションですべて比べ、違えば何も作らずに `FormatChangedError`、無ければ記録の無い持ち主を作って記録する)。
    経路は、ワークスペース DB を作る・開く (表が 1 つも無ければ `DbMissingError`)、端末固有の DB (作る経路と開く経路。開く経路で空なら `DbMissingError`)、プラグインと提供者 (`getPlugins`。持ち主が減ったことと、記録の無いプラグインの operation がログにあることも違いにする)
  - `internal-tables.ts`: 内部の表 (ログの `operations` の表と索引の DDL、記録の表 `table_formats`、ワークスペースの識別子の表 `workspace_identity` (`readWorkspaceId`・`saveWorkspaceId`)、端末固有の DB の登録の表 `registration` と端末固有の値の表 `device_values`、中身の DB の表) の定義と、DB の種類 (`workspace`・`local`・`blob`) ごとの内部の持ち主の一覧 (`internalOwners`)。
    照合・plugin-manager の持ち主の表・内部の表の形式の固定は、この一覧から導く。表と索引は照合の中でだけ作る (照合の外で作ったものは db-format の「開いた DB の表と索引」のテストが見つける)。
    固定ファイルは `internal-tables.json` (DB の種類ごとの内部の持ち主と形式、記録の組み立ての見本の記録)
  - `search.ts`: 検索の実行器 (条件の木を 1 つの SELECT にする。`plugin-runtime.ts` の `search` が使う)。
    全文索引で引けない部分一致 (`contains`) は、先に 2000 行ずつに区切って temp の表に集め、区切りごとに `exclusive` に入り直す (投稿と同期を止めない)。`AbortSignal` で打ち切る。
    `contains` の 3 文字の境は `contains-length.ts` (画面の側も使う)
  - `query-language.ts`: 検索の文字列の書き方 (URL に残る)。文字列 ↔ 条件 (`parseQuery`・`formatQuery`) と、条件 → 実行器の木 (`toSearchTree`)。画面の側も使う
  - `watch.ts`: `watch` の実行し直しの状態の機械 (`watchReads`)。core の呼び出し・依存先の引き方・検索・`changed` の購読を受け取る。読む関数は検索の口も受け取り、検索した実行は全プラグインを依存にする
  - `plugin-format.ts`: プラグインの形式 (type ごとの版と body のスキーマ、テーブル定義の直列化。`describePluginFormat`) と比較 (`isSamePluginFormat`)。境での定義の照合と形式の固定が使う
  - `errors.ts`: 画面と本体の両方が使うエラーのクラス (`NotAllowedError`・`NotJsonError`・`WorkspaceClosedError`・`TerminalClosedError` (端末の層が閉じた後の要求)・
    `ResultUnknownError` (境の本体の側が pinipi の `SessionEndedError` を写す) など) と、境を越える失敗の種類の表 (`toFailure` / `fromFailure`)。
    `TerminalSetupFailedError` (本体の用意の失敗。原因を持つ) は表に載せない (要求の応答ではなく、つなぐときの知らせで越える)
  - 本体の側 (DB と接続を持つ側): `workspace.ts` (ワークスペースを開く `openWorkspace`。DI の組み立てと初期化の順・接続の状態・ログインの列・閉じる。サーバに作る `createWorkspaceOnServer`)、
    `terminal.ts` (端末の層 `createTerminal`。保存先の口 `TerminalStorage` を受け取る。ワークスペースごとのフォルダ (ID が一覧の識別子) に、ワークスペース DB・端末固有の DB (登録の行 1 つと端末固有の値)・中身の DB を置き、
    用意のときにフォルダを一覧して、作る途中・消す途中の残りを消し、使える登録をすべて開く。一覧はフォルダと 1 対 1 で、開いた項目と開けなかった項目 (登録を読めない項目は名前と URL が null) がある。
    開けるプラグインの定義の一覧、同じワークスペースを 2 つ登録しない、`open` (登録)・`remove` (フォルダを消す)・`changeConnection` (保存したサーバの URL とパスワードを変えて接続し直す)、
    本体の側だけの `close` (登録を残して閉じる)。ハンドルは自分を閉じる口を持たない)、
    `local-db.ts` (端末固有の DB を開いて形式を照合し、文を 1 本の列に通す `LocalDb`)、
    `workspace-key.ts` (同じワークスペースを見分けるキー。pinipi の名前の正規化を通す。画面の側も使う)
  - `terminal-channel/`: 画面と本体の境。`serve.ts` (本体の端末の層の用意の promise を受け取り、通り道をすぐにつなぐ `serveTerminal`。用意の失敗・閉じた・終えた (`end`) を知らせる)、
    `connect.ts` (通り道の向こうから使う `connectTerminal`。写しとハンドル・`select`・`watch`・`search`。用意の失敗と閉じたで reject し、閉じた後の要求は `TerminalClosedError`)、
    `type.ts` (通り道とメッセージの型)、`message.ts` (メッセージを JSON のテキストにし、JSON の値でなければ `NotJsonError`)
  - `operation-sync.ts`: 端末間の同期 (ally の検知時の取り寄せ、配布、欠番の検知、コアの形式の版の照合)。接続はアプリが行い、アプリが `allowSync()` で許すまで同期しない (ワークスペースの識別子を保存してから許す)
  - `operation-order.ts`: operation の順序の比較 (lamport → id)
  - `communicator/interface.ts`: 端末間でやりとりする c2c RPC の定義
- `client-web/` (`@nomie/client-web`): Vue 3 + Vite の画面 (現状は外枠まで。ワークスペースの中の画面はまだ無い)。
  - `src/host.ts`: 本体の Worker の入口。本体 (端末の層・境の本体の側・OPFS の保存先の口。置き場所の名前はここの 1 か所) を組み立てる。
    本体のロック `nomie:host` を `steal` で取ってから用意し、引き継がれたら待ちを取り下げて端末の層を閉じ、境を終えてから Worker を終える。一番外のコードの最後の文で `'started'` を送る。
    型は `tsconfig.host.json` (`lib` は `ESNext` と `WebWorker`。DOM なし) で検査する
  - `src/terminal.ts`: ページの側。本体の Worker を作って MessagePort を渡し、画面の側の端末の層を export する。`navigator.storage.persist()` を呼んで結果をコンソールに出し、
    `'started'` の前の Worker の `error` を `TerminalSetupFailedError` (名前 `WorkerLoadError`) にする。`src` で import するのは `main.ts` だけ (eslint)
  - `src/main.ts`: Vue のアプリをすぐに作って描き、端末の層をつなぐ Promise を外枠の root (`ShellRoot.vue`) に渡す。web 版の router は `shell/router.ts` (hash history)。
    Tauri 版はアプリに router を入れず、`tauri/DataFolderRoot.vue` (データのフォルダを選ぶ画面) が外枠をタブ付き (`tabbed`) で描く
  - `src/workspace/use-workspace.ts`: 部品が端末の層と今のワークスペースを使う口 (`provideTerminal`・`useTerminal`・`useEntries`・`useHandleStatus`・`provideWorkspaceId`・`useWorkspace`)
  - `src/shell/`: 外枠。`url.ts` (route の名前と URL の組み立て、URL から登録を探す `findWorkspace`。部品は文字列で URL を書かない (eslint))、`router.ts`、`plugins.ts` (開くときの定義の組)、
    `labels.ts` (接続の状態と失敗の文言)、`ShellRoot.vue` (つなぐ間・用意の失敗・閉じたときの全体の差し替え)、`ConnectedShell.vue` (`provideTerminal` してから `RouterView`)、
    `HomePage.vue` (`#/`: 一覧 `EntryItem.vue` (接続の設定を変える `ConnectionForm.vue`)・開く・作る `WorkspaceForm.vue`)、`WorkspacePage.vue` (URL から登録を探し、外枠 `WorkspaceHeader.vue`・選ばせる・開くフォーム)、
    `LoginDialog.vue`、`SendersPanel.vue` (送り手の一覧・登録・資格のコピー・取り消し。振る舞いは `use-senders.ts`。change sender)、`NotFoundPage.vue`、`BackgroundSyncSettings.vue` (Android 版だけの裏での同期の設定。振る舞いは `use-background-sync.ts`、ネイティブの側との口と答えの検査は `background-sync.ts`。口は `main.ts` が provide し、無ければ何も描かない)、`ui-plugins.ts` (UI プラグインの登録・既定の画面・1 件の type から画面への表)、`record-types.ts` (1 件へのリンクにできる type)、`ScreenHost.vue` (画面の置き場所)、`reload.ts` (ページの読み直し)、
    `confirm.ts` (確かめのダイアログ `askConfirm`。Tauri の PC 版の `window.confirm` は Promise を返すので、画面は `window.confirm` を直接使わない (eslint))、`unsaved.ts` (保存していない編集をタブの外枠に届ける `useUnsavedChanges`)。
    `tabs/` は Tauri 版の画面の中のタブ (change `tab-shell`): `TabbedShell.vue` (タブの帯・重ねて隠す・新しいタブで開く・残したタブを戻す)、`TabPane.vue`、`tab-router.ts` (タブごとのメモリの履歴と router の provide)、
    `tab-list.ts` (残す形と検査)、`session.ts` (タブを残す口 `TabSessionStore`)、`back-key.ts` (Android の戻るキーの口)、`quit.ts` (PC のトレイの「終了」の前の確かめの口)。`src/ui`・`src/shell` は `location`・`history` を使わない (eslint)
  - `src/ui/`: UI プラグイン。`define-ui.ts` (宣言の builder と composable)、`chat/` (`q` の検索の結果を描く timeline と検索欄。`at` の値は `anchor.ts`、件のタグのリンクは `TagChip.vue`)、`note/` (1 件の画面。マージの案は `merge.ts`)。
    振る舞いは composable (`use-*.ts`) に置き、部品 (`.vue`) は描いて操作を呼ぶだけにする。部品は vueutil (`@my/vue`) の部品を使い、素の `button`・`input`・`textarea` を書かない
    `src/workspace` と `src/shell` は test が import するので、`tsconfig.lib.json` で `.ts` と `.vue` を検査して宣言ファイルを `dist-types` に出す (package.json の exports が指す)。
    `src/shell` は vite だけの型 (`vite/client`・asset の import) を使わない
  - `scripts/`: ブラウザでの確認のスクリプト (`browser-console.ts`・`browser-check.ts`。共通の部分は `browser.ts`。`startRelay` は pinipi の中継サーバを別のプロセスで立てる) と、`browser-check.ts` が開く確認用のページ
    (`scripts/check-page/`。dev サーバだけが配り、ビルドに入れない。画面の側の端末の層を操作する口と、本体を通さずに DB と OPFS を見る・書き換える口を `window.nomieCheck` に置く)
- `client-tauri/` (`@nomie/client-tauri`): client-web のビルドしたもの (`client-web/dist`) を読む Tauri 2 のアプリ (Windows・Android。確かめのために Linux も)。JavaScript のコードを持たない。
  `src-tauri/` に Tauri の設定と Rust の入口: 端末の印 (`src/device_mark.rs`)、OS の保管庫 (`src/secret_store.rs`)、データのフォルダ (`src/data_folder.rs`。DB のコマンド・本体と画面のウィンドウ・中継・ラベルと世代の検査。change `tauri-data-folder`)、
  ウィンドウごとのタブを残す (`src/ui_session.rs` と `store/src/ui_session.rs`。change `tab-shell`)。
  データのフォルダの形式・暗号・sqlcipher の DB は crate `src-tauri/store` (`nomie-store`。Tauri に依らず `cargo test -p nomie-store`)。
  PC 版は、データのフォルダごとに見えない本体のウィンドウ (`host-N`、`client-web/host.html`) を作り、画面のウィンドウ (`ui-N`) とは Rust が中継する。
  Android 版は、本体を Rust の中の QuickJS で動かし (crate `src-tauri/engine` の `nomie-engine`。入口は `client-web/src/host-side/engine-host.ts` を `build:engine` でまとめた bundle)、
  1 つのウィンドウ (`main`) は画面だけを持って同じ中継でつなぐ。裏での同期 (WorkManager・常時のサービス) も JNI (`src/background.rs`) から同じ本体を使う (change `android-sync-engine`)。
  Linux で QuickJS の本体を確かめるときは `NOMIE_ENGINE_HOST=1` (`scripts/linux-check` の README と `background.mjs`)
  アプリのアイコンの元は `client-tauri/icon/` (作り直しは readme の「build native apps」)。
  権限は `capabilities/` の host・ui・mobile と `build.rs` のコマンドの一覧で分ける。
  `plugins/background-sync/` は Android の裏での同期の外側のプラグイン (crate `tauri-plugin-background-sync`。処理は `android/` の Kotlin にあり、画面は `plugin:background-sync|<コマンド>` で直接呼ぶ。
  定期は WorkManager、常時は specialUse のフォアグラウンドサービス、設定は SharedPreferences。同期の本体への口は `SyncEngine`。capability は `src-tauri/capabilities/background-sync.json`)。
  Kotlin の単体テストは、Android のビルドを一度通してから `gen/android` で `./gradlew :tauri-plugin-background-sync:testDebugUnitTest` (モジュールは Tauri の CLI が作る `tauri.settings.gradle` が足す)。`src-tauri/gen/android/` に Android の project。
  識別子 (`net.f482.nomie`。確かめのための版は `tauri.dev.conf.json` で `net.f482.nomie.dev`)・画面の scheme (`http://tauri.localhost`)・Android の平文の許可とバックアップの除外は、webview の保存場所と端末固有の保存先を決めるので、
  `test/src/client-tauri/config.spec.ts` が固定する (変えると、その端末のデータが見えなくなるか、actorId が複製されうる)
- `test/` (`@nomie/test`): vitest のテスト。`test/src/` 以下に対象のパス構成に合わせて `*.spec.ts` を置く
  - `test/vitest.config.ts` に project が 2 つある: `node` (`*.dom.spec.ts` を除くすべて。node の環境。setup の `helper/node-environment.ts` が、DOM の環境で動いたら例外を投げる) と
    `dom` (`*.dom.spec.ts`。happy-dom の環境)。どちらも `@vitejs/plugin-vue` で `.vue` を読む
  - DOM の描画と入力のテスト (`*.dom.spec.ts`) は、`test/src/helper/dom.ts` の `startHost` で本体の側を `node:worker_threads` の Worker (`helper/host-worker.ts`。型は `helper/host-worker-type.ts`) に起こし、
    MessagePort の向こうの画面の側の端末の層を受け取る (Worker の中で中継サーバ・作る要求で接続を切るサーバを立て、最初の登録 (DB の無いものも) を作れる。`close`・`end` で本体の側を閉じる・終える)。
    `mountShell(terminal, path)` で外枠を hash history の router ごと mount する (Tauri 版のタブ付きの外枠は `mountTabbedShell(terminal, tabSession)`。アプリに router を入れない。残す口は `memoryTabSession`)。Worker はテストごとに `afterEach` で終える。
    `*.dom.spec.ts` と `helper/dom.ts` の import は許す一覧で縛る (本体の側を同じプロセスで動かさない。eslint)。送り手に送らせてよい type を宣言したテスト用のプラグインは `helper/sendable-plugin.ts` (Worker の `sendablePlugin` で開ける)。使い方の例は `test/src/client-web/shell/HomePage.dom.spec.ts`
  - `test/src/helper/terminal.ts` の `setupTerminal` で、本体の端末の層と、Node の MessageChannel の向こうの画面の側の端末の層を用意できる (`connectAnother` で 2 本目の通り道)。
    保存先の口を渡せる (省略するとメモリの `createMemoryStorage`)。`setupFileTerminal` はファイルの保存先の口 (`createFileStorage`。一時ディレクトリの node:sqlite) で用意し、
    `restart` で本体の端末の層を閉じて同じ保存先で用意し直せる (登録の永続化のテスト)。保存先の口は、口の呼び出しと文を門 (`storage.gate.stop`) で止めて放せ (途中に閉じるテスト)、
    ワークスペース DB を作ったフォルダの一覧 (`createdFolders`・`firstCreatedFolder`)・DB ごとの閉じていない接続の数・閉じた回数を読め、消す口と文を選んで失敗させられ (`failsToDelete`・`failsStatementIn`)、
    ファイルの口はワークスペース DB の文を SQL の字面で待たせられ (`beforeWorkspaceStatement`。`sql-store.ts` の `openStatementGatedConnection`)、接続が閉じていない DB を消すと reject する。
    ファイルの口は DB のファイルを直接開け・消せ (`openDbFile`・`deleteDbFile`。対象は `{ localOf }`・`{ workspaceOf }`・`{ blobsOf }` とフォルダの ID)、フォルダがあるかを読める (`folderExists`)。
    画面の側の一覧をハンドルと比べるときは `listHandles`。
    用意の promise を境の本体の側に渡す形 (用意の失敗・用意の前につなぐ・境を終える) を試すときは、同じファイルの `serveSetup` (通り道を何本でもつなげる。`end` と `closePorts` を持つ)。
    画面の側のテスト (ワークスペースを開く・ハンドル・境) はこれを通す。test で本体の側 (`workspace.ts`・`terminal.ts`・`terminal-channel/serve.ts`) を import できるのはこの helper だけ (eslint)。
    使い方の例は `test/src/client-core/workspace.spec.ts`。
    client-web の部品のテストは `test/src/client-web/` に置き、`test/src/helper/vue.ts` の `mountComponent` (Vue の `createRenderer` に DOM の代わりの最小の木を渡す。node の環境のまま) で mount する
    (setup で投げた例外は `errors` に集まる)。端末の層は `setupTerminal` のものを `mountComponent` の `terminal` で渡す (包む部品で `provideTerminal` を呼ぶ)。test は client-web の `terminal.ts`・`host.ts`・`main.ts` を import しない (eslint)。
    使い方の例は `test/src/client-web/workspace/use-workspace.spec.ts`。
    同じファイルの `startDroppingServer` で、接続 (WebSocket の握手) だけを受け付け、最初の要求 (サーバのログイン) で応答せずに接続を切るサーバを立てられる
  - `test/src/helper/client-core.ts` の `setupPlugins` で、メモリ上の sqlite に currentUser・operationLog・pluginRuntime と
    プラグインを用意して試せる (通信しない)。この helper と c2c の端末は、pluginManager の読む範囲の検査 (`checkReadScope`) を常に有効にする。
    ログイン中のユーザの初期値は `user` オプションで渡し、返す `currentUser` の `set` で切り替える (operator を呼んだ時点の値が operation の user になる)
    (c2c の端末も同じ `user` オプションと `currentUser` を持つ)
  - `test/src/helper/c2c.ts` で、pinipi の中継サーバと、DI スコープを分けた複数の端末を同じプロセスに立てて試せる
    (`startRelayServer` → `createWorkspace` → `join`)。端末は operationSync を持ち、接続すると operation を同期する。
    `joinProbe` で、同期の仕組みを持たず受信ハンドラをテストで与える c2c communicator も参加させられる。
    端末の `connect` はログインのあとで同期を許し (`allowSync`)、`connectWithoutSync` は許さずに接続する。
    使い方の例は `test/src/client-core/operation-sync.spec.ts`
  - `test/src/helper/plugin.ts` にテスト用のプラグイン (consume が失敗し、allow が user `'guest'` を拒否する failing、
    item と note を持つ item、`addItem` の版だけが 2 の item、tag に依存して 1 回の operator で label と tag の operation を出す label)。
    item は `.table` と書く側の store で書き、作った user を保存する。`addNote` の allow は、item が無ければ `WaitingError` を投げ (waiting)、
    item を作った user と operation の user が同じときだけ許可する。`addUncheckedNote` は allow も確認も無く、item が無いと外部キーの違反で失敗する (broken)。
    consumer が `WaitingError` を投げる例は `test/src/client-core/plugin-runtime.spec.ts` の chain。
    ほかに、operation の actor を core で返す actor (actorId のテスト) と、テーブル名が tag と重なる clash (読み込みの失敗のテスト)
  - `test/src/helper/blob-device.ts` の `createBlobDevice` で、中身 (blob) を使うテスト用のプラグイン (`helper/blob-plugin.ts` の、すべて置く file と、選んだものだけ置く repository) を入れた端末を作れる。
    `blobSource` は、`joinProbe` に渡す、中身を持つ相手の役。空き容量と書き込みの失敗は `setup.storage.space` で変える。使い方の例は `test/src/client-core/blob/blob-sync.spec.ts`
  - `test/src/script/slow-link.ts` は、遅い回線で中身を取り寄せている間に、切れないかと、投稿が待たされる時間を測る台。取り寄せの並べ方か、かたまりの大きさを変えるときに手で回す
  - `test/src/client-core/plugin/builtin/format-lock.spec.ts` が、ビルトインのプラグインと索引の提供者の形式 (body のスキーマとテーブル定義。提供者は body が空) を
    固定ファイルと比べる (m2。処理は `test/src/helper/format-lock.ts`)。固定ファイルの更新は `UPDATE_FORMAT=1 pnpm run test` で、
    固定されていない (type, 版) の追加とテーブル定義の上書きだけを書く。
    コアの形式の固定は `test/src/client-core/core-format.spec.ts` が同じ仕組みで検査する。
    内部の表の形式の固定は `test/src/client-core/internal-tables.spec.ts` が同じ仕組みで検査するが、更新用の実行は固定ファイルが無いときに作るだけで、
    違いも持ち主の追加も書き換えない (手で直す。作り直しでは直らない記録のため)。記録の組み立ての見本のプラグインと提供者は、このテストの中にだけ置く
  - `test/src/client-core/db-format.spec.ts` が、形式の記録の照合を、ファイルの保存先で端末の層を用意し直して確かめる (記録を書き換える helper は `test/src/helper/db-format.ts`)
  - `test/src/helper/completion.ts` で、fixture のカーソルの印の位置の補完の候補を確かめられる (LanguageService)。
    使い方の例は `test/src/client-core/plugin/definer.completion.spec.ts`
  - `test/src/helper/convergence.ts` で、収束のテストができる。プラグインの fixture (`defineFixture`。2 つの端末 a, b の公開面・`setUser`・`sync()` で operator を呼ぶ手順) から operation を作り、
    ログの順の replay・逆順・seed から作ったランダムな順・fixture の 2 端末・プラグインを作り直した端末・プラグインごとの replay で、同じ状態とテーブルになり、waiting と broken が残らないことを確かめる (`checkConvergence`)。
    fixture の実行中は乱数と時刻を差し替えるので、同じ fixture からは毎回同じ operation ができる。届ける順の seed と回数は `CONVERGENCE_SEED` / `CONVERGENCE_ROUNDS` で変えられる
    fixture は `forge(user, operations)` で、a でも b でもない端末が作ったことにした operation を受信させられる (allow を通らないので、
    拒否されて ignored になる operation や、不正な ally が作る operation を含む収束を確かめられる。operation は端末の `operation.<プラグイン>.<type>(...)` で作る)。
    allow を持つプラグインの fixture には、ignored になる手順を入れる
    - ビルトインのプラグインは `test/src/client-core/plugin/builtin/fixture/` に fixture を置く (一覧の名前ごとに要り、無いと型エラー)。
      `test/src/client-core/plugin/builtin/convergence.spec.ts` が、結果を `client-core/src/plugin/builtin/<名前>/convergence.json` と比べる。
      固定ファイルの更新は形式の固定と同じ `UPDATE_FORMAT=1 pnpm run test`。版とテーブル定義を変えずに consume の結果を変えると、更新でも書かずに失敗する
    - helper 自体のテスト (誤用の検出、固定の規則、テスト用のプラグイン) は `test/src/helper/convergence.spec.ts`
  - `test/src/helper/generated-convergence.ts` で、操作の列を自動で作って収束を確かめられる (fixture に無い入力のため)。プラグインごとの commands (`defineCommands`。
    今の状態を読んで、ランダムな操作を 1 つ行う関数の一覧) を、3 つの端末で seed から決まる順に、片方向の同期・user の切り替え・プラグインの作り直しと混ぜて行う (`checkGeneratedConvergence`)
    - ビルトインの commands は `test/src/client-core/plugin/builtin/commands/` に置く (一覧の名前ごとに要り、無いと型エラー。type を足したら、その operation を作る command も足す。無いとテストが落ちる)。
      検査は `test/src/client-core/plugin/builtin/generated-convergence.spec.ts`。固定ファイルは無い
    - 広げて探すときは `CONVERGENCE_SEQUENCE_SEED=1000 CONVERGENCE_SEQUENCES=200 CONVERGENCE_STEPS=200 pnpm --filter @nomie/test exec vitest run builtin/generated-convergence` のように、最初の seed・列の数・手順の数を渡す
    - 落ちたら、同じ違反を出す環境変数と、縮めた手順と operation の一覧が出る。テストを緩めずに原因を調べ、手順を手書きの fixture に写して回帰のテストにする
  - `pnpm run mutate --since <ref>` で、変異テストができる (@mizchi/mutator。設定は `mutator.config.json`)。ref から変えた client-core の箇所に、条件を反転する・await を外す・文を消す・値を変えるなどの変異を 1 つずつ入れてテストを走らせ、
    どのテストも落ちなかった変異を一覧にする。作業ツリーは変えず、Vite の変換の中でメモリ上で変異させる。`--since` を省くと client-core の全体 (9000 件ほどあり、時間がかかる)。
    型検査に通らない変異は先に除き (`tsconfig.mutants.json`)、残りは、その箇所を実行するテストだけを走らせる。結果は `.mutator/` にキャッシュし、変えていない箇所は走らせ直さない
    - そのままと 1 拍待つ条件 (`SQL_YIELD=1`) で 2 回走る。2 回目は、どのファイルにも当たらない exclude を足して、別のキャッシュにする (同じキャッシュだと、条件が変わるたびに全部走り直すため。
      `--reporter json` などの報告は、1 回目が `.mutator/report`、2 回目が `.mutator/report-sql-yield` に出る)。両方で生き残った変異が、気付けない変異
    - 1 つずつ走らせる (`concurrency: 1`)。spec ごとにポートを固定しているので、並べるとポートがぶつかり、変異と関係なく落ちたテストを「見つかった」と数える
    - 届かないもの: dom の spec が worker_threads の Worker で動かす本体の側 (Node の型の除去で直接読み、Vite を通らない) には変異が入らない。そこでしか通らない箇所は、生き残りか not reached に見える
    - 生き残りは 3 つに分かれる: not detected (実行するが、どのテストも落ちない)、not infected (実行するが、値が変わる入力で実行していない)、not reached (実行するテストが無い)。
      ログだけの呼び出し (`console.*` など) は変異させない。等価な変異は `pnpm exec mutator accept <key> --reason <理由>` で `mutator.accepted.json` に記録する
- `openspec/specs/`: 実装済みの振る舞いの仕様 (plugin, plugin-index, plugin-read-scope, change-notification, operation-permission, body-schema, format-lock, operation-log, operation-sync, blob-store, blob-sync, current-user, builtin-tag, builtin-message, builtin-user, builtin-file, builtin-searchable, search-executor, query-language, convergence-test, ui-tabs)
- `document/architecture.md`: 全体像と、確定した設計判断 (CRDT、順序、同期の方針など) とその理由
- `document/backlog.md`: 未着手の機能と未決事項 (優先度順)

依存する pinipi (`@pinipi/*`)・tsutil (`@my/util`)・vueutil (`@my/vue`) は兄弟ディレクトリ `../pinipi`・`../tsutil`・`../vueutil` にある。
pinipi の振る舞いは `../pinipi/openspec/specs/` を参照する。

## 開発環境と検証

- `nix develop` で node 24 / pnpm / osv-scanner / fd / openspec が入る
- `pnpm install` で依存を入れる (兄弟ディレクトリの tsutil・pinipi・vueutil も、それぞれ `pnpm install` しておく)
- `pnpm run check`: type-check → test → lint をすべて実行し、どれかが失敗すると非 0 で終わる。完了前に必ず通す
  - 個別には `pnpm run type-check` / `pnpm run test` / `pnpm run lint`
  - type-check は pinipi と tsutil のソースも、各ワークスペースの設定で型検査する。`tsc --build --force` で毎回すべてを検査する
    (増分の判定は nomie のファイルの更新時刻だけを見るので、`--force` が無いと、pinipi と tsutil だけを変えたときに検査されずに通る)
  - 中継サーバを立てるテストは localhost の 487xx 番に bind する。spec ファイルは並列に実行されるので、ファイルごとに別のポートを使う
    (使用中のポートは `grep -rn startRelayServer test/src` で確かめる)。接続できないサーバには `ws://localhost:1` を使う
    (特権のポートなので、どの spec ファイルも bind しない。`test/src/helper/terminal.ts` の `unreachableSettings`)。
    最初の要求で接続を切るサーバ (`startDroppingServer`) は OS にポートを選ばせるので、この規約の対象外
  - test は 2 つの条件で走る: そのままの node:sqlite (`pnpm run test`) と、文の実行とトランザクションの開始・終了の前に 1 拍待つ条件
    (`pnpm run test:yield`。`SQL_YIELD=1`)。node:sqlite は同期的なので、そのままでは consume や store の await を忘れてもマイクロタスクの順で先に終わって成功する。
    1 拍待つ条件では、待ち忘れと `exclusive` の列の外からの割り込みが失敗として出る。片方だけで落ちるテストは、テストを緩めずに原因 (待ち忘れか割り込み) を直す。
    テストの sqlite は `test/src/helper/sql-store.ts` の `initSqlStore` を使う (tsutil の node-sqlite を直接 import すると lint が落とす)
  - pinipi のライブラリを通さず、中継サーバへ生の WebSocket で送るテストでは `binaryType = 'arraybuffer'` にする
- `pnpm run scan:deps`: lockfile にある版を OSV-Scanner で調べる (パッケージの名前と版を api.osv.dev に送る)。依存を足したり上げたりしたあとに走らせる。`check` には入っていない
  - 悪意があると報告された版は `MAL-` で始まる ID で出る。脆弱性 (`GHSA-` など) も一緒に出て、どちらがあっても非 0 で終わる
- `pnpm exec prettier --check <path>` で整形を確認する (変更したファイルだけを整形する。無関係なファイルの整形差分を混ぜない)
- 画面は `pnpm --filter @nomie/client-web run dev`
- client-tauri のビルドは readme の「build native apps」。Rust と Android SDK は default の devShell に入っていない (Android は `nix develop .#android`)。
  データのフォルダの確認は readme の「data folder (Tauri)」 (Linux は tauri-driver、Windows と Android は WSL から webview の DevTools 越し)。
  前の形 (データのフォルダより前) の確認は readme の「check native apps」 (`client-web/scripts/native-check.ts`)。
  Android は `tauri android dev` を使わない (画面を開発機の LAN の IP の http から読み、secure context でないので OPFS が使えない)。build した APK を入れて確かめる
- 実機での確かめを勧める変更: Android の本体の速さに効きそうな変更 (`src-tauri/Cargo.toml` の profile、暗号の crate、`nomie-engine` (QuickJS と polyfill)、本体の接続まわり (pinipi の client、client-core の接続と鍵の導出)) をしたときは、
  エミュレーターの確かめに加えて、ユーザーに実機での確かめ (`client-tauri/scripts/android-check/connect-time.mjs`。冷えた起動からつながるまでの秒数) を勧める。
  Linux とエミュレーターは CPU が速く、実機 (moto g24) だけで接続の時間切れを越えることがある (2026-12-27。debug の版で QuickJS と PBKDF2 を最適化していなかった)。
  debug の版で最適化する crate の一覧は `src-tauri/src/lib.rs` の `engine_crates_are_optimized_in_debug_builds` が固定する。実機に入れるのはユーザーの了承を得てから
- `pnpm run scan:deps` は `client-tauri/src-tauri/Cargo.lock` も調べる。Rust の crate には 7 日の待ちが効かず、Gradle の依存は lockfile が無いので調べられない
- 画面の動作確認は、ブラウザを手で開かずに `node client-web/scripts/browser-console.ts [--wait-for <文字列>] [--timeout <ミリ秒>]` でもできる
  (dev サーバを立て、headless の chromium で開いてコンソールの出力とページのエラーを書く。`--wait-for` の文字列が出たら成功、
  ページのエラーか console.error が出たら終了コード 1)
  - ブラウザは `nix develop` の `PLAYWRIGHT_BROWSERS_PATH` (nixpkgs の `playwright-driver.browsers`) を使う。
    client-web の devDependencies の `playwright` は、その版 (`nix eval --inputs-from . --raw nixpkgs#playwright-driver.version`) に固定する
  - ホストの `LD_LIBRARY_PATH` (別の nixpkgs の alsa-lib) が混ざると glibc の版が合わずに落ちるので、スクリプトはブラウザの起動時に外している
- web 版の本体と外枠の確認 (openspec の web-host のシナリオ: 開くフォームから開く・URL の往復・再読み込み・並べた operator・外す・形式の変化・引き継ぎ・2 つのタブの競合・ビルドしたもの) は
  `node client-web/scripts/browser-check.ts [--only <シナリオの名前の一部>] [--repeat <競合の回数。既定 10>] [--verbose]` で行う。
  `pnpm run check` に入らないので、client-web の本体・保存先・境を変えたら走らせる (サンドボックスの外。サンドボックスの中では chromium が起動しない)。
  シナリオと端末ごとに新しいプロファイル (空の保存場所) でブラウザを起動し (`browser.newContext()` はシークレットウィンドウと同じ扱いで OPFS が約 50 倍遅いので使わない)、vite の dev サーバと、ビルドしたものの preview と、pinipi の中継サーバ (別のプロセス。データはメモリだけ) を空いている番号で立てる
- web 版の登録とワークスペース DB は、dev サーバの origin (`localhost:35942`) の OPFS に置く。dev サーバは 35942 でだけ起動し、使われていれば起動しない。
  preview (`vite preview`) や別の番号は別の保存場所になる。フォルダは `/nomie/workspaces/<フォルダの ID>` (直下にワークスペース DB、`local` に端末固有の DB、`blobs` に中身の DB)。前の版の `/nomie/terminal` は読まない。
  端末固有の DB の形式が変わったら、そのフォルダが登録を読めない項目になる (ほかのワークスペースは開ける)

## 規約

- TypeScript (strict, noUncheckedIndexedAccess)。ビルドせず `.ts` を直接読む。import は `.ts` 拡張子付き
- 依存性注入は `@my/util/di/injectable.ts`、SQL は `@my/util/sql-store/interface.ts` の sqlStoreI
  - init は依存されるものから順に行う (inject は init の時点で同期的に interface を引く。例: pluginRuntime は c2c に依存する)
- pnpm は依存を巻き上げない。型 (`@types/node` など)、eslint の globals、直接 import するパッケージは、使うワークスペースの package.json で宣言する
- パッケージの依存の向きと、動く環境の境界は eslint で守る (`eslint.config.ts`。パッケージごとの pattern の一覧から、静的な import の `no-restricted-imports` と動的な `import()` の `no-restricted-syntax` を作る)。
  client-core は client-web・test・vue・`node:`・sql-store の実装 (`interface.ts` 以外) を import しない (ブラウザでも動き、画面に依存しない)。
  client-web は test を import しない。client-web で本体の側 (client-core の画面の側に許す一覧の外・`@pinipi/client`・`@my/util/sql-store`) を import するのは `host.ts` だけで、
  `host.ts` (本体の Worker の入口) は client-web の module を相対で import せず、どこからも import されない (ページは `new URL('./host.ts', import.meta.url)` で Worker として作る。
  `new URL` は lint が見ない)。確認用のページ (`client-web/scripts/check-page/`) だけは、sql-store と、client-core の `workspace.ts`・`internal-tables.ts` を import してよい
  (本体を通さずに形式の記録を書き換えるため)。境界を変えるときは、この規則と一緒に変える
- 本体の側は Window だけの API を使わない: client-core の `lib` と `client-web/tsconfig.host.json` の `lib` は `ESNext` と `WebWorker` (DOM なし)。
  ページだけの API (`navigator.storage.persist()` など) は client-web のページの側で呼ぶ
- core と operation の関数が受け渡す値 (core の引数と戻り値、operation の引数) は JSON の値で、型は type の別名で書く (interface は型エラーになる)。無いことは null で表し、省略できる引数を使わない
  (画面と本体の境を越えるため。定義の builder の型と、境の実行時の検査が守る)
- EventTarget のリスナ解除は `{ signal }` オプションに頼らず明示的に行う (Node で GC により取りこぼされることがある)
- 他のプラグインのデータを変えるときは、consume の中で直接呼ばず、相手のプラグインの operation を生成する (architecture.md)
  - 派生データ (検索対象の登録など、operation から計算し直せるもの) は operation にせず、consume の中で索引の提供者の書き口 (`derived`) から作る
  - テーブルの列の `references` は自分の `table` のテーブルだけを指す (他の持ち主のレコードは、ただの文字列の ID で持つ)
- テストでは型も検査する
  - `assertIsNotAny(v).is<Expect>()` (`@my/util/type/test.ts`): v が any でなく、Expect のサブタイプであることを確かめる
  - 引数の型が正しく検査されているかは、実行を避けつつ型エラーになることを確かめる:
    ```ts
    expect(() =>
      dynamicFn(
        'correctValue',
        // @ts-expect-error -- 不正な型の引数
        'wrongValue'
      )
    )
    ```
- コミットメッセージは `[feat]` `[fix]` `[test]` `[dev]` `[doc]` を接頭辞にする
- `!!!no-push` で始まるコミットはローカル開発専用で、公開リポジトリに push しない

## pinipi との関係

- pinipi は汎用の P2P 中継ライブラリとして扱う。pinipi のコード・spec・コミットに nomie の名前や概念を持ち込まない
- nomie の都合で pinipi の変更が必要になったら、nomie の change には含めず、pinipi 側に汎用的な要件として別の change を作る

## vueutil との関係

- ボタン・入力欄など、nomie の概念を含まない画面の部品は vueutil (`@my/vue`) に置き、client-web はそれを使う。素の `button`・`input`・`textarea` を client-web に書かない
- vueutil の部品は class・name・aria-label などの属性を操作の中心の要素に付けるので、DOM テストはこれまでどおり属性で探せる
- 部品を足すときは vueutil 側で story・テスト・VRT を付ける (`../vueutil/CLAUDE.md`)

## 作業の流れ

設計と修正の方針は、作業ディレクトリの `../CLAUDE.md` の「修正と設計の方針」に従う。

1. 依頼を受けたら、関係する `openspec/specs/`、`document/architecture.md`、`document/backlog.md` を読む
2. 振る舞いを変える作業は OpenSpec の change として進める
   - backlog の未決事項に触れる場合や、要件が決まっていない場合は、`openspec-explore` で論点を整理してユーザーに確認する
   - `openspec-propose` で proposal / design / specs (差分) / tasks を作る
   - design を作ったら `design-critic` サブエージェントに読ませ (`../CLAUDE.md` の「設計の点検」)、
     指摘への対応と合わせてユーザーに見せて、確認を待つ
3. 承認されたら `openspec-apply-change` で実装する。テストを書き、`pnpm run check` を通す
   - client-core を変えたら、`pnpm run mutate --since <着手したときのコミット>` を走らせる。
     生き残った変異ごとに、spec のシナリオか architecture.md の判断に当たる振る舞いならテストを足し (内部の関数を直接見るテストにしない)、
     そうでなければ理由 (届かない防御、結果の変わらない変異) を完了の報告に書く。生き残りを消すために検査や分岐を削らない
   - design の前提が崩れたら、回避せずに止めて報告する (`../CLAUDE.md` の「実装の途中で止める」)
4. 完了したら `openspec-archive-change` で specs に反映し、backlog と architecture.md を更新してコミットする
   - architecture.md に足す判断には、「状態」に加えて、前提・考え直す条件・守る仕組み (無ければ無いと) を書く

振る舞いの仕様が変わらない小さな作業は、change を作らずに直接進めてよい。
ただしバグ修正は、直す前に、破れた不変条件と、同じ種類の間違いを防ぐ案を示す (`../CLAUDE.md` の「問題に対処するとき」)。
防ぐ案が振る舞いや公開面を変えるなら、change にする。
