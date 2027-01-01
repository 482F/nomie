## MODIFIED Requirements

### Requirement: 閲覧

note の画面は、message の投稿者 (null なら「名前なし」)・作成時刻・本文 (表示する版)・編集済みと競合の印と、付いているタグ (名前の順に `#表示名`) を出 SHALL す。
タグは、timeline の件と同じく、そのタグの検索 (`chat/timeline?q=#<名前>`) へのリンクに SHALL する (規則に合わない名前のタグはリンクにしない)。未保存の変更があるときに押せば、離れるときの確かめを出 SHALL す。
閲覧の本文は message-body の描き方で描 SHALL く。編集の欄と、競合をまとめるときに横に出す本文 (heads と共通の祖先) は、Markdown として描かず文字のまま出 SHALL す (改行を保つ)。
画面は「会話の中で見る」のリンクを持ち、chat の timeline を message の一覧の q (`@type:messages`。chat の既定の画面と同じ値) と `at` (`messages/<その message の ID>`) で開 SHALL く。
削除済みの message は、本文に加えて「削除済み」を出し、編集・削除・競合をまとめる操作を出さな SHALL い。

#### Scenario: 本文を Markdown として描く

- **WHEN** 本文 `**太字**` と `二行目` を 1 つの改行でつないだ message の note の画面を開き、そのあと編集を始める
- **THEN** 閲覧では太字の `太字` と改行の後の `二行目` が描かれ、編集の欄には `**太字**` と改行と `二行目` の文字が入っている

#### Scenario: 他の端末の編集を反映する

- **WHEN** note の画面で message を描いた後に、別の端末でその message を編集して同期する
- **THEN** 新しい本文と編集済みの印が描かれる

#### Scenario: 削除済み

- **WHEN** 削除済みの message の note の画面を開く
- **THEN** 本文と「削除済み」が描かれ、編集・削除の操作は描かれない

#### Scenario: タグを押す

- **WHEN** タグ `a` の付いた message の note の画面で、そのタグを押す
- **THEN** タグ `a` の検索の timeline が開く

#### Scenario: 規則に合わない名前のタグ

- **WHEN** 名前が `ToDo` のタグの付いた message を受信して、その note の画面を開く
- **THEN** 本文と `#ToDo` が描かれ、タグはリンクを持たない
