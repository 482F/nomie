## MODIFIED Requirements

### Requirement: timeline の画面と q

chat の UI プラグインは、message と tag の core のプラグインを宣言し、画面 `timeline` (引数 `q` と `at`) を持 SHALL つ。
timeline は、`q` を検索の文字列 (query-language を参照) として解き、その検索の結果を描 SHALL く。空の `q` はすべての record の一覧である。
既定の画面は `chat/timeline?q=@type:messages` と SHALL する。
`q` が読めなければ、一覧を描かずに、理由と読めない所の文字を出 SHALL す。
まだ使えない条件 (知らない `@名前`、読み込んでいないプラグインの条件) があれば、それを知らせた上で一覧を描 SHALL く。
3 文字に満たない語 (builtin-text の規則でそろえた後の符号位置で数える) の数が閾値以上なら、検索に時間がかかりうることを知らせた上で一覧を描 SHALL く。
検索の結果が 1 件も無ければ (描く件も、古い件も、新着も無い)、「一致するものはありません」を出 SHALL す。message の一覧と、まだ使えない条件があるときは出さない。
表示中の範囲の件がすべて一致しなくなったら、最新の件に戻 SHALL る。
`q` が替わったら、新しい検索で開き直 SHALL す (前の範囲と位置を持ち越さない)。

#### Scenario: タグで絞り込む

- **WHEN** タグ `a` の付いた message が 60 件、付いていない message が 60 件、交互にあるワークスペースで、`chat/timeline?q=%23a` を開き、上端までスクロールする
- **THEN** 初めはタグの付いた新しい方の 50 件が描かれ、読み足した後は 60 件が描かれる。付いていない件は描かれない

#### Scenario: 結果に出入りする

- **WHEN** `#a` の timeline を描いた後に、別の端末で、作成時刻が描いている 2 件の間にある message に `a` を付け、描いている 1 件から `a` を外して同期する
- **THEN** 付けた件は 2 件の間に描かれ、外した件は描かれなくなる

#### Scenario: 読めない q

- **WHEN** `chat/timeline?q=%23a%20-` (`#a -`) を開く
- **THEN** 条件が無いことが描かれ、件は描かれない

#### Scenario: まだ使えない条件

- **WHEN** タグ `a` の付いた message が 1 件あるワークスペースで、`#a or @foo:1` の timeline を開く
- **THEN** `@foo:1` がまだ使えないことが描かれ、`a` の付いた件も描かれる

#### Scenario: 一致しない

- **WHEN** `#nothing` の timeline を開く
- **THEN** 「一致するものはありません」が描かれる

#### Scenario: 使えない語だけ

- **WHEN** `@foo:1` の timeline を開く (語は使えるようになったので、使えない条件だけの検索の場面として残す)
- **THEN** `@foo:1` がまだ使えないことが描かれ、「一致するものはありません」は描かれない

#### Scenario: 語

- **WHEN** タグ `a` の付いた本文 `with a` の message と、タグの無い本文 `with foo`・`plain` の message があるワークスペースで、`#a or foo` の timeline を開く
- **THEN** `with a` と `with foo` の件が描かれ、まだ使えない条件は描かれない

#### Scenario: 語が多い

- **WHEN** 本文 `with a`・`with foo`・`plain` の message があるワークスペースで、`w i t` の timeline と、`with foo w i` の timeline をそれぞれ開く
- **THEN** 前者では検索に時間がかかりうることが描かれ、後者 (3 文字に満たない語は 2 つ) では描かれない。どちらも一致した件 (前者は `with a` と `with foo`、後者は `with foo`) が描かれる

### Requirement: timeline の各件

timeline は、`q` の検索の結果を (作成時刻, ID) の古い順に上から並べ SHALL る。message の件には投稿者 (null なら「名前なし」)・作成時刻・本文 (改行を保つ。`q` の強調する語 (query-language を参照) の一致した箇所 (builtin-text の「一致した箇所」) を強調する)・編集済みと競合の印と、付いているタグ (名前の順に `#表示名`。タグごとに区切りの見える要素) を出 SHALL し、
message 以外の件には、作成時刻と「表示できない record」とその type を出 SHALL す。
message の件の作成時刻は、その件の 1 件へのリンク (`r/messages/<id>`) に SHALL する。
各件のタグは、そのタグの検索 (`chat/timeline?q=#<名前>`) へのリンクに SHALL する。今の検索には足さず、置き換える。
規則に合わない名前のタグ (受信したもの) はリンクにせず、同じ見た目で出 SHALL す。
各件のタグは、描く件の分を tag の `getTagsByRecordIds` で一度に読 SHALL み、表示中の範囲の読み直しのたびに読み直す (タグの付け外しと表示名の変更でも読み直す)。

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

#### Scenario: 本文の強調

- **WHEN** 本文 `会議の資料と議事録` の message があるワークスペースで、`会議 -議事 or 資料` の timeline を開く
- **THEN** 件の本文の `会議` と `資料` が強調され、`議事` は強調されない
