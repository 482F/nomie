# builtin-searchable Specification

## Purpose

プラグインをまたいだ検索の対象となるレコードを一か所に登録するビルトインの索引の提供者 (`searchable`。plugin-index を参照)。
operation を持たず、プラグインの名前の一覧と同期に現れない。
各プラグインは `.indexes({ searchable })` で宣言し、検索対象にしたいレコードを consume の中で書き口 (`derived.searchable.put` / `remove`) から登録する。

実装: `client-core/src/plugin/builtin/searchable/`。テーブルは `searchableRecords` (`source` / `id` / `type` / `createdAt`。主キーは (`source`, `id`))。

## Requirements

### Requirement: 作成時刻による検索条件

`query.createdAt(datetime)` は、作成時刻が `datetime` より前のレコードを表す検索条件 (Queries) を返 SHALL す。

#### Scenario: 条件の生成

- **WHEN** `createdAt('2026-01-01T00:00:00Z')` を呼ぶ
- **THEN** `searchableRecords.createdAt` が その時刻 (ミリ秒) より小さいことを表す条件が返る

### Requirement: 書き口による登録

searchable は索引の提供者 (plugin-index を参照) で、operation を持たない。
書き口の `put(tableDef, recordId, opt?)` は、元のプラグインのレコードを `searchableRecords` テーブルに保存 SHALL する。
`type` は `tableDef` の名前で、`tableDef` が元のプラグインの `table` に宣言した定義 (同一性で比べる) でなければエラーになる。
`createdAt` は `opt.createdAt` があればその値、無ければ consume している operation の作成時刻 (`meta.time`) である。
同じ元のプラグインが同じ `recordId` で再び `put` すると、その行を上書きする。

#### Scenario: 作成時刻の既定

- **WHEN** 作成時刻が T の operation の consume で、tag が `put(table.tags, tagId)` を呼ぶ
- **THEN** `searchableRecords` に `id` が tagId、`type` が `tags`、`createdAt` が T、`source` が `tag` の行が保存される

#### Scenario: 作成時刻の上書き

- **WHEN** `put(table.tags, tagId, { createdAt: C })` を呼ぶ
- **THEN** 保存された行の `createdAt` は C である

#### Scenario: 他のプラグインのテーブル定義

- **WHEN** tag の consume で、tag の `table` に無いテーブル定義を `put` に渡す
- **THEN** エラーになり、行は保存されない

### Requirement: 書き口による削除

書き口の `remove(recordId)` は、元のプラグインが保存した `recordId` の行を `searchableRecords` テーブルから消 SHALL す。行が無ければ何もしない。

#### Scenario: 保存した行を消す

- **WHEN** `put` で保存した recordId を `remove` に渡す
- **THEN** その行は `searchableRecords` に無い

#### Scenario: 無い行を消す

- **WHEN** 保存していない recordId を `remove` に渡す
- **THEN** エラーにならず、`searchableRecords` は変わらない

### Requirement: type による検索条件

`query.type(typeName)` は、`type` が `typeName` のレコードを表す検索条件 (Queries) を返 SHALL す。`typeName` は、レコードを登録したテーブル定義の名前である。

#### Scenario: 条件の形

- **WHEN** `type('messages')` を呼ぶ
- **THEN** 対象の列が `searchableRecords.id` で、`searchableRecords.type` が `messages` に等しいことを表す条件が 1 つ返る

### Requirement: 新しい順に読む索引

`searchableRecords` の定義は、(`createdAt`, `id`, `source`) と (`type`, `createdAt`, `id`, `source`) の一意でない索引を持 SHALL つ。
検索の実行器 (search-executor を参照) が、条件の無い一覧と type の条件を、全件を読まずに新しい順に読むため。

#### Scenario: 固定ファイルの索引

- **WHEN** searchable の固定ファイルの `searchable_records` のテーブル定義を読む
- **THEN** その 2 つの索引を作る文が入っている

### Requirement: 作成時刻は必ずある

`searchableRecords` の `createdAt` は NULL を許さない列で SHALL ある。検索の並びとカーソルの鍵だから。

#### Scenario: 固定ファイルの列

- **WHEN** searchable の固定ファイルの `searchable_records` のテーブル定義を読む
- **THEN** `created_at` の列は `NOT NULL` である

### Requirement: 1 件を指す検索条件

`query.record(typeName, id)` は、`type` が `typeName` で `id` が `id` のレコードを表す検索条件 (Queries) を返 SHALL す。

#### Scenario: 別の type の同じ ID

- **WHEN** タグ t と、t と同じ ID の message がある状態で、`record('tags', <その ID>)` で検索する
- **THEN** タグの行だけが返る
