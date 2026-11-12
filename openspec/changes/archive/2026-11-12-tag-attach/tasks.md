# Tasks

## 1. tsutil の作成時の主キーの指定

- [x] 1.1 tsutil の `src/sql-store/interface.ts` の `createTableDef` に第 3 引数 `opt.primaryKey` を足し (design の 7)、`setPrimaryKey` を消す。
      主キーに `'id'` が無く `id` も定義しない表は `id` 列を持たず (型でも)、`init()` は最大の `id` を読まず、`createNewId` は型で `never`・実行時にエラーにする。
      `setPrimaryKey` のテスト (`src/sql-store/interface.spec.ts` の「id だけの指定は既定と同じ直列化」「複合主キー」、`src/sql-store/node-sqlite.spec.ts` の `composite primary key`) を `primaryKey` に移し、
      「`id` の無い表の DDL・`saveAll` の upsert・`select`」「`id` の無い表の列と行の型 (`columns.id` が `@ts-expect-error`)」「`createNewId` が型エラーで実行時もエラー」「列に無い名前と `notNull` でない列が型エラーで実行時もエラー」のテストを足す。
      tsutil で `pnpm run check` が通り、`grep -rn setPrimaryKey src` が何も出さないことを確かめる
- [x] 1.2 nomie の `client-core/src/plugin/definer/define-index.ts` の `createIndexTableDef` を `{ primaryKey: ['source', 'id'] }` に移す。
      nomie の `pnpm run test` で、`test/src/client-core/plugin/definer.spec.ts` の「提供者のテーブルの列と主キー」と、format-lock の searchable の固定ファイルが変わらずに通ることを確かめる。
      pinipi で `pnpm run check` が通ることを確かめる

## 2. テーブルと operation

- [x] 2.1 `client-core/src/plugin/builtin/tag/table.ts` の `tagsRecords` を design の 2 の形にする (`id` 列を持たず、`attached`・`lamport`・`operationId` を足し、`{ primaryKey: ['recordId', 'tagId'] }`)。
      `client-core/src/plugin/builtin/tag/index.ts` の schema に `attach` / `detach` (版 1、body `{ tagId: ref(tags.id), recordId: string() }`) と、operation の `attach(tagId, recordId)` / `detach(tagId, recordId)` を足す。
      `test/src/client-core/plugin/builtin/tag.spec.ts` に specs/builtin-tag の「生成される operation」(attach と detach) のテストと、`tagId` にただの `string` を渡すと型エラーになることの `@ts-expect-error` のテストを足し、`pnpm exec vitest run test/src/client-core/plugin/builtin/tag.spec.ts` で通ることを確かめる
- [x] 2.2 `UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/tag/format.json` に `attach` / `detach` の版 1 を足し、`tag_records` のテーブル定義を上書きする。
      `test/src/client-core/plugin/builtin/format-lock.spec.ts` の「tag の固定ファイル」のテストを、body が `attach` / `detach` / `saveTag` の版 1 で、`tag_records` に `id` 列が無く、主キーの列が `record_id` と `tag_id` であることに合わせ、
      更新なしの `pnpm run test` で format-lock のテストが通ることを確かめる (`record_id` の `references` が null のテストも通ったまま)

## 3. consume

- [x] 3.1 repository に読む関数 `fetchTagById` / `fetchTagRecord` / `fetchTagsByRecordId` (付いている行だけを `tags` と結合し、名前の順) と、書く関数 `saveTagRecord` を足す。
      consumer の `attach` / `detach` を design の 3 の形 (タグが無ければ `WaitingError`、`compareOperations` で後のときだけ upsert) で書き、core に `getTagsByRecordId(recordId)` を足す。
      `tag.spec.ts` に specs/builtin-tag の「付けて外す」「存在しない record」「複数のタグ」「手元の無いタグ」(reject し、`operations` と `tagRecords` が空) のテストと、`getTagsByRecordId` の戻り値の型 (`assertIsNotAny`) のテストを足して通す
- [x] 3.2 受信の順の振る舞いを `tag.spec.ts` で確かめる。付帯情報を付けた tag の operation を作る helper (`test/src/client-core/plugin-runtime.spec.ts` の `remoteItemOperation` と同じ形) を tag.spec.ts に置き、`pluginRuntime.applyReceived` で受信させて、
      specs/builtin-tag の「遅れて届いた古い operation」(両方の状態が applied)、「付いていない組の detach」、「タグより先に届いた attach」(先に waiting、`saveTag` の受信のあとで applied)、
      「届く順によらない収束」(`setupPlugins` で 2 つの端末を作り、同じ組の attach / detach の集まりを別々の順で受信させて `tagRecords` の全行が同じ) のテストを足して通す。
      あわせて、同じ operation の再試行で行が変わらないこと (冪等性) を確かめる

## 4. 検索条件

- [x] 4.1 `query.hasTag` の条件を design の 5 の形 (`tagRecords.tagId` の `in` と `tagRecords.attached` の `equal true` の and) にする。
      `tag.spec.ts` に specs/builtin-tag の「条件の形」のテスト (タグを作って `hasTag` を呼び、返る条件の列と値を確かめる) を足して通す

## 5. 仕上げ

- [x] 5.1 `document/backlog.md` の [2] の 4 を済みにし (作ったものの要約と change 名 `tag-attach`)、[2] の 2 の要約の「tsutil の `setPrimaryKey`」を、作成時の主キーの指定に置き換えたことが分かる形に直し、[5] の `hasTag` の既知の問題の行を消す。
      `document/architecture.md` の「競合の解決はプラグインごとに決める」の状態を、tag の付け外しが組ごとの LWW を使う形に、「任意の record に使える汎用的な機能」の tagRecords の記述を今の形に合わせる。
      CLAUDE.md の tag の説明に関わる記述があれば合わせる。`grep -rn 'hasTag\|tagRecords\|setPrimaryKey' document CLAUDE.md` で古い記述が残っていないことを確かめる
- [x] 5.2 nomie で `pnpm run check` が通ることを確かめ (type-check は `pnpm exec tsc --build --force` でも確かめる)、変更したファイルを `pnpm exec prettier --check` で確かめる (tsutil の変更したファイルも tsutil で確かめる)。
      `nix develop --command node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わることを確かめる

## Workflow follow-up

- ユーザーの確認のあとで `openspec-archive-change` で specs に反映し (新しくできた spec があれば `prettier --write`)、コミットする。
  tsutil のコミットを先に作り、nomie.dev のサブモジュールの参照は tsutil と nomie の両方を更新する
