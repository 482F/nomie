## ADDED Requirements

### Requirement: タグで引く索引

`tagRecords` の定義は、(`tagId`, `recordId`) の一意でない索引を持 SHALL つ。検索の実行器 (search-executor を参照) が、`hasTag` の条件を全件を読まずに引くため。

#### Scenario: 固定ファイルの索引

- **WHEN** tag の固定ファイルの `tag_records` のテーブル定義を読む
- **THEN** (`tag_id`, `record_id`) の索引を作る文が入っている
