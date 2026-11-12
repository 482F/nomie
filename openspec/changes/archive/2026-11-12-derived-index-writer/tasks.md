# Tasks

## 1. 索引の提供者の定義

- [x] 1.1 tsutil の `src/sql-store/interface.ts` のテーブル定義に `setPrimaryKey(...columns)` (`notNull` の列に限る。型と実行時) を足す。
      2 列以上のときは `init()` が表の制約 `PRIMARY KEY (...)` を書き、`uniques` の最初の組をその組にする。省略時の DDL と `serializeTableDef` の結果は今と同じにする。
      `src/sql-store/node-sqlite.spec.ts` に「複合主キーの DDL」「複合主キーでの upsert (同じ `id` で別の組は別の行、同じ組は上書き)」「notNull でない列」のテストを、`interface.spec.ts` に「省略時と同じ直列化」のテストを足し、
      tsutil と pinipi と nomie で `pnpm run check` が通ることを確かめる
- [x] 1.2 `client-core/src/plugin/type.ts` に提供者の定義 (`IndexDefinition`)・書き口の文脈 (`store` / `source` (`typeOf` だけ) / `meta`) の型を、`client-core/src/plugin/store.ts` に書き口の store (`createIndexWriteStore`: 同一性の検査、`source` の付与、`WHERE source = ? AND (...)` の削除、consume 中の印) を足す。
      `test/src/client-core/plugin/store.spec.ts` に「元のプラグインの名前」「他のプラグインの行は消せない」「他のプラグインの行は上書きできない」「宣言していないテーブル」のテストを足し、`pnpm run test` で通ることを確かめる
- [x] 1.3 `client-core/src/plugin/definer/` に `createIndexTableDef` (`source` 列と主キー (`source`, `id`) を足し、印を付ける) と `defineIndex()` (`name` / `table` / `writer` / `query` / `define`) を作り、
      `define()` で必須の要素、テーブルの印、`source` を含まない unique の組、持ち主をまたぐ `references` を検査する。
      `test/src/client-core/plugin/definer.spec.ts` に specs/plugin-index の「提供者のテーブルの列と主キー」「createIndexTableDef で作っていないテーブル」「source を含まない unique の組」「writer の無い提供者」「他の持ち主のテーブルへの参照」のテストを足して通す
- [x] 1.4 `definePlugin()` に `.indexes({...})` を足し、consumer の引数の型に `derived` を加え、`define()` で `indexes` が提供者の定義だけであること、`dependencies` が提供者を含まないこと、`table` の `references` が自分の `table` だけを指すことを検査する。
      `definer.spec.ts` に「dependencies に索引の提供者」「indexes に索引の提供者でないもの」「他のプラグインのテーブルへの参照」「自分のテーブルへの参照」「core は書き口を受け取らない」(型は `@ts-expect-error`、実行時は undefined) と、`derived.searchable.put` の型 (`assertIsNotAny`) のテストを足して通す

## 2. 読み込みと書き口

- [x] 2.1 `client-core/src/plugin-manager.ts` で、`indexes` の提供者を定義ごとに 1 回だけ読み込み (テーブルの作成、query)、名前の重なり (プラグインと提供者を合わせて) を検査し、提供者を `getPluginByName` / `getPluginNames` に出さず `getIndexByName` で引けるようにする。
      `test/src/client-core/plugin-manager.spec.ts` に「同期に現れない」「提供者を共有する」「プラグインと同じ名前」のテストを足して通す
- [x] 2.2 `createConsume` (`client-core/src/plugin/definer/index.ts`) で、consumer を呼ぶ直前に各提供者の `writer` をその consume の `meta` で呼び、`derived.<key>` の転送先を差し替え、終わったら外す。
      `plugin-manager.spec.ts` (または `plugin-runtime.spec.ts`) に specs/plugin-index の「consume の外での書き込み」「consume の失敗」(operator が reject したあとで提供者のテーブルに行が無い) のテストを足して通す

## 3. searchable と tag

- [x] 3.1 searchable を `defineIndex()` で書き直す (`searchableRecords` を `createIndexTableDef` で作る、書き口の `put` / `remove`、`query.createdAt`)。`saveRecord` の schema・consumer・operation を消す。
      `test/src/client-core/plugin/builtin/searchable.spec.ts` を作り、specs/builtin-searchable の「作成時刻の既定」「作成時刻の上書き」「他のプラグインのテーブル定義」「保存した行を消す」「無い行を消す」を、テスト用の小さなプラグインから書き口を呼んで確かめる
- [x] 3.2 tag の `saveTag` を tag の operation だけを返す形にし、`.dependencies` を `.indexes({ searchable })` に替え、consumer で `derived.searchable.put(table.tags, tagId)` を呼ぶ。`tagRecords.recordId` を文字列の列にする。
      `test/src/client-core/plugin/builtin/tag.spec.ts` を specs/builtin-tag の「生成される operation」「検索対象への登録」に合わせて書き直し、通す
- [x] 3.3 `plugin/builtin/index.ts` を `builtinPluginDefs` (`tag`) と `builtinIndexDefs` (`searchable`) に分け、使う側 (`test/src/client-core/plugin/builtin/index.spec.ts`、helper、client-web) を合わせる。
      `index.spec.ts` を specs/plugin の「一覧の中身」に合わせて通し、`node client-web/scripts/browser-console.ts --wait-for tagSample` が終了コード 0 で終わることを確かめる

## 4. 形式の固定

- [x] 4.1 `test/src/helper/format-lock.ts` を、提供者の定義からも形式 (`bodies` は空) を作れるようにし、一覧との対応を両方の一覧の名前の和で比べるようにする。`format-lock.spec.ts` で両方の一覧を検査する。
      `test/src/helper/format-lock.spec.ts` に「固定ファイルの無い索引の提供者」「索引の提供者のテーブルに列を足す」のテストを足して通す
- [x] 4.2 `client-core/src/plugin/builtin/searchable/format.json` を消して `UPDATE_FORMAT=1 pnpm run test` で作り直し、tag の固定ファイルのテーブル定義も更新する。
      searchable の固定ファイルの `bodies` が空で `searchable_records` に `source` 列があり `source` と `id` が主キーの列であること、tag の `tag_records.record_id` の `references` が null であることを `format-lock.spec.ts` のテストで確かめ、`pnpm run test` (更新なし) が通ることを確かめる

## 5. 補完

- [x] 5.1 `test/src/client-core/plugin/definer.completion.spec.ts` の fixture を `.indexes({ searchable })` を持つ形にし、consumer の `({ ` に `derived` が出ること、`derived.searchable.` に `put` と `remove` が出ることを足す。
      依存先面の `plugins.<依存先>.` の場所は、searchable の代わりにテスト用のプラグインに依存する形に直す。`pnpm run test` で通ることを確かめる

## 6. 文書と仕上げ

- [x] 6.1 `CLAUDE.md` の構成 (`plugin/builtin/` の一覧と `defineIndex`、`openspec/specs/` の一覧に plugin-index、`setupPlugins` の例) を直し、`openspec validate derived-index-writer --strict` が通ることを確かめる
- [x] 6.2 `document/architecture.md` の「規約は仕組みで守る」「プラグインの 3 つの面」「他のプラグインの実データは operation で変え、派生データは手元で作る」「1 件の開き方 (view) と thumbnail」の状態を更新し
      (派生データの書き口は実装済み、type はテーブル定義の名前)、`document/backlog.md` の [2] の 2 を済みにし、[5] の textSearch の記述を `defineIndex` の形に合わせる。`grep -n 'saveRecord\|Date.now' document/` で古い記述が残っていないことを確かめる
- [x] 6.3 `pnpm run check` が通り、変更したファイルが `pnpm exec prettier --check $(git diff --name-only --diff-filter=AM)` で通ることを確かめる

## Workflow follow-up

- ユーザーの確認のあとで `openspec-archive-change` で specs に反映し、builtin-searchable の Purpose を直してコミットする
