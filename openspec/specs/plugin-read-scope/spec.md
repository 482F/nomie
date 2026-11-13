# plugin-read-scope Specification

## Purpose

プラグインの読む側の store が、文脈ごとに許された持ち主のテーブルだけを読むことを、開発中とテストで確かめる。
変化の知らせによる取り直しの依存 (読んだプラグインとその推移的な依存先) と、プラグインごとのテーブルの作り直しの前提を、読み取りの漏れで崩さないため。

## Requirements

### Requirement: 検査の有効化

読む範囲の検査は、plugin-manager を用意するときの引数で有効に SHALL する。既定は無効で、無効のときは読むテーブルを調べず、範囲の外のテーブルも読める。
テストの helper (メモリ上の sqlite でプラグインを用意するものと、中継サーバ経由で同期する端末) は常に有効にし、client-web は開発時だけ有効にする。

#### Scenario: 無効のとき

- **WHEN** 検査を有効にせずに用意した plugin-manager で、core が依存先でないプラグインのテーブルを読む
- **THEN** エラーにならず、行が返る

#### Scenario: テストの helper

- **WHEN** テストの helper で用意したプラグインの core が、依存先でないプラグインのテーブルを読む
- **THEN** エラーになる

### Requirement: core・query・operation の関数が読めるテーブル

検査が有効なとき、プラグインの core・query・operation の関数から読む側の store で読めるのは、そのプラグインと、その推移的な依存先のプラグインの `table` に宣言したテーブルだけで SHALL ある。
それ以外のテーブルを読む文は、実行せずにエラーになる。

#### Scenario: 依存先のテーブル

- **WHEN** tag に依存する note の core が、tag のテーブルを読む
- **THEN** tag の行が返る

#### Scenario: 推移的な依存先のテーブル

- **WHEN** B に依存し、B が C に依存するプラグイン A の core が、C のテーブルを読む
- **THEN** C の行が返る

#### Scenario: 依存先でないプラグインのテーブル

- **WHEN** message の core が、message の依存先でない user のテーブルを読む
- **THEN** エラーになる

#### Scenario: operation の関数

- **WHEN** tag に依存するプラグインの operation の関数が、tag のテーブルを読んでから operation を返す operator を呼ぶ
- **THEN** 成功する

### Requirement: consume と allow が読めるテーブル

検査が有効なとき、プラグインの consume (consumer) と allow から読む側の store で読めるのは、そのプラグインの `table` に宣言したテーブルだけで SHALL ある。依存先のテーブルも読めない。
`can` の中で評価する allow も同じ範囲とする。同じ読む関数でも、core から呼べば core の範囲、consume か allow の中で呼べばこの範囲で調べる。

#### Scenario: consumer が依存先のテーブルを読む

- **WHEN** tag に依存するプラグインの consumer が tag のテーブルを読む operator を呼ぶ
- **THEN** consume がエラーになって `operator` は reject し、ログにもテーブルにも何も残らない

#### Scenario: 受信した operation の consumer が依存先を読む

- **WHEN** 同じプラグインの、consumer が tag のテーブルを読む operation を受信する
- **THEN** その operation は broken になる

#### Scenario: allow が依存先のテーブルを読む

- **WHEN** tag に依存するプラグインの allow が tag のテーブルを読む type について `can` を呼ぶ
- **THEN** `can` は reject する

#### Scenario: 同じ読む関数を別の文脈で呼ぶ

- **WHEN** tag のテーブルを読むリポジトリの読む関数を、tag に依存するプラグインの core から呼び、次にその consumer から呼ぶ
- **THEN** core からの呼び出しは行を返し、consumer からの呼び出しはエラーになる

### Requirement: 索引の提供者の query が読めるテーブル

検査が有効なとき、索引の提供者の query から読む側の store で読めるのは、その提供者の `table` に宣言したテーブルだけで SHALL ある。

#### Scenario: 提供者の query が元のプラグインのテーブルを読む

- **WHEN** 索引の提供者の query の関数が、その提供者を宣言したプラグインのテーブルを読む
- **THEN** エラーになる

#### Scenario: 提供者の query が自分のテーブルを読む

- **WHEN** 索引の提供者の query の関数が、その提供者のテーブルを読む
- **THEN** 行が返る

### Requirement: プラグインの文脈から読めないテーブル

検査が有効なとき、プラグインの読む側の store は、どの文脈でも、ログの `operations` テーブルと、索引の提供者のテーブル (そのプラグインが `.indexes` で宣言した提供者のものを含む) を読め SHALL ない。
どのプラグインと提供者の `table` にも宣言されていないテーブルも読めない。

#### Scenario: ログを読む

- **WHEN** プラグインの core が、生 SQL で `operations` テーブルを読む
- **THEN** エラーになる

#### Scenario: 宣言した提供者のテーブルを読む

- **WHEN** searchable を宣言した tag の core が、searchable のテーブルを読む
- **THEN** エラーになる

### Requirement: 調べる文

検査が有効なとき、読む側の store は、生 SQL の `fetch` の文と、`table(def).select` の文 (`def` のテーブルに断片を続けたもの) の両方について、文が読むすべてのテーブルを調べ SHALL る。
JOIN、サブクエリ (断片の中のものを含む)、`WITH`、テーブルの索引を通した読み取りも、元のテーブルの読み取りとして数える。
同じ文を繰り返し実行しても、そのたびに、その時の文脈の範囲と比べる。

#### Scenario: 断片の中のサブクエリ

- **WHEN** message の core が、自分のテーブルの `select` に、user のテーブルを読むサブクエリを含む断片を渡す
- **THEN** エラーになる

#### Scenario: JOIN

- **WHEN** message の core が、message のテーブルと user のテーブルを JOIN する生 SQL を `fetch` する
- **THEN** エラーになる

#### Scenario: 繰り返しの実行

- **WHEN** 範囲の外のテーブルを読む同じ文を 2 回実行する
- **THEN** 2 回ともエラーになる

### Requirement: 違反のエラー

範囲の外のテーブルを読む文のエラーは、読んだプラグインか提供者の名前、範囲の外のテーブルの名前とその持ち主 (プラグインか提供者の名前、ログ、持ち主の無いテーブルのどれか)、文脈 (consume か allow の中か、それ以外か) をメッセージに含 SHALL む。

#### Scenario: エラーのメッセージ

- **WHEN** message の core が user のテーブルを読む
- **THEN** エラーのメッセージは `message`、`users`、持ち主の `user`、consume と allow の外であることを含む
