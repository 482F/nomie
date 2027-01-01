# builtin-message

## MODIFIED Requirements

### Requirement: 投稿の operation

依存先面の `operation.post(text, tags, messageId)` (`tags` は `{ name, displayName }` の配列) は、`messageId` (null なら新しい UUIDv7。手元に同じ ID の message があれば throw SHALL する) で message の `post` operation を 1 つ生成し、その後に、名前の重なりを除いた (前のものを残す) tags の順で `attachTagByName(plugins.tag, tag, messageId)` の operation を続けて返 SHALL す
(手元に無いタグは `saveTag` と、表示名が名前と違えば `initDisplayName` を含む。builtin-tag の「名前でタグを付ける」)。名前か表示名のどれかが規則に合わなければ throw SHALL する。
`post` の body は `messageId` と `text` だけを持つ。公開面の `operator.post(text, tags, messageId)` は、それらを 1 回の記録と consume (1 つのトランザクション) で行う。
画面は、投稿した件を後で引くとき (チャンネルの一致の確かめ) に、ID を先に作って渡す。

#### Scenario: 生成される operation

- **WHEN** `a` と `b` のタグがある端末で、依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }, { name: 'b', displayName: 'B' }], null)` を呼ぶ
- **THEN** message の `post` の operation と、tag の `attach` の operation が 2 つ、この順に返り、`attach` の `recordId` はどれも `post` の `messageId` で、`tagId` は `tag:a`、`tag:b` の順である

#### Scenario: タグを付けない投稿

- **WHEN** 依存先面の `operation.post('hello', [], null)` を呼ぶ
- **THEN** message の `post` の operation が 1 つだけ返る

#### Scenario: 手元に無いタグを付けた投稿

- **WHEN** タグの無い端末で `operator.post('hello', [{ name: 'todo', displayName: 'ToDo' }], null)` を呼ぶ
- **THEN** 名前が `todo`、表示名が `ToDo` のタグができ、`core.getTagsByRecordId(messageId)` がそのタグを返す

#### Scenario: 同じ名前を 2 回渡す

- **WHEN** 依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }, { name: 'a', displayName: 'A' }], null)` を `a` のタグがある端末で呼ぶ
- **THEN** `attach` の operation は 1 つだけ返る

#### Scenario: 規則に合わない名前

- **WHEN** `operator.post('hello', [{ name: 'ok', displayName: 'ok' }, { name: 'Not Ok', displayName: 'Not Ok' }], null)` を呼ぶ
- **THEN** reject し、ログにも message のテーブルにも tag のテーブルにも何も残らない

#### Scenario: ID を渡す

- **WHEN** 依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }], id)` を呼ぶ
- **THEN** `post` の `messageId` と `attach` の `recordId` はどちらも `id` である。`id` で投稿した後に、もう一度 `id` で呼ぶと throw する

