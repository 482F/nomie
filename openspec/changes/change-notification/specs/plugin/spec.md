# Spec Delta

## ADDED Requirements

### Requirement: 公開面の読み取りの直列化

公開面の core の関数は、1 回の呼び出しごとに、operation の記録・適用・判定 (operator、受信した operation の適用、再試行、`can`) と同じ 1 本の列で順に実行 SHALL し、Promise を返す。
列の前の処理が終わるまで待つので、他の処理のトランザクションの途中の (ロールバックされうる) 状態を読まない。
`operator` は、operation の関数の呼び出しから記録と consume までを、その列の 1 回の処理として行う。

#### Scenario: operator の後の読み取り

- **WHEN** `operator` を呼んで待たずに、公開面の core を呼ぶ
- **THEN** core の結果は、その `operator` の変化を含む

#### Scenario: 受信の後の読み取り

- **WHEN** 受信した operation の適用を待たずに、公開面の core を呼ぶ
- **THEN** core の結果は、その operation の変化を含む

#### Scenario: ロールバックされる途中の状態

- **WHEN** consume の中でテーブルに書いた後で外から与えた Promise を待ち、その後で失敗する `operator` を呼び、待っている間に公開面の core を呼んでから Promise を解決する
- **THEN** `operator` は reject し、core の結果は `operator` の前の状態で、書きかけの行を含まない

#### Scenario: operation の関数の読み取り

- **WHEN** 上と同じ失敗する `operator` を呼び、待っている間に、そのテーブルを operation の関数で読む別の `operator` を呼んでから Promise を解決する
- **THEN** 後の `operator` の operation の関数は、先の `operator` の書きかけの行を読まない

#### Scenario: core の型

- **WHEN** 公開面の core の関数の戻り値の型を見る
- **THEN** 読み込んだプラグインの core の関数の結果を解決する Promise である (同期の関数でも Promise になる)

### Requirement: テーブル名の重なりの禁止

`getPlugins` は、読み込むプラグインと索引の提供者の `table` に宣言したテーブルの SQL の名前が、別の持ち主 (既に読み込んだものを含む、別の名前のプラグインか提供者) のテーブルの名前と重なる場合と、
ログの `operations` テーブルと重なる場合にエラーに SHALL なり、そのテーブルを作らず、名前から引けるプラグインと提供者を変えない。
同じ定義の再読み込みと、複数のプラグインが同じ提供者を宣言することは、重なりにならない。

#### Scenario: 2 つのプラグインのテーブル名が重なる

- **WHEN** テーブル `notes` を持つプラグイン A を読み込んだ後で、別の名前で同じ SQL の名前 `notes` のテーブルを持つプラグイン B を読み込む
- **THEN** `getPlugins` はエラーになり、`getPluginByName('<B の名前>')` は undefined である

#### Scenario: プラグインと提供者のテーブル名が重なる

- **WHEN** 索引の提供者のテーブルと同じ SQL の名前のテーブルを持つプラグインを、その提供者を宣言したプラグインと一緒に読み込む
- **THEN** `getPlugins` はエラーになる

#### Scenario: ログのテーブルと重なる

- **WHEN** テーブル `operations` を持つプラグインを読み込む
- **THEN** `getPlugins` はエラーになる

#### Scenario: 提供者の共有

- **WHEN** searchable を宣言した tag と message を読み込む
- **THEN** エラーにならない

## MODIFIED Requirements

### Requirement: リポジトリの読む側

`repository` の `read` は、読むための store を受け取 SHALL る。読む側の store は、テーブル定義ごとの `select` と生 SQL の `fetch` だけを持ち、書くメソッドを持たない。
`select` は、他のプラグインのテーブル定義も受け付ける (依存先のテーブルを SQL で読むため)。どのテーブルを読めるかは、読む関数を呼ぶ文脈ごとに決まる (plugin-read-scope を参照)。
生 SQL の `fetch` は、文が `SELECT` で始まるか、`WITH` で始まり `INSERT` `UPDATE` `DELETE` `REPLACE` の語を含まない場合だけ実行し、それ以外はエラーになる。

#### Scenario: 生 SQL で書く

- **WHEN** 読む側の store の `sql` で `INSERT INTO tags ... RETURNING *` を `fetch` する
- **THEN** エラーになり、テーブルは変わらない

#### Scenario: 依存先のテーブルを読む

- **WHEN** tag に依存する note の core から、tag のテーブル定義で `select` するリポジトリの読む関数を呼ぶ
- **THEN** tag のテーブルの行が返る
