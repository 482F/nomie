# builtin-tag Specification

## Purpose

レコードにタグを付けて分類・検索できるようにするビルトインプラグイン (`tag`)。
タグは別名 (alias) と親子関係を持てる。

実装: `client-core/src/plugin/builtin/tag/`。テーブルは `tags` / `tagAliases` / `tagRelations` / `tagRecords`。

## Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、新しいタグ ID で tag の `saveTag` operation を生成し、同じ ID を検索対象として登録する searchable の `saveRecord` operation (type は `tag`) をあわせて生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが保存される。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` と searchable の `saveRecord` の 2 つの operation が返り、両者は同じ ID を指す

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** 名前 `todo`、色 `red` のタグが返る

### Requirement: タグによる検索条件

`query.hasTag(tagName)` は、名前または別名が `tagName` であるタグと、その子孫のタグを集め、それらのタグが付いたレコードを表す検索条件 (Queries) を返 SHALL す。
該当するタグが無い場合は空の配列を返す。

#### Scenario: 存在しないタグ

- **WHEN** 存在しない名前で `hasTag` を呼ぶ
- **THEN** 空の配列が返る
