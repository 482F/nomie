## MODIFIED Requirements

### Requirement: timeline の各件

timeline は、`q` の検索の結果を (作成時刻, ID) の古い順に上から並べ SHALL る。message の件には投稿者 (null なら「名前なし」)・作成時刻・本文 (message-body の描き方で描く)・編集済みと競合の印と、付いているタグ (名前の順に `#表示名`。タグごとに区切りの見える要素) を出 SHALL し、
message 以外の件には、作成時刻と「表示できない record」とその type を出 SHALL す。
message の件の作成時刻は、その件の 1 件へのリンク (`r/messages/<id>`) に SHALL する。
各件のタグは、そのタグの検索 (`chat/timeline?q=#<名前>`) へのリンクに SHALL する。今の検索には足さず、置き換える。
規則に合わない名前のタグ (受信したもの) はリンクにせず、同じ見た目で出 SHALL す。
各件のタグは、描く件の分を tag の `getTagsByRecordIds` で一度に読 SHALL み、表示中の範囲の読み直しのたびに読み直す (タグの付け外しと表示名の変更でも読み直す)。

#### Scenario: 本文を Markdown として描く

- **WHEN** 本文 `**太字**` と `二行目` を 1 つの改行でつないだ message の timeline を開く
- **THEN** その件の本文は、太字の `太字` と、改行の後の `二行目` として描かれる

#### Scenario: 編集と削除の反映

- **WHEN** timeline を描いた後に、別の端末で、描いている message を 1 件編集し、1 件削除して、同期する
- **THEN** 編集した件は新しい本文と編集済みの印で描かれ、削除した件は描かれない

#### Scenario: タグの付け外しの反映

- **WHEN** timeline を描いた後に、別の端末で、描いている message に `todo` を付けて同期し、そのあと外して同期する
- **THEN** 付けた後はその件に `#todo` が描かれ、外した後は描かれない

#### Scenario: 表示名の変更の反映

- **WHEN** timeline を描いた後に、別の端末で、描いている message に付いた `todo` の表示名を `ToDo` に変えて同期する
- **THEN** その件に `#ToDo` が描かれる

#### Scenario: 1 件を開く

- **WHEN** timeline の件の作成時刻を押す
- **THEN** URL が `note/view?id=<その件の ID>` になり、その件の note の画面が描かれる

#### Scenario: タグを押す

- **WHEN** `#a #b` の検索の timeline で、件に付いた `foo(bar)` のタグを押す
- **THEN** URL の `q` が `#"foo(bar)"` になり (`at` は無い)、そのタグの付いた件が描かれる

#### Scenario: 規則に合わない名前のタグ

- **WHEN** 名前が `ToDo` のタグ (今の規則では小文字になる) の付いた message を受信する
- **THEN** その件が描かれ、タグは `#ToDo` と描かれてリンクを持たない

#### Scenario: message 以外の件

- **WHEN** タグを付けた message が 1 件あるワークスペースで、空の `q` の timeline を開く
- **THEN** message の件と、「表示できない record」と `tags` の件が描かれる
