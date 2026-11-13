# Tasks

## 1. テーブル名の持ち主と推移的な依存先

- [x] 1.1 `client-core/src/plugin-manager.ts` に design の 6 のテーブル名 → 持ち主の表 (`operations` はログ) を置き、`instantiate` と `loadIndex` のテーブルの `init()` の前に重なりを調べて、重なれば作らずに例外を投げる。
      `test/src/client-core/plugin-manager.spec.ts` に specs/plugin の「テーブル名の重なりの禁止」(4 つのシナリオ。重なったときは、重なったテーブルが作られていないことと `getPluginByName` が変わらないことも確かめる) のテストを足し、
      `pnpm exec vitest run test/src/client-core/plugin-manager.spec.ts` で通ることと、`pnpm run test` で既存のテストに重なりのエラーが出ないことを確かめる
- [x] 1.2 design の 6 の `getDependencies(name)` (自分と推移的な依存先の名前の集合) を pluginManager に足す。
      `plugin-manager.spec.ts` に、message が `message` と `tag`、label が `label` と `tag`、tag が `tag` だけ、A → B → C で A が 3 つすべてを返すこと、読み込んでいない名前 (索引の提供者の名前を含む) で `plugin '<name>' is not loaded` の例外になることのテストと、
      戻り値の型 (`assertIsNotAny(...).is<ReadonlySet<string>>()`) のテストを足して通す

## 2. 読み取りの範囲の検査

- [x] 2.1 `client-core/src/plugin/store.ts` に design の 5 の、文の読むテーブルを `EXPLAIN` と `sqlite_schema` で求める部品と、`createReadStore` が範囲と比べる処理を受け取る口を足す (受け取らなければ今と同じ)。
      `test/src/client-core/plugin/store.spec.ts` に、生 SQL の JOIN・サブクエリ・`WITH`・索引を通した読み取り、`select` の断片の中のサブクエリでそれぞれ元のテーブルが求まること、
      テーブルを読まない文 (`SELECT 1`) が空になること、同じ文の 2 回目も比べる処理が呼ばれること、範囲の外なら文を実行せずに例外になることのテストを足し、`pnpm exec vitest run test/src/client-core/plugin/store.spec.ts` で通ることを確かめる
- [x] 2.2 `client-core/src/plugin/definer/index.ts` の `createConsume` に allow の評価の前後を知らせる口を足し、`plugin-manager.ts` の `instantiate` で `restricted` の印 (consume の中の allow・consumer・`can` の中の allow) を立てる。
      `initPluginManager` に `{ checkReadScope?: boolean }` を足し、プラグイン (印の有無で 2 つの範囲) と索引の提供者の範囲 (design の 5) とエラーのメッセージ (design の 5 の例の形) を作って、読む側の store に渡す。
      `test/src/helper/client-core.ts` の `setupPlugins` と `test/src/helper/c2c.ts` の端末で `checkReadScope: true` を渡す。
      `test/src/client-core/plugin-manager.spec.ts` に specs/plugin-read-scope の「検査の有効化」(2 つのシナリオ)、「core・query・operation の関数が読めるテーブル」(4 つ)、「consume と allow が読めるテーブル」(4 つ)、
      「索引の提供者の query が読めるテーブル」(2 つ)、「プラグインの文脈から読めないテーブル」(2 つ)、「調べる文」(3 つ)、「違反のエラー」(1 つ) のテストを足す
      (テスト用のプラグインはその spec の中で定義する。受信の broken は `pluginRuntime.applyReceived` で確かめる)。
      `pnpm exec vitest run test/src/client-core/plugin-manager.spec.ts` で通ることと、`pnpm run test` で既存のテストが検査を有効にしたまま通ることを確かめる (落ちたら、範囲の外を読む箇所を直す)
- [x] 2.3 specs/plugin の「リポジトリの読む側」の scenario「依存先のテーブルを読む」が `test/src/client-core/plugin/definer.spec.ts` の既存のテスト (note の core から tag を読む) で確かめられていることを見て、テストの名前を scenario に合わせる。
      `pnpm exec vitest run test/src/client-core/plugin/definer.spec.ts` で通ることを確かめる
- [x] 2.4 `client-web/src/usable.ts` の `.init(initPluginManager)` に `{ checkReadScope: import.meta.env.DEV }` を渡す。
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わることを確かめる
- [x] 2.5 `document/architecture.md` の「変更の通知」の漏れの検出の項を、`EXPLAIN` による検査・文脈ごとの範囲・テーブル名の一意性 (接頭辞は付けない。P2 を考え直す条件) とその理由に書き換え、
      `document/backlog.md` の [2] の末尾の authorizer の項を「authorizer を前提にした話で、`EXPLAIN` の形では接頭辞は要らない (change `change-notification` で決めた)」に書き換える。
      CLAUDE.md の構成の説明に、pluginManager のテーブル名の持ち主・`getDependencies`・`checkReadScope` と、helper が検査を有効にすることを書く。`pnpm exec prettier --check` で変更した Markdown を確かめる
- [x] 2.6 specs/convergence-test の「プラグインごとの replay」の scenario「consume で他のプラグインのテーブルを読む」に合わせて、
      `test/src/helper/convergence.spec.ts` の smuggling のテストを、`checkConvergence` が読む範囲の検査のエラーで reject することを確かめる形に直す。
      `document/architecture.md` の「プラグインの 3 つの面」の、持ち出しと生の SQL の誤用の見つけ方の記述を直す

## 3. 読み取りの直列化

- [x] 3.1 `client-core/src/plugin-runtime.ts` の `expose` で、公開面の core を design の 1 の形で `exclusive` に包み、operator が operation の関数の呼び出しから `exclusive` の中で行うように `operate` を直す。
      `client-core/src/plugin/type.ts` の `ExposedFace` の `core` を、戻り値を `Promise<Awaited<R>>` にした型にする。
      `test/src/client-core/plugin-runtime.spec.ts` に specs/plugin の「公開面の読み取りの直列化」(5 つのシナリオ。consume の中で外から与えた Promise を待つテスト用のプラグインは spec の中で定義する) のテストを足し、
      型のシナリオは、同期の core の関数を持つプラグインで `assertIsNotAny(...).is<Promise<...>>()` と、戻り値を同期の値として扱うと型エラーになることの `@ts-expect-error` で確かめる。
      `pnpm exec vitest run test/src/client-core/plugin-runtime.spec.ts` と `pnpm run type-check` が通ることを確かめる (既存の呼び出しに型エラーが出たら直す)

## 4. 変化の知らせ

- [x] 4.1 `plugin-runtime.ts` に design の 2 の `changed` の event を足す (operate・`applyReceived`・`retryUnapplied` の区間ごとに集めて、`exclusive` の決着の後に出す)。
      `plugin-runtime.spec.ts` に specs/change-notification の「変化の知らせ」(6 つのシナリオ。受信は既存の中継サーバのテストか `applyReceived` に付帯情報を付けた operation を渡す形で、message の waiting は builtin の message と tag で作る) と
      「変化の無い呼び出しは知らせない」(3 つ) のテストと、event の `detail` の型 (`assertIsNotAny(...).is<{ plugins: string[] }>()`) のテストを足し、
      `pnpm exec vitest run test/src/client-core/plugin-runtime.spec.ts` で通ることを確かめる
- [x] 4.2 `document/architecture.md` の「変更の通知」に `changed` の単位と中身 (区間ごと、プラグインの名前、提供者を載せない、`applied` を残す理由) を、
      「通知は consume の外で決める」に作り直しの後の `changed` (同じ形で 1 回、`reason` は足さない。[4] で守る) を書き、`document/backlog.md` の [4] の「テーブルの作り直し」の項に同じことを足す。
      `pnpm exec prettier --check` で変更した Markdown を確かめる

## 5. 読む関数の取り直し

- [x] 5.1 `plugin-runtime.ts` に design の 3 と 4 の `watch(plugins, fn, { next, error })` を足す (追跡用の面、依存は 1.2 の `getDependencies`、状態の進み方、止める関数)。追跡用の面の型は `plugin/type.ts` に置く。
      `test/src/client-core/plugin-runtime.watch.spec.ts` を作り、specs/change-notification の「読む関数の取り直し」(3 つのシナリオ) と「取り直しの依存」(5 つ) のテストを、ビルトインのプラグイン (message・tag・user) で書く。
      `pnpm exec vitest run test/src/client-core/plugin-runtime.watch.spec.ts` で通ることを確かめる
- [x] 5.2 `plugin-runtime.watch.spec.ts` に specs/change-notification の「実行中の変化」(2 つのシナリオ)、「取り直しの例外」(1 つ)、「取り直しを止める」(2 つ。止めた後に `changed` のリスナが残っていないことは、止めた後の `changed` で読む関数が呼ばれないことで確かめる)、
      「追跡用の面を使える間」(1 つ) のテストと、`next` が投げても次の変化で `next` が呼ばれること (`queueMicrotask` を spy して投げ直した例外を受け取る) のテストを足して通す
- [x] 5.3 `document/architecture.md` の「変更の通知」に `watch` の形 (追跡用の面・依存・実行中の変化を捨てる・`can` と `operator` を載せない理由・[4] のハンドルに束ねる想定) と、読み取りの直列化 (案 A、案 B を足す条件) を書き、状態を「client-core の部分は実装済み (change `change-notification`)」に更新する。
      CLAUDE.md の `plugin-runtime.ts` の説明に、公開面の core の直列化・`changed`・`watch` を書く。`pnpm exec prettier --check` で変更した Markdown を確かめる

## 6. 仕上げ

- [x] 6.1 `document/backlog.md` の [3] の 3 を済みにし (change `change-notification` の要点)、[3] の 4 に残すもの (Vue の composable、timeline の新着と検索の「新しい結果 N 件」の見せ方、実行中の変化を捨て続ける場合の手当て) を書く。
      `pnpm exec prettier --check` で変更した Markdown を確かめる
- [x] 6.2 リポジトリのルートで `pnpm run check` が終了コード 0 で終わることと、変更したファイルだけを `pnpm exec prettier --check <path>` で確かめる

## Workflow follow-up

- ユーザーの確認の後に `openspec-archive-change` で specs に反映し、コミットする (接頭辞は `[feat]`。archive は `[doc]`)
