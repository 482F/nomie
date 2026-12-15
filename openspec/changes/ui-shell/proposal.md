# Proposal

## Why

画面の土台 (backlog の [3] の 4) の 2 つ目。今の client-web は動作確認のページ (見本のワークスペースを固定で開き、tag の operator を呼んでコンソールに出す) しか無く、
使う人がワークスペースを開く・作る・選ぶ手段が無い。次の `message-timeline` (timeline の画面と投稿欄) は、route から今のワークスペースが決まり、外枠にログインがあることの上に乗る。
architecture.md の「ルーティングと URL」と backlog の「決めた未決事項 (2026-11-14)」で決めた形 (hash history、`#/w/<server>/<ws>/<UI プラグイン>/<画面>`、ログインは外枠のダイアログ) を作る。

同じ項目に、`.vue` の型検査を `check` に入れることと、DOM の描画と入力を試すテストの仕組みがある (今の `check` の型検査は `.vue` を読まず、部品のテストは DOM を描かない)。

## What Changes

- client-web に vue-router (hash history) を入れ、route を次の形にする:
  - `#/`: 端末の層の一覧 (開いた項目と開けなかった項目)、ワークスペースを開くフォーム、サーバに新しく作って開くフォーム、項目を外す操作 (確かめてから)
  - `#/w/<server>/<ws>`: 既定の画面 (`message/timeline?q=@type:messages`) に置き換える
  - `#/w/<server>/<ws>/<UI プラグイン>/<画面>`: URL のサーバと名前で一覧から項目を探し (サーバと名前 → 名前だけ → 複数なら選ばせる)、見つかれば識別子を provide してワークスペースの外枠 (名前・接続の状態・ログイン) を出す。
    見つからなければ「開いていない」と、URL のサーバと名前を入れた開くフォームを出す。画面の本体 (UI プラグインの画面) はまだ無いので、どの画面も「この画面はありません」
  - それ以外: 「この画面はありません」
- URL の組み立てと突き合わせを純粋な関数にする (`<server>` は接続の設定の URL から scheme を落とした文字列)。
- ログインのダイアログを、ワークスペースの外枠に置く (route にしない)。handle の規則は入力の時点で画面が検査する。
- アプリを先に描き、端末の層につなぐ途中・つなぐ処理の失敗・閉じた (後から開いたタブに引き継がれた) を外枠が出す。つないだ端末の層は、外枠の部品が子の木に provide する
  (`installTerminal(app, …)` を部品の `provideTerminal(…)` に替える)。
- 部品が使う口に、端末の層の一覧を Vue の状態で得る `useEntries()` と、ハンドルのログイン中のユーザと接続の状態を Vue の状態で得る `useHandleStatus(handle)` を足す。
- handle の規則 (`handlePattern`・`isValidHandle`・`assertValidUser`) を、本体の部品 (`current-user.ts`) から画面も使える module (`client-core/src/handle.ts`) に移す。
- 動作確認のページ (`App.vue`・`TagSample.vue`・`sample.ts`) を外す。ブラウザでの確認 (`browser-check.ts`) は、画面から開く経路に替える。
- `.vue` の型検査: リポジトリの `type-check` を `vue-tsc --build --force` にする。
- DOM のテストの仕組み: test の vitest を 2 つの project に分け、`*.dom.spec.ts` を happy-dom の環境で動かし、@vue/test-utils で部品を mount する。
  端末の層の本体の側は Node の `worker_threads` の Worker に置き、MessagePort の向こうから画面の側でつなぐ (happy-dom が差し替える大域から本体の側を分ける)。

backlog の未決事項のうち、この change で決めること:

- URL の `<server>` の符号化: 接続の設定の URL から scheme (`ws://`・`wss://` など) を落とした文字列を、1 つの区間に符号化する (vue-router の params の符号化)。
  開いていないワークスペースの開くフォームは、scheme を `wss://` で補う (使う人が直せる)
- DOM のテストで本体の側を分ける形: 本体の側を `worker_threads` の Worker に置く
- 端末の層をアプリに渡す口の置き場所: 外枠の部品が、つないだ後で子の木に provide する (`ui-workspace` の Decision 1 の「考え直す条件」)
- `#/w/<server>/<ws>` の既定の画面は、決めたとおり `message/timeline?q=@type:messages`。その画面は `message-timeline` で作るので、この change の間は「この画面はありません」になる
- 項目を外す操作は `#/` に置き、確かめてから呼ぶ (backlog の [4] の「登録を外す画面」)

`persist-client-web` から「画面と一緒に作る change」に送った 5 つのうち、この change で扱うのは「端末 DB の形式が変わった」ことを外枠に出すことだけ (やり直す口は作らない)。
残りの 4 つ (接続の設定を入れ直す口、端末 DB を失ったことの検出、起動時の再試行で broken になったこと、保存の失敗の知らせ) は本体の側の口が要るので、backlog に残す。

## Capabilities

### New Capabilities

- `ui-shell`: client-web の外枠。route と URL、ワークスペースの一覧・開く・作る・外す、開いていないワークスペースの画面、ログインのダイアログ、端末の層につなぐ途中と失敗の表示

### Modified Capabilities

- `ui-workspace`: 端末の層を渡す口を、アプリの `installTerminal` から部品の `provideTerminal` に替える。`useEntries` と `useHandleStatus` を足す
- `workspace-handle`: サーバにワークスペースを作る要求に上限時間 (既定 30 秒) を置き、過ぎたら「結果が分からない」で失敗する (確立した接続は終える)
- `web-host`: ブラウザでの確認 (画面の側から使う・ビルドした画面) を、operator を呼ぶ形から、`#/` の開くフォームから開いて外枠が接続済みになる形に替える

## Impact

- コード: `client-web/src/shell/` (新規)、`client-web/src/workspace/` (渡す口の置き換えと composable の追加)、`client-web/src/main.ts`、
  `client-web/src/App.vue`・`TagSample.vue`・`sample.ts` (外す)、`client-core/src/handle.ts` (新規。`current-user.ts` から移す)、`client-core/src/workspace.ts` (作る要求の上限時間)
- 依存: client-web に `vue-router`。test に `happy-dom`・`@vue/test-utils`・`@vitejs/plugin-vue`。リポジトリのルートに `vue-tsc` (client-web と同じ範囲)
- 型検査: ルートの `type-check` を `vue-tsc --build --force` に。`tsconfig.base.json` に `verbatimModuleSyntax`・`erasableSyntaxOnly` を足す。client-web の `tsconfig.workspace.json` を `tsconfig.lib.json` にし、`src/shell` と `.vue` を含めて宣言ファイルを出す
- テスト: test に `vitest.config.ts` (2 つの project)、`test/src/helper/host-worker.ts` (Worker の入口)・`test/src/helper/dom.ts`、`test/src/client-web/shell/`
- lint: `*.dom.spec.ts` と DOM の helper の import を許可の一覧で縛る (test の helper は `helper/dom.ts` だけ)。部品が URL を文字列で書くことを禁じる。画面の側が使える client-core の module に `handle.ts` を足す
- ブラウザでの確認: `client-web/scripts/browser-check.ts` の、動作確認のページに頼るシナリオ 2 つ
- 保存するデータ・operation・端末の間の通信・境のメッセージの形式: 変わらない。URL の形は、共有した URL に残る (「ユーザーが判断する点」の 1)
- 文書: `document/architecture.md` の「ルーティングと URL」「DI と Vue」、`document/backlog.md` の [3] の 4 と [4]・client-web の節、`CLAUDE.md` の構成・開発環境・テストの節
