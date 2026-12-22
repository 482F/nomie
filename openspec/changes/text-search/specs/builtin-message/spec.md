# builtin-message

## ADDED Requirements

### Requirement: 本文の索引への登録

message は `.indexes` で `text` (builtin-text を参照) を宣言し、consume の中で、表示する版 (heads のうち (lamport, id) が最も後の版、heads が無ければ版のうち最も後の版。画面に出す本文と同じ規則) の本文を、message の ID で `text` に書 SHALL く。
post は投稿した本文を書き、edit は message があり削除済みでなければ表示する版の本文を書き直し、delete は本文を消 SHALL す。

#### Scenario: 投稿と編集

- **WHEN** 本文 `会議の資料` の message を投稿し、本文を `議事録` に編集する
- **THEN** 語 `議事録` の検索に一致し、`資料` の検索に一致しない

#### Scenario: 競合

- **WHEN** 同じ版を元にして 2 つの端末が別々に `案A` と `案B` に編集して同期する
- **THEN** 表示する版の本文の語にだけ一致し、もう一方の版の本文の語には一致しない

#### Scenario: 削除

- **WHEN** 本文 `会議の資料` の message を削除する
- **THEN** 語 `資料` の検索に一致しない

#### Scenario: 作り直し

- **WHEN** 本文の索引を宣言していない message の形式で作り、message を投稿したワークスペースを、今の形式で開き直す
- **THEN** 開き直した後、投稿した message の本文の語の検索に一致する
