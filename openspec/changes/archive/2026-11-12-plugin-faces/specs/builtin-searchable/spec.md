## MODIFIED Requirements

### Requirement: 検索対象の登録

依存先面の `operation.saveRecord(recordId, type, createdAt)` は、レコードの ID・種類・作成時刻を登録する operation を生成 SHALL する。
consume すると、`searchableRecords` テーブルに保存される。

#### Scenario: 他のプラグインからの登録

- **WHEN** tag プラグインがタグを作成する
- **THEN** 同じ ID・種類 `tag` の searchable の operation が生成される
