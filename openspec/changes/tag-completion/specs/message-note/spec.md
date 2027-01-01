# message-note

## ADDED Requirements

### Requirement: タグの入力欄の補完

note の画面のタグの入力欄に空白でない文字があるとき、その文字で引いたタグの候補 (付いているタグを除く) を出 SHALL す。
選んでいるときの Enter か、候補を押すと、そのタグをすぐ付け SHALL る。何も選んでいないときの Enter は今までどおり打った文字のタグを付け SHALL る。

#### Scenario: 候補を押して付ける

- **WHEN** ログインして、タグ `a` の付いた message の note の画面で、タグ `ab` と `abc` があるワークスペースで入力欄に `a` と打ち、候補の `#abc` を押す
- **THEN** 候補に `#a` は出ず、押すと `#abc` が描かれ、入力欄が空になる
