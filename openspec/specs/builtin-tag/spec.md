# builtin-tag Specification

## Purpose

レコードにタグを付けて分類・検索できるようにするビルトインプラグイン (`tag`)。
タグは別名 (alias) と親子関係を持てる。

実装: `client-core/src/plugin/builtin/tag/`。テーブルは `tags` / `tagAliases` / `tagRelations` / `tagRecords`。

## Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、新しいタグ ID で tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持つ

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** 名前 `todo`、色 `red` のタグが返る

#### Scenario: 検索対象への登録

- **WHEN** 生成された operation を consume する
- **THEN** `searchableRecords` に、`id` がタグ ID、`type` が `tags`、`createdAt` が operation の作成時刻、`source` が `tag` の行がある

### Requirement: タグによる検索条件

`query.hasTag(tagName)` は、名前または別名が `tagName` であるタグと、その子孫のタグを集め、それらのタグが付いたレコードを表す検索条件 (Queries) を返 SHALL す。
該当するタグが無い場合は空の配列を返す。

#### Scenario: 存在しないタグ

- **WHEN** 存在しない名前で `hasTag` を呼ぶ
- **THEN** 空の配列が返る

### Requirement: タグの付いたレコードの ID

`tagRecords` の `recordId` は、他のプラグインのレコードを指すただの文字列の ID で、外部キーにしない SHALL。
`tagId` は `tags` の `id` を指す外部キーのままである。

#### Scenario: 固定ファイルのテーブル定義

- **WHEN** tag の固定ファイルの `tag_records` のテーブル定義を読む
- **THEN** `record_id` の `references` は null で、`tag_id` の `references` は `tags.id` である
