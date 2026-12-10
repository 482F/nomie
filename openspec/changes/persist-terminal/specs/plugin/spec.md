# Spec Delta

## MODIFIED Requirements

### Requirement: テーブル名の重なりの禁止

`getPlugins` は、読み込むプラグインと索引の提供者の `table` に宣言したテーブルの SQL の名前が、別の持ち主 (既に読み込んだものを含む、別の名前のプラグインか提供者) のテーブルの名前と重なる場合と、
ワークスペース DB の内部の表と索引 (ログの `operations` テーブルと索引 `operations_unapplied`、形式の記録の表 `table_formats`。db-format を参照) の名前と重なる場合にエラーに SHALL なり、
そのテーブルを作らず、名前から引けるプラグインと提供者を変えない。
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

#### Scenario: 形式の記録の表と重なる

- **WHEN** テーブル `table_formats` を持つプラグインを読み込む
- **THEN** `getPlugins` はエラーになる

#### Scenario: ログの索引と重なる

- **WHEN** テーブル `operations_unapplied` を持つプラグインを読み込む
- **THEN** `getPlugins` はエラーになる

#### Scenario: 提供者の共有

- **WHEN** searchable を宣言した tag と message を読み込む
- **THEN** エラーにならない

### Requirement: テーブルの作成

plugin-manager は、プラグインを読み込むときに、`table` に宣言したテーブルを、形式の記録 (db-format を参照) に従って作 SHALL る:
そのプラグインの記録が無ければ作って記録し、記録が今の形式と等しければ作らず、違えば読み込みに失敗する。索引の提供者のテーブルも同じである。
同じ名前の別のプラグインか提供者の検査 (名前の重なり)、依存の循環の検査、テーブル名の重なりの検査と、repository と各部分の関数を作ることは、テーブルを作る前に行い、
そこで失敗したらテーブルを作らない。同じ pluginManager で読み込みの途中に `getPlugins` を呼ぶと、エラーになる。`references` を持つ列は外部キーになる。
`repository` はテーブルを作らない。

#### Scenario: 読み込み直後の読み取り

- **WHEN** `table` を宣言したプラグインを読み込み、何も consume せずに core で読む
- **THEN** エラーにならず、空の結果が返る

#### Scenario: 同じ名前の別の定義を後から読み込む

- **WHEN** テーブル定義の違う、同じ名前の別のプラグインの定義を、`getPlugins` で 2 回に分けて読み込む
- **THEN** 2 回目の `getPlugins` は、形式の違いでなく、同じ名前の別のプラグインのエラーになる

#### Scenario: 読み込みの途中に読み込む

- **WHEN** 同じ pluginManager で `getPlugins` を呼び、その決着を待たずに、別のプラグインの定義で `getPlugins` を呼ぶ
- **THEN** 2 回目の `getPlugins` はエラーになり、1 回目の `getPlugins` は resolve する
