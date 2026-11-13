# Tasks

## 1. ログイン中のユーザの部品

- [x] 1.1 `client-core/src/current-user.ts` に design の 1 の `handlePattern`・`isValidHandle`・`currentUserI`・`initCurrentUser` を置く。
      `test/src/client-core/current-user.spec.ts` に specs/current-user の「handle の規則」(2 つのシナリオ)、「ログイン中のユーザの取得と設定」(スコープごとの値を除く 3 つ)、「規則に合わない handle の拒否」(2 つ)、「ログイン中のユーザの変化の event」(3 つ) のテストと、
      `get()` の戻り値の型 (`assertIsNotAny(...).is<string | null>()`) と `set` に数値を渡すと型エラーになることの `@ts-expect-error` のテストを足し、`pnpm exec vitest run test/src/client-core/current-user.spec.ts` で通ることを確かめる
- [x] 1.2 operationLog と pluginRuntime を design の 2 の形で部品に依存させ (operationLog の引数 `currentUser` とメソッド `currentUser()` を除く)、test の helper (`setupPlugins`、c2c の端末、収束のテストの `setUser`) と既存の spec を design の 8 の形に直す。
      `operation-log.spec.ts` に specs/operation-log の「手元で生成した operation のユーザ」(3 つのシナリオ) のテストを、`current-user.spec.ts` に「スコープごとに別の値」(`setupPlugins` を 2 回) のテストを、
      `plugin-runtime.spec.ts` に specs/current-user の「切り替えたあとの判定」のテストを置く (既存の `setupItemPlugins` の `setUser` のテストを部品の `set` に直したもので足りれば、それでよい)。
      `pnpm run type-check` と `pnpm run test` が通ることを確かめる (user プラグインはまだ無い)
- [x] 1.3 `client-web/src/usable.ts` の DI の組み立てに `.init(initCurrentUser)` を `initOperationLog` の前に足す (初期値は null。画面は変えない)。
      CLAUDE.md の構成の説明に `current-user.ts` (部品と handle の規則) と、helper の `user` オプションと返す `currentUser` を書き、`document/architecture.md` の全体像の依存 (operationLog と pluginRuntime → currentUser) を更新する。
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わることを確かめる

## 2. user プラグインのテーブルと登録

- [x] 2.1 `client-core/src/plugin/builtin/user/table.ts` に design の 3 の `users` テーブルと行の型を置き、`client-core/src/plugin/builtin/user/index.ts` に `userPluginDef` の骨組み (schema に `register` / `rename` の版 1 の body、consumer と operation) を置いて、
      `plugin/builtin/index.ts` の `builtinPluginDefs` に載せる。`test/src/client-core/plugin/builtin/index.spec.ts` の一覧の期待に `user` を足し、`pnpm exec vitest run test/src/client-core/plugin/builtin/index.spec.ts` で通ることを確かめる
- [x] 2.2 `UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/user/format.json` を作る (fixture は 5.1 で作るので、ここでは fixture が無いことによる収束のテストの失敗と `fixture/index.ts` の型エラーだけが残る)。
      `test/src/client-core/plugin/builtin/format-lock.spec.ts` に specs/builtin-user の「user の形式の固定ファイル」のテスト (`register` / `rename` の版 1 と、`users` のテーブル定義があり、`handle` が主キーで、`renamed_name`・`rename_lamport`・`rename_operation_id` が nullable) を足し、
      更新なしの `pnpm exec vitest run test/src/client-core/plugin/builtin/format-lock.spec.ts` で通ることを確かめる
- [x] 2.3 `register` の operation と consumer (design の 4 の先勝ち) と、core の `getUser` / `getUsers` (design の 6) を書く。
      `test/src/client-core/plugin/builtin/user.spec.ts` に specs/builtin-user の「登録の operation」(2 つのシナリオ)、「登録の consume と先勝ち」(3 つ。並行な登録と届く順は、付帯情報を付けた operation を作る helper と `pluginRuntime.applyReceived` で受信させる。`message.spec.ts` と同じ形)、
      「ユーザの読み取り」(2 つ) のテストと、`getUser` の戻り値の型 (`assertIsNotAny(...).is<UserView | undefined>()`) と `register` の `displayName` に数値を渡すと型エラーになることの `@ts-expect-error` のテストを足す。
      あわせて、同じ `register` を 2 度 consume しても (`retryUnapplied` で再試行しても) 行が変わらないことを確かめ、`pnpm exec vitest run test/src/client-core/plugin/builtin/user.spec.ts` で通ることを確かめる

## 3. 表示名の変更と許可

- [x] 3.1 `rename` の operation と consumer (design の 4 の後勝ち。`register` に勝つ) を書く。
      `user.spec.ts` に specs/builtin-user の「表示名の変更」(3 つのシナリオ。後の `register` は、変更より (`lamport`, `id`) が後の operation を受信させる) のテストと、同じ `rename` を 2 度 consume しても行が変わらないテストを足して通す
- [x] 3.2 `register` と `rename` の allow を design の 5 の形で書く。
      `user.spec.ts` に specs/builtin-user の「本人だけの許可」(5 つのシナリオ。受信は状態が `ignored`、手元は `NotAllowedError`) と「登録より先に届いた変更」(2 つ。`waiting` から `applied`、未登録の `can.rename` は偽) のテストを足し、
      他人の `rename` が `register` の前に届いても waiting にならず `ignored` になることを確かめて通す

## 4. ログイン

- [x] 4.1 `client-core/src/plugin/builtin/user/login.ts` に design の 7 の `login` を書く。
      `user.spec.ts` に specs/builtin-user の「ログイン」(4 つのシナリオ。登録の失敗は `operator.register` が reject する公開面を渡し、`changed` の event が handle へ・前の値への順に 2 回届くことも確かめる) のテストと、
      戻り値の型 (`assertIsNotAny(...).is<{ registered: boolean }>()`) のテストを足して通す

## 5. 収束のテストと文書

- [x] 5.1 `test/src/client-core/plugin/builtin/fixture/user.ts` に design の 9 の fixture を書いて `fixture/index.ts` に載せ、`UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/user/convergence.json` を作る。
      `test/src/client-core/plugin/builtin/convergence.spec.ts` に specs/builtin-user の「user の収束のテスト」のテスト (固定ファイルが `register`・`rename` の operation と `users` の行を持ち、`alice` の表示名が後の方の `rename` の表示名) を足し、
      更新なしの `pnpm run test` で収束のテストが通ることを確かめる。逆順で `rename` が waiting から applied になることは、fixture の検査の違反が無いことと、`CONVERGENCE_ROUNDS=20 pnpm exec vitest run test/src/client-core/plugin/builtin/convergence.spec.ts` が通ることで確かめる
- [x] 5.2 `document/architecture.md` の「ユーザとログイン」を書き直す (「パスワードの検証は表面上でよい」をやめ、自己申告だけでユーザごとのパスワードを持たないことと理由、同じ handle の併合、handle の規則と理由、`register` / `rename` の先勝ちと後勝ちと理由、
      ログイン中のユーザの部品とログインの関数、状態を実装済みに)。「利用者とワークスペース」の状態 (一覧とログインは実装済み、永続化は [4])、「端末固有の情報をワークスペース DB に持たない」の userId の記述 (部品に初期値を渡す形) を更新する。
      `document/backlog.md` の [3] の 2 を済みにし (change `builtin-user` の中身を 1 行で)、範囲外にした退会を残す場所 (「他のビルトインプラグイン」など) に書く。CLAUDE.md の構成の説明 (ビルトインプラグインの一覧、`openspec/specs/` の一覧に current-user と builtin-user) を更新する。
      `grep -n 'ユーザ\|user\|ログイン' document/backlog.md document/architecture.md CLAUDE.md` で古い記述 (`currentUser` 関数の引数、一覧とログインが未実装) が残っていないことを確かめる

## 6. 全体の確認

- [x] 6.1 `pnpm run check` が通ることを確かめ (type-check は `pnpm exec tsc --build --force` でも確かめる)、変更したファイルを `pnpm exec prettier --check` で確かめる。
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わる (user を読み込んでも client-web が動く) ことを確かめる

## Workflow follow-up

- ユーザーの確認のあとで `openspec-archive-change` で specs に反映し (新しくできた spec は `prettier --write`)、コミットする。nomie.dev のサブモジュールの参照も更新する
- operation-log の spec のシナリオ「user の関数を渡さない」は、MODIFIED ではシナリオを消せないので名前を残した。archive のあとで「ログインしていない」に直すかをユーザーに確かめる
- 3 つ目の change (変更の通知と、それによる取り直し) を explore から始める
