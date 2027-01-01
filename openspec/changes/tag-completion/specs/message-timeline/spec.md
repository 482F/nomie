# message-timeline

## ADDED Requirements

### Requirement: 投稿欄のタグの補完

投稿欄のタグの入力欄に空白でない文字があるとき、その文字で引いたタグの候補 (並んでいるタグを除く) を欄の上に出 SHALL す。
候補は ↑↓ で選び、選んでいるときの Enter か、候補を押すと、そのタグを確定 SHALL する (並びに手元の表示名で足し、入力欄を空にする)。何も選んでいないときの Enter は、今までどおり打った文字を確定 SHALL する。Esc で一覧を閉じ SHALL る。

#### Scenario: 候補を選んで確定する

- **WHEN** 表示名が `ToDo` で 2 件に付いた `todo` と、1 件に付いた `today` のタグがあるワークスペースで、投稿欄のタグの入力欄に `to` と打ち、↓ を押して Enter を押す
- **THEN** 一覧に `#ToDo` と `#today` が出て、Enter でタグの並びに `ToDo` が足され、入力欄が空になって一覧が閉じる

#### Scenario: 選ばずに Enter を押す

- **WHEN** `todo` のタグがあるワークスペースで、タグの入力欄に `to` と打って Enter を押す
- **THEN** タグの並びに `to` が足される

### Requirement: 検索欄の補完

検索欄で caret のある語が `#` で始まるとき、`#` から caret までの値で引いたタグの候補を欄の下に出 SHALL す。候補を選ぶと、その語をタグの条件の形 (`#名前`。要るときは `"` で囲む) と空白 1 つに置き換え、caret をその後ろに移 SHALL す。選んでも検索はしない。
caret のある語が `#` で始まらないとき (`-#` を含む) は候補を出さな SHALL い。

#### Scenario: 打ちかけの `#` を補完する

- **WHEN** 表示名が `ToDo` の `todo` のタグがあるワークスペースで、検索欄に `@type:messages #to` と打ち、候補の `#ToDo` を押す
- **THEN** 検索欄が `@type:messages #todo ` になり、URL は変わらない。続けて Enter を押すと `q` が `@type:messages #todo` になる

#### Scenario: `#` でない語

- **WHEN** 検索欄に `to` と打つ
- **THEN** 候補は出ない
