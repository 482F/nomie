# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
依存を足すタスク (1.1・2.1) は、ナンさんの承認の後に行う。

## 1. 依存と前提の確認

- [ ] 1.0 作業コピーの `node_modules` と `client-web/dist-types` を消し、`pnpm install --frozen-lockfile` で入れ直す (試作で入れた依存の残りを消す)
- [ ] 1.1 client-web に `vue-router`、test に `happy-dom`・`@vue/test-utils`・`@vitejs/plugin-vue`、ルートに `vue-tsc` (client-web と同じ範囲) を足す。
      `tsconfig.base.json` に `verbatimModuleSyntax`・`erasableSyntaxOnly` を足す (「いちばん自信の無い点」)。
      確かめ: `pnpm install --frozen-lockfile` と `pnpm run type-check` が通ること、`pnpm why vue` で test・client-web・vue-router・@vue/test-utils の vue が 1 つの実体であること。
      client-core の module で、型だけの名前を `type` を付けずに import する行を一時的に書くと `pnpm run type-check` が落ちること
- [ ] 1.2 `test/src/client-web/shell/url.spec.ts` で、`shell/url.ts` の関数と router (memory history) の往復を確かめる (spec ui-shell の「符号化の往復」「scheme を落とす」と、「URL から登録を探す」のすべてのシナリオ)。
      happy-dom の hash history での往復は 3.3 の DOM のテストで確かめる

## 2. 型検査と DOM のテストの仕組み

- [ ] 2.1 ルートの `type-check` を `vue-tsc --build --force` にする。client-web の `tsconfig.workspace.json` を `tsconfig.lib.json` にし、`src/workspace` と `src/shell` の `.ts`・`.vue` を含める。exports に `./src/shell/*` を足す。
      `tsconfig.app.json` は `src/shell` も除く (Decision 7)。
      確かめ: `pnpm run type-check` が通り、`src/shell` の `.vue` に無いプロパティの参照を一時的に書くと落ちること (spec ui-shell の「テンプレートの型の誤り」)
- [ ] 2.2 `test/vitest.config.ts` に project `node` と `dom` を置き、`test/src/helper/host-worker.ts`・`test/src/helper/dom.ts` を置く。`helper/terminal.ts` の `serveSetup` に、渡した port をつなぐ口を足す (Decision 8)。
      `helper/dom.ts` はテストごとの Worker を `afterEach` で終える。project `node` の setup ファイルで、DOM の環境なら例外を投げる。
      lint: `*.dom.spec.ts` と `helper/dom.ts` の import を、それぞれの許す一覧 (Decision 8) で縛り、今の test の規則も並べ直す。`@vue/test-utils`・`happy-dom` をその外で禁じる。
      Worker の設定で、作る要求で接続を切るサーバを立てて URL を返せること。
      確かめ: `test/src/helper/dom.dom.spec.ts` で、Worker の本体の側につないだ画面の側で `open` した項目が `list` に出ること、`close`・`end` の指示で画面の側が閉じること。
      違反する import (`helper/terminal.ts`・`helper/convergence.ts`・`helper/sql-store.ts`・client-core の `workspace.ts`・`@pinipi/server`) を 1 つずつ一時的に書くと `pnpm run lint` が落ちること。
      node の project の spec に `// @vitest-environment happy-dom` を一時的に書くと `pnpm run test` が落ちること (spec ui-shell の「DOM のテストでない spec が DOM の環境で動く」) (spec ui-shell の「DOM のテストが同じプロセスの本体の側を使う」)。`pnpm run test` が node と dom の両方を動かすこと

## 3. 部品

- [ ] 3.1 `client-core/src/handle.ts` に handle の規則を移し、`uiCoreModules` に足す。`workspace-key.ts` に `isSameWorkspaceName` を足す。
      `workspace.ts` の `createWorkspaceOnServer` に上限時間を足し、握手の後に応答しないサーバを test の helper に足す (Decision 10)。
      確かめ: 既存の current-user のテストが通ること、`isSameWorkspaceName` のテスト (全角と半角、合わない名前)、spec workspace-handle の「応答しないサーバ」と「上限の後で接続が確立する」(直す前に終わらないことを確かめてから直す)
- [ ] 3.2 `client-web/src/workspace/` の `installTerminal` を `provideTerminal` にし、`useEntries`・`useHandleStatus` を足す。`test/src/helper/vue.ts` の `mountComponent` を `provideTerminal` で包む形にする (Decision 3・6)。
      `select({})` が開いた項目で公開面を返すことのテストを足す (Decision 2)。
      確かめ: spec ui-workspace のすべてのシナリオ (`use-workspace.spec.ts` を直し、`use-entries.spec.ts`・`use-handle-status.spec.ts` を足す。リスナの数は今の数え方)
- [ ] 3.3 `client-web/src/shell/` に `url.ts`・`router.ts`・`plugins.ts`・`ShellRoot.vue`・`ConnectedShell.vue`・`HomePage.vue`・`WorkspacePage.vue`・`WorkspaceHeader.vue`・`LoginDialog.vue`・`NotFoundPage.vue` を置く (Decision 1〜5)。
      `main.ts` はアプリをすぐ作り、`terminal.ts` の Promise を `ShellRoot` に渡す。`App.vue`・`TagSample.vue`・`sample.ts` を外す (Decision 9)。
      lint: `client-web/src` の `shell/url.ts`・`shell/router.ts` の外で `/w/` で始まる文字列 (script とテンプレートの式) と `RouterLink`・`router-link` の静的な `to` を禁じる (Decision 1)。
      確かめ (lint): spec ui-shell の「部品が URL を文字列で書く」の 2 つと、`:to="'/w/a'"`・`<router-link to="/w/a">` を一時的に書くと落ちること、
      `client-web/src` の部品で動的な `import()` を一時的に書くと今までどおり落ちること (同じ規則を置き換えていないこと)。
      確かめ: spec ui-shell の「URL の組み立てと解析」のうち DOM の 2 つ (「既定の画面に置き換える」「無い画面」) と、「端末の層につなぐ間と、つなげないときの表示」「一覧・開く・作る・外す」「ワークスペースの画面の外枠」「ログインのダイアログ」のすべてのシナリオを、`test/src/client-web/shell/*.dom.spec.ts` (hash history。中継サーバは 48706・48707) で確かめる。`pnpm --filter @nomie/client-web run build` が通ること
- [ ] 3.4 変異: 名前の正規化・名前だけで探す段・選ばせる判定・`replace` (push にする)・開いていない画面のフォームが移らないこと・空の名前の検査・作る要求の上限時間・外す確認・handle の検査・閉じたときの差し替え・`useEntries` と `useHandleStatus` のリスナを外すこと・ハンドルの付け替え、をそれぞれ外すとテストが落ちることを確かめて戻す。
      確かめ: 外したときに落ちたテストの名前をこのタスクの下に書く

## 4. ブラウザでの確認

- [ ] 4.1 `client-web/scripts/browser-check.ts` の「画面の側から使う」「ビルドした画面」を、中継サーバを立てて `#/` の開くフォームから開く形にし (spec web-host の 2 つのシナリオ)、
      シナリオ「画面から開く」(再読み込みと `%2F` を含む `<server>` の往復) を足す (Decision 9)。
      確かめ: `node client-web/scripts/browser-check.ts` がすべて通ること。`%2F` を含む `<server>` の URL が、再読み込みの後も同じ外枠を出すこと (「確かめていない前提」)

## 5. 仕上げ

- [ ] 5.1 `pnpm run check` が通ること。`pnpm run test` にかかる時間を測り、変異テストの 1 回の上限 (`test/src/script/mutate.ts` の 60 秒) に収まることを確かめて、結果をこのタスクの下に書く (収まらなければ止めて報告する)
- [ ] 5.2 `document/architecture.md` の「ルーティングと URL」(決めた細部) と「DI と Vue」(`provideTerminal`・つなぐ間の表示・DOM のテスト)、`document/backlog.md` の [3] の 4 (2 が済んだこと、
      `persist-client-web` から送られた 4 つを残すこと、形式の変化で消してやり直す口と、登録にプラグインの名前を足す口を足すこと、`createWorkspaceOnServer` の上限時間を決めたことと、握手の途中で止まったサーバの接続を終える口が pinipi に要ること)、`CLAUDE.md` の構成 (`src/shell/`、動作確認のページを外したこと) とテスト (`*.dom.spec.ts`・`helper/dom.ts`・`helper/host-worker.ts`・`vitest.config.ts`) を直す。
      確かめ: `grep -n "App.vue\|TagSample\|installTerminal\|tsconfig.workspace" CLAUDE.md document/*.md` が 0 件であること
- [ ] 5.3 `openspec validate ui-shell --strict` が通り、archive する
