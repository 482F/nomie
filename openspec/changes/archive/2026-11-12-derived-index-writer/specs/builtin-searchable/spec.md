# Spec Delta

## ADDED Requirements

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

## REMOVED Requirements

### Requirement: 検索対象の登録

**Reason**: searchable への登録は元のプラグインの operation から計算し直せる派生データなので、operation にせず、元のプラグインの consume の中で書き口から作る (architecture.md の「他のプラグインの実データは operation で変え、派生データは手元で作る」)
**Migration**: 依存先面の `operation.saveRecord(recordId, type, createdAt)` を返す代わりに、`.indexes({ searchable })` を宣言し、consumer で `derived.searchable.put(tableDef, recordId)` を呼ぶ。
ログに残った `saveRecord` の operation は扱わない (試用中のワークスペースは捨てる)
