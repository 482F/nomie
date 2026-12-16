## ADDED Requirements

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
