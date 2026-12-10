# Spec Delta

## MODIFIED Requirements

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
