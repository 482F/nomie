# builtin-searchable

## ADDED Requirements

### Requirement: 1 件を指す検索条件

`query.record(typeName, id)` は、`type` が `typeName` で `id` が `id` のレコードを表す検索条件 (Queries) を返 SHALL す。

#### Scenario: 別の type の同じ ID

- **WHEN** タグ t と、t と同じ ID の message がある状態で、`record('tags', <その ID>)` で検索する
- **THEN** タグの行だけが返る
