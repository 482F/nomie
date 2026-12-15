## MODIFIED Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、新しいタグ ID で tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが、それを作った `saveTag` の operation の id と `lamport` とともに保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。
同じタグ ID のタグが既にあれば、それを作った `saveTag` とログの順 (`lamport`, `id`) で比べ、consume する `saveTag` が前ならタグと検索対象を置き換え、後なら何も書かない
(tag の許可の判定と付け外しの consumer はタグの有無だけを読むので、作り直さない)。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持つ

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** 名前 `todo`、色 `red` のタグが返る

#### Scenario: 検索対象への登録

- **WHEN** 生成された operation を consume する
- **THEN** `searchableRecords` に、`id` がタグ ID、`type` が `tags`、`createdAt` が operation の作成時刻、`source` が `tag` の行がある

#### Scenario: 重なったタグの作成

- **WHEN** 同じタグ ID の 2 つの `saveTag` (名前の違うもの) を、ログの順と逆の順に受信する
- **THEN** タグの名前と検索対象の作成時刻は、ログの順で前の `saveTag` のものである
