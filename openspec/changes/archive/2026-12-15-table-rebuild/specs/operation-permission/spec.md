## ADDED Requirements

### Requirement: allow が読んでよいもの

allow の結果は届く順によら SHALL ない。そのため、allow が読んでよいのは、operation の付帯情報の `user` と body と、自分のリポジトリのうち、一度書いたら変わらない事実 (message の投稿者など) だけとする。
その事実を書く consumer は、同じ事実を書く operation が 2 つあれば、ログの順 (`lamport`, `id`) で前のものを残す。
前のものが、後のものを consume した後で届いたら、`RebuildRequiredError` を投げてプラグインを作り直す (table-rebuild の「実行時の作り直し」)。
事実がまだ無ければ、allow は `WaitingError` を投げてよい。
この規則を守っているかを確かめる型や実行時の検査は無い。ビルトインのプラグインとテスト用の item の収束のテストの fixture は、allow が読む事実を書く operation の重なりを含む。
ビルトインでないプラグインは、収束のテストに同じ重なりを書かなければ確かめられない。

#### Scenario: 投稿者の書き換え

- **WHEN** 同じ messageId の `post` を、ログの順で後の mallory、mallory の `delete`、ログの順で前の bob の順に受信した端末と、ログの順に受信した端末がある
- **THEN** どちらの端末でも、投稿者は bob で、mallory の `delete` は ignored である
