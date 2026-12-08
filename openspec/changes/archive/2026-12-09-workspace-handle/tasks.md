# Tasks

着手するときのコミットを控えておく (6.4 の変異テストの `--since` に使う)。

## 1. プラグインの API の制約

- [x] 1.1 `client-core/src/plugin/definer/` の `.core()` と `.operation()` に、design の「境を越える値は JSON の値に限る」の型の制約を足す (関数ごとに「引数が JSON でない」「戻り値が JSON でない」の型エラー)。
      ビルトインの `getMessage`・`getUser`・`getTagByName` を、無いときに null を返すようにし、message の `post` の `tagIds` を必須にする。
      test の helper の `addItem` (省略できる引数) と `getItemIdByName` (undefined を返す) を直し、`post` と `addItem` の呼び出しを合わせる (収束の固定ファイルが変わらないことを `git status` で確かめる)。
      無いときの値を確かめる既存のテストの期待値を、design の「境を越える値は JSON の値に限る」の規則のとおり null に直し (それ以外は変えない)、直した箇所を完了の報告に列挙する。`pnpm run type-check` が挙げる他の違反を直し、直したものを完了の報告に列挙する。
      `test/src/client-core/plugin/definer.spec.ts` (無ければ同じ場所の definer のテスト) に specs/plugin の「core と operation の関数が受け渡す値」の 3 つの型のシナリオ (`@ts-expect-error -- 理由` と、通る定義) を、
      ビルトインのテストに「ビルトインの 1 件の読み取り」と specs/builtin-user の「1 件の読み取り」(null) を足し、`pnpm run type-check` と `pnpm run test` が通ることを確かめる。
      `test/src/client-core/plugin/definer.completion.spec.ts` を変えずに通ることも確かめる (通らなければ、型の制約で推論か補完が崩れている。回避せずに止めて報告する)
- [x] 1.2 `plugin-runtime.ts` の公開面と `ExposedFace` から `table` を外し、`table` を公開面から読んでいるテストを定義から読むように直す。
      specs/plugin の「公開面に consume が無い」のテスト (`table` を足した) を直し、`pnpm run type-check` と `pnpm run test` が通ることを確かめる
- [x] 1.3 `test/src/helper/format-lock.ts` の `describePluginFormat` と `PluginFormat` を `client-core/src/plugin-format.ts` に移し、helper はそれを使う。
      `pnpm exec vitest run test/src/helper/format-lock.spec.ts test/src/client-core/plugin/builtin/format-lock.spec.ts` が通り、固定ファイルが変わらない (`git status` に出ない) ことを確かめる

- [x] 1.4 `NotAllowedError` を `plugin-runtime.ts` から `client-core/src/errors.ts` に移し、import を直す。`pnpm run type-check` と `pnpm run test` が通ることを確かめる
- [x] 1.5 operator の operation の user を、呼んだ時点のログイン中のユーザにする (design の「ログイン中のユーザの切り替えと operation の user」。plugin-runtime が operator を呼んだ時点で読み、operationLog の記録に渡す)。
      `test/src/client-core/operation-log.spec.ts` (無ければ operation の user を確かめている spec) に specs/operation-log の「呼んでから記録するまでの切り替え」のテストを足し、
      直す前に落ちることを確かめてから直して、`pnpm run test` と `pnpm run test:yield` が通ることを確かめる。
      あわせて、記録 (`recordLocal`) で user が null か規則に合う handle であることを検査し、specs/operation-log の「規則に合わない user」のテストを足す (1.6 の内部の口ができてから、その口で確かめる)

- [x] 1.6 builtin-user の `login` を、design の「ログイン中のユーザの切り替えと operation の user」のとおり、その handle を user にした `register` を記録してからログイン中のユーザを変える形にし、
      plugin-runtime に user を指定して operator を呼ぶ内部の口を足す (公開面に出さない。`@ts-expect-error` で公開面に無いことを確かめる)。
      client-core の lint に、`workspace.ts` の外での `operateAs` の参照の禁止 (`no-restricted-properties`) を足し、一時的なファイルで落ちることを確かめてから消す。
      `test/src/client-core/plugin/builtin/user.spec.ts` の「登録に失敗すると reject し、ログイン中のユーザを前の値に戻す」(event が `alice`、`bob` の順に出ることを確かめている) を、
      specs/builtin-user の「ログイン」の「登録に失敗したログイン」(ログイン中のユーザは変わらず、変化の event が出ない) に置き換え、「登録の途中に呼んだ operator」のテストを足し、
      直す前に落ちることを確かめてから直して、`pnpm run test` と `pnpm run test:yield` が通ることを確かめる
- [x] 1.7 operationLog に `close()` を足す (design の「ハンドルの `close`」)。`WorkspaceClosedError` は `errors.ts` に置く。
      `test/src/client-core/operation-log.spec.ts` に specs/operation-log の「ログを閉じる」(2 つのシナリオ) のテストを足し、`pnpm run test` と `pnpm run test:yield` が通ることを確かめる

## 2. watch の実行し直し

- [x] 2.1 `client-core/src/watch.ts` に design の「`watch` の実行し直しを 1 つの関数にする」の関数を置き、plugin-runtime の `watch` をそれで書き直す。
      `test/src/client-core/plugin-runtime.watch.spec.ts` を、1.1 で直した `post` の呼び出しと `getMessage` の無いときの値と型の外は変えずに、`pnpm exec vitest run test/src/client-core/plugin-runtime.watch.spec.ts` と、同じファイルの `SQL_YIELD=1` での実行が通ることを確かめる

## 3. 本体の側

- [x] 3.1 `client-core/src/workspace-key.ts` に同じワークスペースを見分けるキーを作る関数 (design の「同じワークスペースの見分け方」) を、`client-core/src/workspace.ts` に、接続の設定の型、
      `openWorkspace` (design の「開く関数と初期化の順」の、接続を返す `storage`・client-core での接続の登録・失敗したときの後始末、「接続は待たずに、状態の機械で知らせる」「ログイン中のユーザの切り替えと operation の user」の `login`・`logout` の列、「ハンドルの `close`」「失敗の知らせ」) と
      `createWorkspaceOnServer` (design の「サーバにワークスペースを作る」) を置く。振る舞いは 4 の境を通したテストで確かめるので、ここでは `pnpm run type-check` が通ることを確かめる
- [x] 3.2 `client-core/src/terminal.ts` に、本体の端末の層 `createTerminal` (design の「端末の層は開けるプラグインの定義の一覧を持つ」「閉じている途中のワークスペースを開く」「端末の層」) を置く。
      振る舞いは 4 の helper を通したテストで確かめるので、ここでは `pnpm run type-check` が通ることを確かめる

## 4. 境

- [x] 4.1 `client-core/src/terminal-channel/` に、メッセージの型 (値の無い成功を含む)、`serveTerminal` (端末の層と各ハンドルに 1 回だけリスナを足し、通り道の集合に配る) と
      `connectTerminal` (design の「通り道」の `onmessage` での受け取り、「画面の側の写し」「例外は種類と、種類ごとの項目を付けて渡す」の 1 つの表、値の検査と知らせの detail の変換、`added` に載せる状態、画面の側の `watch` と `select`) を置き、
      `errors.ts` に `WorkspaceExistsError`・`AlreadyOpenError`・`NotJsonError`・`FormatMismatchError` を足す。
      `test/src/helper/terminal.ts` (design の「test」。保存先の接続を包んで `close` を数える口を持つ) を置き、`eslint.config.ts` の test の規則に、helper の `terminal.ts` の外から `workspace.ts`・`terminal.ts`・`terminal-channel/serve.ts` を import することの禁止を足す
      (一時的な spec ファイルから、パッケージ名と相対パスの両方で import して `pnpm run lint` が落ち、helper では落ちないことを確かめる。
      今の test の規則がまだ効くこと (一時的な spec ファイルと helper の `terminal.ts` から node-sqlite を import すると落ちる) も確かめてから消す)。
      helper の `sql-store.ts` に、`SQL_YIELD` に合わせた node-sqlite の接続を返す関数を足し、helper の `terminal.ts` の保存先はそれを使う。`test/src/client-core/terminal-channel.spec.ts` に、specs/workspace-handle の「境を越える値」(3 つのシナリオと、operator・`logout` が値を返さずに成功すること)、
      「開いた定義の公開面」の「許可されない operator」(`plugin` と `type` も確かめる)、「ハンドルのログイン」の「別の通り道からのログイン」「続けて呼んだログイン」「ログインの途中のログアウト」、
      specs/terminal の「通り道の向こうから使う」(2 つ) のテストと、`incompatibleAlly` の `version` にバイト列を載せる ally (`joinProbe`) で、知らせが null の `version` で届き、本体が例外を投げないことのテストを足し、`pnpm exec vitest run test/src/client-core/terminal-channel.spec.ts` が通ることを確かめる
- [x] 4.2 `test/src/client-core/workspace.spec.ts` に中継サーバ (`startRelayServer(48702)`。使用中のポートを `grep -rn startRelayServer test/src` で確かめる) を立て、specs/workspace-handle の
      「ワークスペースを開く」(2 つ。「読み込みの失敗」は、同じワークスペースに接続して ally の通知を見る pinipi の communicator を置き、reject の後、2 回目の `open` が接続済みになるまで待って、ally の追加が 2 回目の分の 1 回だけ届くことで、1 回目が接続しないことを確かめる)、
      「ハンドル」(1 つ)、「開いた定義の公開面」(残りの 2 つ。組に無いキーと `table` は `@ts-expect-error`)、「開いた定義の watch」(2 つ。「実行中の変化」は `plugin-runtime.watch.spec.ts` と同じく `createGate` で待たせる)、
      「定義から公開面を引く」(3 つ)、「ハンドルのログイン」(残りの 3 つ)、
      「接続の状態」(6 つ。「接続済みから切断する」は別のポート (`startRelayServer(48703)`) のサーバを止め、「サーバに無いワークスペース」は、その名前の `createWorkspaceOnServer` が resolve することで作られていないことを確かめる)、
      「失敗の知らせ」(`itemV2PluginDef` と `itemPluginDef` を、別々の本体の開けるプラグインの一覧に入れる)、
      design の「開く関数と初期化の順」の後始末 (DI の組み立ての失敗を、文を失敗させる実行役の接続で起こし、接続の `close` が呼ばれて reject すること。「読み込みの失敗」で、1 回目の接続の `close` が呼ばれること)、
      「閉じている途中に開く」を `openSqliteWasmInThisThread` のメモリ DB の保存先で走らせること、「ハンドルを閉じる」(2 つと、閉じた後の `select`・`login`・`logout`・`watch` が `WorkspaceClosedError` になること、
      2 回目の `close` が 1 回目と同じときに resolve すること、開いた直後 (接続中) に閉じると、接続済みにならずに閉じたのままで、
      同じワークスペースに接続済みの別の端末の ally に一度も現れないこと)、「サーバにワークスペースを作る」(3 つ) のテストと、
      `plugins.tag.core.getTagByName` と `select` の戻り値の型 (`assertIsNotAny`) のテストを足し、`pnpm exec vitest run test/src/client-core/workspace.spec.ts` が通ることを確かめる
- [x] 4.3 `test/src/client-core/terminal.spec.ts` に specs/terminal の「端末の層の用意」(2 つ。「同じ名前の別の定義」は helper で本体を用意するときの失敗で確かめる)、「ワークスペースを開いて一覧に加える」(4 つ)、「同じワークスペースを 2 つ開かない」(5 つ)、
      「ワークスペースを閉じて一覧から除く」(3 つ。`close` の resolve の前に一覧から除かれていることと、閉じている途中の識別子の 2 回目の `close` が 1 回目と同じときに resolve することも確かめる)、「一覧の変化の event」(1 つ) のテスト (接続できないサーバの設定で足りる) と、
      中継サーバ (`startRelayServer(48704)`) を立てて specs/workspace-handle の「別の端末の層との同期」のテストを足し、`pnpm exec vitest run test/src/client-core/terminal.spec.ts` が通ることを確かめる

## 5. client-web

- [x] 5.1 `client-web/src/host.ts` (`connectHost` だけを export する) と `client-web/src/terminal.ts` (design の「client-web」) を置き、`App.vue` を画面の側の端末の層での動作確認に書き直し、
      `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue`・`components/HelloWorld.vue` を除く。`pnpm --filter @nomie/client-web run build` (vue-tsc で `.vue` も型検査する) が通ることと、
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for <動作確認の出力の文字列>` (サンドボックスの外) が終了コード 0 で終わることを確かめる
      (WebSocket の接続の失敗で終了コード 1 になる場合は、design の Risks のとおり中継サーバを立てて確かめる)
- [x] 5.2 `eslint.config.ts` の client-web の `no-restricted-imports` に、`host.ts` の外では client-core を許す一覧 (design の「本体の側・境・画面の側に分ける」) だけに限ることと、
      `@pinipi/client/**` と `@my/util/sql-store/**` の禁止と、`terminal.ts` の外から `host.ts` を import することの禁止と、`terminal.ts` が `host.ts` から `connectHost` の外の名前を import することの禁止 (`allowImportNames`) を足す。パッケージごとの pattern の一覧を 1 か所に置き、静的な import の規則 (`no-restricted-imports`) と動的な `import()` の規則 (`no-restricted-syntax`) をそこから作る (client-core の今の規則も同じ形にする)。
      `client-web/src/` に一時的なファイルを置き (パッケージ名と相対パスの両方で、静的な import と動的な `import()` の両方を書く)、
      `plugin-runtime.ts`・`plugin-manager.ts`・`workspace.ts`・`terminal-channel/serve.ts`・`@pinipi/client/communicator/websocket.ts`・`@my/util/sql-store/sqlite-wasm.ts` の import で `pnpm run lint` が落ち、
      `host.ts` の import でも落ち、`terminal.ts` で `host.ts` の `connectHost` の外の名前を import すると落ち、許す一覧の import では落ちず、
      今の client-web の規則がまだ効くこと (一時的なファイルと `host.ts` から `@nomie/test` を import すると落ちる) を確かめ、`host.ts` の中ではどれも落ちないことを確かめてから、一時的なファイルを消す

## 6. 文書と全体の確認

- [x] 6.1 CLAUDE.md の「構成」に `workspace.ts`・`workspace-key.ts`・`terminal.ts`・`terminal-channel/`・`watch.ts`・`plugin-format.ts`、client-web の `host.ts` と `terminal.ts`、test の helper の `terminal.ts` を書き、
      「構成」の `current-user.ts` の説明 (operationLog は currentUser を読まず、operator を呼んだ時点の値を pluginRuntime から受け取る) を直し、
      「開発環境と検証」のポートの説明に、接続できないサーバとして `ws://localhost:1` を使うことを足し、
      「規約」に「core と operation の関数が受け渡す値は JSON の値で、型は type の別名で書く (interface は型エラーになる)。無いことは null」「client-web で本体の側を import するのは `host.ts` だけ」を書く。
      `pnpm exec prettier --check CLAUDE.md` が通ることを確かめる
- [x] 6.2 `document/architecture.md` の「ワークスペースを開く関数とハンドル」(本体の側と画面の側、端末の層の開けるプラグインの一覧、正規化した名前で見分けること、状態)、「DI と Vue」(画面は境の向こうの端末の層を使う。provide/inject は [3] の 4)、
      「ユーザとログイン」(operation の user は operator を呼んだ時点の値。`login`・`logout` はワークスペースごとに届いた順に 1 つずつ。ログインの手順は「登録してからログイン中のユーザを変える」になり、
      「ログイン中のユーザを handle にする → … `register` が失敗したら前の値に戻す」と「先に設定してから `register` を出すので、そのまま通る」の記述を直す。
      「user は null か規則に合う handle」を守る仕組みは、`set` の検査に加えて operationLog の記録の検査になる)、「プラグインの 3 つの面」(公開面に `table` が無い)、
      「プラグインは信頼するコードとし、規約は仕組みで守る」の規約の一覧 (core と operation が受け渡す値は JSON の値。守る仕組みは型と境の実行時の検査)、
      「全体像」の図と依存の向き (operationLog は currentUser に依存しなくなる)、「変更の通知」の「[4] のハンドルが `plugins` を束ねた `watch(fn, ...)` を持つ想定」(`select` が返す `watch` になった)、新しい節「画面と本体を分ける」(Tauri の複数のウィンドウのため。境を越える値・名前と形式で引く・例外の種類・通り道ごとの状態を持たないこと。
      前提 (Tauri の置き場所と通り道は未確認)・考え直す条件・守る仕組み (型、境の実行時の検査、テストが通り道を通ること、eslint)) を書き、`pnpm exec prettier --check document/architecture.md` が通ることを確かめる
- [x] 6.3 `document/backlog.md` の「次に作る順」を、この change を済みにし、「永続化 → 常駐の端末とワークスペースの ID → allow の規則 → 画面」の順に書き直す (2026-12-03 にユーザーと確認。2026-12-03 の explore で決めた、端末 DB・actorId から決めるワークスペース DB の置き場所・テーブル定義の変化を検出して開かないこと、
      web の 1 つのタブだけが使い後から開いたタブが引き継ぐこと、本体を Worker に置くこと)。「次に作る順」の 1 の「OPFS に切り替えるとき、DI の組み立てが失敗したら、開いた接続を閉じる」は、この change で済んだので消す。
      [4] の「複数のタブ」を決めたことに書き換え、[3] の 4 の 1 を「Vue の provide/inject (識別子だけを渡す) と、識別子から画面の側のハンドルを引く composable」に書き直す。
      design の Risks の「閉じたワークスペースの部品が、pinipi の物理接続のリスナから参照され続ける」から、pinipi の backlog の直しを永続化か常駐の端末より前に行うかを決める項目を足す。
      design の Non-Goals と Risks から、画面の文脈が閉じたことと本体が落ちたことの検出、境の両側の版の照合、境でバイト列を送ることを、それぞれ要る change の項目に足す。
      `pnpm exec prettier --check document/backlog.md` が通ることを確かめる
- [x] 6.4 `node test/src/script/mutate.ts --since <着手したときのコミット>` を走らせ、生き残った変異を CLAUDE.md の「作業の流れ」の 3 のとおり扱う。
      リポジトリのルートで `pnpm run check` が終了コード 0 で終わることを確かめる

## Workflow follow-up

- archive の後で、`openspec/specs/current-user/spec.md` の Purpose の「手元で作る operation の user … は、この値を使う」を、ログインの `register` の例外と operationLog の記録の検査に合わせて直す (Purpose は差分で変えられない)

- 実装の確認のあと、`openspec-archive-change` で specs に反映し、コミットする (接頭辞は `[feat]`)
- 次の change は永続化 (backlog の「次に作る順」)
