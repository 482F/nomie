## MODIFIED Requirements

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
