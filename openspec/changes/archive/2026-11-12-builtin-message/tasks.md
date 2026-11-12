# Tasks

## 1. テーブルと一覧への登録

- [x] 1.1 `client-core/src/plugin/builtin/message/table.ts` に design の 1 の 3 つのテーブル (`messages`、`messageVersions`、`messageVersionBases` (主キー (`messageId`, `baseId`, `versionId`))) と行の型を置き、
      `client-core/src/plugin/builtin/message/index.ts` に、tag に依存し searchable を宣言する `messagePluginDef` の骨組み (schema に `post` / `edit` / `delete` の版 1 の body、consumer と operation) を置いて、`plugin/builtin/index.ts` の `builtinPluginDefs` に載せる。
      `test/src/client-core/plugin/builtin/index.spec.ts` の一覧の期待に `message` を足し、`pnpm exec vitest run test/src/client-core/plugin/builtin/index.spec.ts` で通ることを確かめる
- [x] 1.2 `UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/message/format.json` を作る (収束の固定ファイルは 4.1 で作るので、ここでは fixture が無いことによる収束のテストの失敗だけが残る)。
      `test/src/client-core/plugin/builtin/format-lock.spec.ts` に specs/builtin-message の「message の形式の固定ファイル」のテスト (`post` / `edit` / `delete` の版 1 と、`messages` `message_versions` `message_version_bases` のテーブル定義があり、`message_version_bases.base_id` の `references` が null) を足し、更新なしの `pnpm exec vitest run test/src/client-core/plugin/builtin/format-lock.spec.ts` で通ることを確かめる

## 2. 投稿と編集

- [x] 2.1 repository・consumer・operation の `post` を design の 4 と 5 の形で書き、core の `getMessage` を design の 6 の組み立て (heads と版の数をまとめて読む) で書く。
      `test/src/client-core/plugin/builtin/message.spec.ts` に specs/builtin-message の「投稿の operation」(3 つのシナリオ。手元に無いタグでは `operations` と `messages` が空) と「投稿の consume」(3 つのシナリオ) のテスト、`getMessage` の戻り値の型 (`assertIsNotAny`) と `post` の `tagIds` にただの `string` の配列を渡すと型エラーになることの `@ts-expect-error` のテストを足して、`pnpm exec vitest run test/src/client-core/plugin/builtin/message.spec.ts` で通ることを確かめる
- [x] 2.2 `edit` の operation (bases の検査)・consumer と heads・表示する版の計算を design の 3〜5 の形で書き、core の `getVersions` を足す。
      `message.spec.ts` に「編集の operation」(3 つのシナリオ)、「版と heads」(4 つのシナリオ。並行な編集と先に届いた編集は、付帯情報を付けた operation を作る helper (`test/src/client-core/plugin-runtime.spec.ts` の `remoteItemOperation` と同じ形) と `pluginRuntime.applyReceived` で受信させる)、「版の一覧」のテストを足して通す。
      あわせて、同じ `edit` を 2 度 consume しても (`retryUnapplied` で再試行しても) 版と bases の行が変わらないことを確かめる
- [x] 2.3 (実装のあとの確認で追加) heads が 0 件の message で throw せず、版のうち (`lamport`, `id`) が最も後の版を heads とみなす (design の 3)。
      `message.spec.ts` に「bases が循環した編集」のテスト (自分の id と `post` の版を bases に持つ `edit` を受信し、`getMessage` と `getTimeline` がその版を返し、その heads を bases にした `edit` で heads が元に戻る) を足して通す

## 3. 許可・削除・timeline

- [x] 3.1 `edit` と `delete` の allow を design の 5 の形 (投稿者が無ければ `WaitingError`、あれば `author === user`) で書く。
      `message.spec.ts` に「編集と削除の許可」(4 つのシナリオ。他のユーザの受信は状態が `ignored`、投稿より先の受信は `waiting` から `applied`。`can` は `setupPlugins` の `currentUser` を切り替えて確かめる) と、投稿者が null の message を user が null の `edit` で編集できるテストを足して通す
- [x] 3.2 `delete` の operation と consumer (削除済みにして searchable から外す) を書く。
      `message.spec.ts` に「論理削除」(2 つのシナリオ。並行な削除と編集は受信で確かめる) と、削除済みの message への `edit` で版が増え削除済みのまま、のテストを足して通す
- [x] 3.3 core の `getTimeline` を design の 6 の形 (`before` / `after` / どちらも無し。返す順は古い順) で書く。
      `message.spec.ts` に「timeline の読み取り」(3 つのシナリオ。作成時刻は `vi.setSystemTime` で変える) と、`before` と `after` を両方渡すと型エラーになることの `@ts-expect-error` のテストを足して通す

## 4. 収束のテスト

- [x] 4.1 `test/src/client-core/plugin/builtin/fixture/message.ts` に design の 7 の fixture を書いて `fixture/index.ts` に載せ、`UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/message/convergence.json` を作る。
      `test/src/client-core/plugin/builtin/convergence.spec.ts` に specs/builtin-message の「message の収束のテスト」のテスト (固定ファイルが `post`・`edit`・`delete` の operation と `messages`・`message_versions`・`message_version_bases` の行、`searchable_records` のうち元が message の行を持つ) を足し、
      更新なしの `pnpm run test` で収束のテストが通ることを確かめる。逆順で `edit` と `delete` が waiting から applied になることは、fixture の検査の違反が無いことと、`CONVERGENCE_ROUNDS=20 pnpm exec vitest run test/src/client-core/plugin/builtin/convergence.spec.ts` が通ることで確かめる

## 5. 仕上げ

- [x] 5.1 `document/backlog.md` の [3] を、5 つの change に分けたこと (順と中身) と、決めた未決事項 (user の既定は null、ユーザ ID は handle で確定、他人の message の編集と削除は投稿者だけ、削除は取り消しの無い論理削除) を反映した形に書き直し、1 つ目 (`builtin-message`) を済みにする。
      `document/architecture.md` の「ユーザとログイン」(user の既定が null で確定、handle で確定)、「許可と表示の判定を分ける」(message での使い方)、「削除は論理削除のみ」「競合の解決はプラグインごとに決める」「note の版」(版と heads は実装済み、画面は 5 の change) の状態を更新する。
      CLAUDE.md の構成の説明 (ビルトインプラグインの一覧、`openspec/specs/` の一覧) に message を足す。`grep -rn 'message' document/backlog.md document/architecture.md CLAUDE.md` で古い記述が残っていないことを確かめる
- [x] 5.2 `pnpm run check` が通ることを確かめ (type-check は `pnpm exec tsc --build --force` でも確かめる)、変更したファイルを `pnpm exec prettier --check` で確かめる。
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わる (message を読み込んでも client-web が動く) ことを確かめる

## Workflow follow-up

- ユーザーの確認のあとで `openspec-archive-change` で specs に反映し (新しくできた spec は `prettier --write`)、コミットする。nomie.dev のサブモジュールの参照も更新する
- 2 つ目の change (user の一覧とログイン) を explore から始める
