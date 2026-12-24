## MODIFIED Requirements

### Requirement: テーブル名の重なりの禁止

`getPlugins` は、読み込むプラグインと索引の提供者の `table` に宣言したテーブルの SQL の名前が、別の持ち主 (既に読み込んだものを含む、別の名前のプラグインか提供者) のテーブルの名前と重なる場合と、
ワークスペース DB・端末固有の DB・中身の DB のどれかの内部の表と索引 (ログの `operations` テーブルと索引 `operations_unapplied`、形式の記録の表 `table_formats`、端末固有の DB の `registrations`・`device_values`、中身の DB の `blob_contents` など。db-format を参照) の名前と重なる場合にエラーに SHALL なり、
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

#### Scenario: ほかの DB の内部の表と重なる

- **WHEN** テーブル `registrations` を持つプラグインと、テーブル `blob_contents` を持つプラグインを、それぞれ読み込む
- **THEN** どちらの `getPlugins` もエラーになる
