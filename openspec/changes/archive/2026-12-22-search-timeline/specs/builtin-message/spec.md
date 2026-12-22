# builtin-message

## ADDED Requirements

### Requirement: ID でまとめて読む

`core.getMessages(messageIds)` は、渡した ID の message を、渡した順に、`getMessage` と同じ形で返 SHALL す (削除済みを含む)。無い ID のものは含めない。空の配列には空の配列を返す。

#### Scenario: 渡した順に返る

- **WHEN** message を 3 件投稿し、2 件目を削除し、3 件目・無い ID・2 件目の順に `getMessages` に渡す
- **THEN** 3 件目と、削除済みの 2 件目が、この順に返る

## REMOVED Requirements

### Requirement: timeline の範囲の読み取り

**Reason**: 使っていたのは timeline だけで、timeline は検索の実行器の区切り (search-executor) で読む。
**Migration**: 実行器の `from`・`to`・`take` を使う。
