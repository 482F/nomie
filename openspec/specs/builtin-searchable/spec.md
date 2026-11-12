# builtin-searchable Specification

## Purpose

プラグインをまたいだ検索の対象となるレコードを一か所に登録するビルトインプラグイン (`searchable`)。
各プラグインは、検索対象にしたいレコードを作るときに searchable の operation もあわせて生成する。

実装: `client-core/src/plugin/builtin/searchable/`。テーブルは `searchableRecords` (`id` / `type` / `createdAt`)。

## Requirements

### Requirement: 検索対象の登録

依存先面の `operation.saveRecord(recordId, type, createdAt)` は、レコードの ID・種類・作成時刻を登録する operation を生成 SHALL する。
consume すると、`searchableRecords` テーブルに保存される。

#### Scenario: 他のプラグインからの登録

- **WHEN** tag プラグインがタグを作成する
- **THEN** 同じ ID・種類 `tag` の searchable の operation が生成される

### Requirement: 作成時刻による検索条件

`query.createdAt(datetime)` は、作成時刻が `datetime` より前のレコードを表す検索条件 (Queries) を返 SHALL す。

#### Scenario: 条件の生成

- **WHEN** `createdAt('2026-01-01T00:00:00Z')` を呼ぶ
- **THEN** `searchableRecords.createdAt` が その時刻 (ミリ秒) より小さいことを表す条件が返る
