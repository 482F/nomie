# plugin-index Specification

## Purpose

索引の提供者は、検索対象の登録や全文検索のように、プラグインの operation から計算し直せる派生データのテーブルを持つ。
プラグインは、自分の consume の中で提供者の書き口を通して派生データを手元に作り、派生データは operation にならない (document/architecture.md を参照)。

## Requirements

### Requirement: 索引の提供者の構成

索引の提供者は builder (`defineIndex()`) で、`name`、`table`、`writer`、`query` を持つものとして定義 SHALL する。
`name` と `writer` は必須で、どちらかが無い場合 `define()` はエラーになる。提供者は operation、schema、consume を持たない。
提供者のテーブルは `createIndexTableDef(name, columnsCreator)` で作り、元のプラグインの名前を入れる文字列の列 `source` (`notNull`) と、
主キー (`source`, `id`) を持つ。`table` に `createIndexTableDef` で作っていないテーブルがある場合と、`source` を含まない unique の組を持つテーブルがある場合、
`define()` はエラーになる。

#### Scenario: 提供者のテーブルの列と主キー

- **WHEN** `createIndexTableDef` で作ったテーブルの定義を読む
- **THEN** `source` 列 (文字列、`notNull`) があり、`source` と `id` が主キーの列である

#### Scenario: createIndexTableDef で作っていないテーブル

- **WHEN** `createTableDef` で作ったテーブルを `table` に宣言した提供者で `define()` を呼ぶ
- **THEN** エラーになる

#### Scenario: source を含まない unique の組

- **WHEN** `createIndexTableDef` で作ったテーブルに、`source` を含まない列の組で `setUniques` を呼び、そのテーブルを宣言した提供者で `define()` を呼ぶ
- **THEN** エラーになる

#### Scenario: writer の無い提供者

- **WHEN** `writer` を書かずに `define()` を呼ぶ
- **THEN** エラーになる

### Requirement: 書き口の宣言と受け取り

プラグインは `.indexes({ <key>: <提供者の定義> })` で使う索引の提供者を宣言 SHALL する。
consumer は、宣言したキーごとの書き口を `derived.<key>` で受け取り、その型は提供者の `writer` が返す関数から注釈なしに導かれる。
operation、core、query は `derived` を受け取らない。

#### Scenario: consumer の書き口

- **WHEN** `.indexes({ searchable: searchableIndexDef })` を宣言したプラグインの consumer で `derived.searchable.put` を参照する
- **THEN** 注釈を書かずに型が付く

#### Scenario: core は書き口を受け取らない

- **WHEN** core の引数から `derived` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

### Requirement: 書き口の store

提供者の `writer` は、書くための store、元のプラグイン (`source`)、consume している operation の付帯情報 (`meta`) を受け取 SHALL る。
`source` は、元のプラグインの `table` に宣言したテーブル定義から type (テーブル定義の名前) を導く `typeOf` だけを持つ。
store の `table(def)` は提供者の `table` の定義だけを受け付ける。`saveAll` は行の `source` 列に元のプラグインの名前を入れ、
`delete` は元のプラグインの名前の行だけを消す。生 SQL は持たない。

#### Scenario: 元のプラグインの名前

- **WHEN** tag の consumer が searchable の書き口で行を保存する
- **THEN** 保存された行の `source` は `tag` である

#### Scenario: 他のプラグインの行は消せない

- **WHEN** プラグイン A が書き口で保存した行と同じ ID を、プラグイン B の書き口で消す
- **THEN** A の行は残る

#### Scenario: 他のプラグインの行は上書きできない

- **WHEN** プラグイン A が書き口で保存した行と同じ ID の行を、プラグイン B の書き口で保存する
- **THEN** A の行は変わらず、`source` が B の行が別に保存される

### Requirement: 書き口は consume の間だけ書ける

書き口は、それを受け取ったプラグインの consume の間だけ書け SHALL る。consume の外で書き口の関数を呼ぶとエラーになり、テーブルは変わらない。
書き口の書き込みは consume と同じトランザクションに入り、consume が失敗すればロールバックされる。

#### Scenario: consume の外での書き込み

- **WHEN** consumer が受け取った書き口を持ち出し、consume が終わったあとで呼ぶ
- **THEN** エラーになり、テーブルは変わらない

#### Scenario: consume の失敗

- **WHEN** consumer が書き口で行を保存したあとで失敗する
- **THEN** 書き口で保存した行もテーブルに残らない

### Requirement: 索引の提供者の読み込み

plugin-manager は、プラグインを読み込むときに、`.indexes` に宣言した索引の提供者も読み込み、`table` のテーブルを、プラグインのテーブルと同じく形式の記録に従って作 SHALL る (plugin の「テーブルの作成」、db-format を参照)。
同じ定義の提供者は 1 つのインスタンスとして共有される。提供者は `getPluginByName` で引けず、プラグインの名前の一覧に含まれない。
提供者の名前が、読み込んだプラグインか別の提供者の名前と同じ場合、`getPlugins` はエラーになる。

#### Scenario: 同期に現れない

- **WHEN** searchable を宣言した tag を読み込む
- **THEN** searchable のテーブルが作られ、`getPluginByName('searchable')` は undefined で、プラグインの名前の一覧は `tag` だけを含む

#### Scenario: 提供者を共有する

- **WHEN** searchable を宣言した 2 つのプラグインを読み込み、それぞれの consume で書き口から行を保存する
- **THEN** 両方の行が同じ `searchableRecords` テーブルに入り、`source` がそれぞれのプラグインの名前になる

#### Scenario: プラグインと同じ名前

- **WHEN** 名前が `tag` の提供者を宣言したプラグインを、tag プラグインと一緒に読み込む
- **THEN** `getPlugins` はエラーになる

### Requirement: 持ち主をまたぐ参照の禁止

索引の提供者の `table` の列の `references` は、同じ提供者の `table` の列だけを指 SHALL す。それ以外を指す列があれば `define()` はエラーになる。

#### Scenario: 他の持ち主のテーブルへの参照

- **WHEN** 提供者のテーブルの列が、プラグインのテーブルの列を `references` で指す
- **THEN** `define()` がエラーになる
