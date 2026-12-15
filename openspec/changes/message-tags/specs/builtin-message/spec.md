## MODIFIED Requirements

### Requirement: 投稿の operation

依存先面の `operation.post(text, tagNames)` は、新しい message の ID (UUIDv7) で message の `post` operation を 1 つ生成し、その後に、重なりを除いた tagNames の順で `attachTagByName(plugins.tag, name, messageId)` の operation を続けて返 SHALL す
(手元に無いタグは `saveTag` を含む。builtin-tag の「名前でタグを付ける」)。名前のどれかが規則に合わなければ throw SHALL する。
`post` の body は `messageId` と `text` だけを持つ。公開面の `operator.post(text, tagNames)` は、それらを 1 回の記録と consume (1 つのトランザクション) で行う。

#### Scenario: 生成される operation

- **WHEN** `a` と `b` のタグがある端末で、依存先面の `operation.post('hello', ['a', 'b'])` を呼ぶ
- **THEN** message の `post` の operation と、tag の `attach` の operation が 2 つ、この順に返り、`attach` の `recordId` はどれも `post` の `messageId` で、`tagId` は `tag:a`、`tag:b` の順である

#### Scenario: タグを付けない投稿

- **WHEN** 依存先面の `operation.post('hello', [])` を呼ぶ
- **THEN** message の `post` の operation が 1 つだけ返る

#### Scenario: 手元に無いタグを付けた投稿

- **WHEN** タグの無い端末で `operator.post('hello', ['todo'])` を呼ぶ
- **THEN** `todo` のタグができ、`core.getTagsByRecordId(messageId)` が `todo` を返す

#### Scenario: 同じ名前を 2 回渡す

- **WHEN** 依存先面の `operation.post('hello', ['a', 'a'])` を `a` のタグがある端末で呼ぶ
- **THEN** `attach` の operation は 1 つだけ返る

#### Scenario: 規則に合わない名前

- **WHEN** `operator.post('hello', ['ok', 'Not Ok'])` を呼ぶ
- **THEN** reject し、ログにも message のテーブルにも tag のテーブルにも何も残らない
