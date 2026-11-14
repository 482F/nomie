# Tasks

## 1. 定義から読み込み済みのプラグインを引く

- [ ] 1.1 `client-core/src/plugin-manager.ts` に design の「`select` は定義の同一性で引き、読み込まない」の `findPlugin(def)` を足す。
      `test/src/client-core/plugin-manager.spec.ts` に、読み込んだ定義・依存先として読み込んだ定義でインスタンスを返すこと、読み込んでいない定義で undefined を返し読み込まないこと (`getPluginNames` が変わらない)、
      同じ名前の別の定義で undefined を返すこと、名前の重なりで `getPlugins` が失敗した定義で undefined を返すことのテストと、戻り値の型 (`assertIsNotAny(...).is<LoadedPluginOf<typeof tagPluginDef> | undefined>()`) のテストを足し、
      `pnpm exec vitest run test/src/client-core/plugin-manager.spec.ts` で通ることを確かめる

## 2. ワークスペースを開く関数とハンドル

- [ ] 2.1 `client-core/src/workspace.ts` に `WorkspaceConnection`、パスワードからの導出の設定の定数、`openWorkspace` (design の「保存先は scope に sqlStore を init する関数で受け取る」「初期化の順序」。接続はまだ始めない)、
      ハンドルの `id`・`server`・`name`・`plugins`・`watch`・`select`・`currentUser`・`login`・`logout` を置く。
      `test/src/client-core/workspace.spec.ts` に specs/workspace-handle の「ハンドルの公開面」(2 つのシナリオ。組に無いキーは `@ts-expect-error`)、
      「定義から公開面を引く」(3 つ)、「ハンドルのログイン」(3 つ) のテストと、`plugins.tag.core.getTagByName` の戻り値の型と `select` の戻り値の型 (`assertIsNotAny`) のテストを足し、
      `pnpm exec vitest run test/src/client-core/workspace.spec.ts` で通ることを確かめる
- [ ] 2.2 接続の状態 (design の「接続は待たずに、状態の機械で知らせる」) と失敗の event (design の「失敗の event」) と `createWorkspaceOnServer` (design の「サーバにワークスペースを作る」) を足す。
      `workspace.spec.ts` に中継サーバ (`startRelayServer(48702)`) を立て、specs/workspace-handle の「ワークスペースを開く」の「接続を待たずに開く」と「読み込みの失敗」
      (同じワークスペースに接続して ally の通知を見る pinipi の communicator (導出の設定は client-core の定数) を置き、開く関数が reject した後、
      成功する開く関数が接続済みになるまでの時間を待っても ally の追加が通知されないことで、接続しないことを確かめる)、「接続の状態」の 6 つのシナリオ
      (「サーバに無いワークスペース」は、その名前の `createWorkspaceOnServer` が resolve することで作られていないことを確かめる)、
      「サーバにワークスペースを作る」(3 つ)、「ハンドルの watch」(2 つのハンドルで)、「失敗の知らせ」(`itemV2PluginDef` と `itemPluginDef`) のテストを足し、
      「接続の状態」の「接続済みから切断する」は別のポート (`startRelayServer(48703)`) のサーバを止めて確かめる。`pnpm exec vitest run test/src/client-core/workspace.spec.ts` で通ることを確かめる
- [ ] 2.3 `close` (design の「close」) を足す。`workspace.spec.ts` に specs/workspace-handle の「ハンドルを閉じる」(2 つのシナリオ) のテストと、閉じた後の `select`・`login`・`logout`・`watch` が失敗すること、
      2 回目の `close` が同じ Promise を返すこと、接続中に閉じると接続済みにならずに閉じたのままであることのテストを足し、`pnpm exec vitest run test/src/client-core/workspace.spec.ts` で通ることを確かめる

## 3. 端末の層

- [ ] 3.1 `client-core/src/terminal.ts` に design の「端末の層」の `createTerminal` を置く。`test/src/client-core/terminal.spec.ts` に specs/terminal の「端末の層の用意」(1 つのシナリオ)、
      「ワークスペースを開いて一覧に加える」(3 つ)、「同じワークスペースを 2 つ開かない」(3 つ)、
      「ワークスペースを閉じて一覧から除く」(2 つ。`close` の resolve の前に一覧から除かれていることも確かめる)、「一覧の変化の event」(1 つ) のテストと、
      `open` の戻り値の `plugins` の型のテストを足す (接続できないサーバの設定で足りる)。
      `pnpm exec vitest run test/src/client-core/terminal.spec.ts` で通ることを確かめる
- [ ] 3.2 `terminal.spec.ts` に中継サーバ (`startRelayServer(48704)`) を立て、2 つの端末の層で同じワークスペースを開いて同期するテスト (specs/workspace-handle の「パスワードからの導出の設定」のシナリオ。
      a の `saveTag` が b の `watch` に届くこと、b の `message` の `post` が a の `getTimeline` で読めること) を足し、`pnpm exec vitest run test/src/client-core/terminal.spec.ts` で通ることを確かめる
- [ ] 3.3 CLAUDE.md の構成の説明に `workspace.ts` (開く関数・ハンドル・作る関数・導出の設定の定数)、`terminal.ts` (端末の層)、pluginManager の `findPlugin` を書き、
      `pnpm exec prettier --check CLAUDE.md` が通ることを確かめる

## 4. client-web の DI

- [ ] 4.1 test の package.json に `vue` (client-web と同じ範囲の版) と `@nomie/client-web` (`workspace:*`) を足し、`pnpm install` が通ることと、`test/src/client-web/` の空の spec の import が `pnpm run type-check` で解決することを確かめる
- [ ] 4.2 `client-web/src/workspace-context.ts` に design の「client-web」の `createWorkspaceContext` を置く。`test/src/client-web/workspace-context.spec.ts` に specs/ui-workspace-context の
      「識別子だけを部品の木で渡す」(2 つのシナリオ。`createSSRApp` と `renderToString`)、「識別子から端末の層のハンドルを引く」(3 つ。`effectScope` の中で)、
      「識別子を与えていない部品」(1 つ) のテストと、`useWorkspaceHandle` の戻り値の型のテストを足し、`pnpm exec vitest run test/src/client-web/workspace-context.spec.ts` で通ることを確かめる
- [ ] 4.3 `client-web/src/terminal.ts` (端末の層と `createWorkspaceContext` の組み立て、失敗の event のコンソールへの出力) を置き、`App.vue` と子の部品を design の「client-web」の動作確認に書き直し、
      `usable.ts`・`c2c-usable.ts`・`WorkspaceSession.vue`・`components/HelloWorld.vue` を除く。
      `pnpm --filter @nomie/client-web run build` (vue-tsc で `.vue` も型検査する) が通ることと、`nix develop --command node client-web/scripts/browser-console.ts --wait-for <動作確認の出力の文字列>` が終了コード 0 で終わることを確かめる
      (WebSocket の接続の失敗で終了コード 1 になる場合は、design の Risks のとおり中継サーバを立てて確かめる)。CLAUDE.md の client-web の説明を書き直す

## 5. 文書と全体の確認

- [ ] 5.1 `document/architecture.md` の「ワークスペースを開く関数とハンドル」(ハンドルの形・接続を待たずに開くこと・作る関数を分けたこと・状態を [3] の 4 で実装済み、永続化と起動時にすべて開くことと再接続は [4]) と
      「DI と Vue」(識別子だけを渡す口と、端末の層からハンドルを引く composable。状態を実装済み) を更新し、`pnpm exec prettier --check document/architecture.md` が通ることを確かめる
- [ ] 5.2 `document/backlog.md` の [3] の 4 の 1 を済みにし (change `workspace-handle` の要点を書く)、「client-web」の現状の説明 (`usable.ts`・`WorkspaceSession.vue`) を書き直し、
      [4] の「登録済みのワークスペースを起動時にすべて開く」に、開く関数の `storage` を識別子を受け取る形に広げることと `SqlStore` の close を足す。
      [3] の 4 の 2 (`ui-shell`) に、配っていない operation があるワークスペースを閉じるときに警告するか (design の Risks。[4] の永続化までの制約) を足す。
      `pnpm exec prettier --check document/backlog.md` が通ることを確かめる
- [ ] 5.3 リポジトリのルートで `pnpm run check` が終了コード 0 で終わることを確かめる

## Workflow follow-up

- 実装の確認のあと、`openspec-archive-change` で specs に反映し、コミットする (接頭辞は `[feat]`)
- 次の change は `ui-shell`
