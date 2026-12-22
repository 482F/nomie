# search-executor

## ADDED Requirements

### Requirement: 部分一致の条件

条件の演算子 `contains` は、`string` の列の値が、条件の値を部分に含む行に一致 SHALL する。値の文字は、`%`・`_`・`\`・`"` を含めて、その文字として比べ SHALL る。
`string` でない列の `contains` は、列の検査で拒 SHALL む。
列に tsutil の全文索引があり、値が 3 文字 (符号位置) 以上なら、全文索引で引 SHALL く。列の値と条件の値が ASCII の大文字を含まなければ、結果は全文索引で引くかによらず同じで SHALL ある。

#### Scenario: 全文索引のある列とない列

- **WHEN** 同じ本文を、全文索引のある列とない列に保存し、3 文字の値と 2 文字の値で `contains` の条件で検索する
- **THEN** 4 つの検索の結果は、どれも同じ行である

#### Scenario: 文字列でない列

- **WHEN** `integer` の列の `contains` の条件で検索する
- **THEN** 検索は失敗し、エラーは葉の名前を含む

#### Scenario: 索引で引く

- **WHEN** 全文索引のある列の 3 文字以上の値の `contains` の検索の文の実行計画を取る
- **THEN** 全文索引の仮想表を引く
