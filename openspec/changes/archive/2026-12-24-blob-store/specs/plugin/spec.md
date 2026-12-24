## ADDED Requirements

### Requirement: 端末の部分

プラグインの定義は、任意の部分 `.device(関数)` を持てる。関数は、自分の `core`、自分の中身の参照を読む口、端末固有の値の口 (自分のプラグインの名前の下の、鍵ごとの JSON の値)、手元から消す口を受け取り、
要る中身の一覧を返す `wants` と、画面から呼ぶ関数 `actions` を返 SHALL す。`blobRefs` を宣言しないプラグインが書けば、`define()` は例外を投げる。
`core` と参照を読む口は、画面向けの公開と同じく、1 回の呼び出しごとにほかの処理と並ばずに読む。作り直しの途中の表は見えない。
端末の部分は本体の側で動き、ワークスペース DB に書かず、operation を作らない。端末固有の値は、ほかの端末に送らず、ワークスペースの登録を外すと消える。
`actions` は、画面の側の公開面に `device` として出る。引数と戻り値は JSON の値に限る。

#### Scenario: 画面から呼ぶ

- **WHEN** 値を書く action を画面の側から呼び、開き直して、値を読む action を呼ぶ
- **THEN** 書いた値が返り、ログには何も増えず、同じワークスペースのほかの端末の値は変わらない

#### Scenario: 作り直しの間に呼ぶ

- **WHEN** プラグインの作り直しを途中で止めている間に、そのプラグインの端末の部分から参照を読む
- **THEN** 作り直しが終わってから、作り直した後の参照が返る

#### Scenario: 中身を使わないプラグイン

- **WHEN** `blobRefs` を宣言せずに `.device()` を書いたプラグインを `define()` する
- **THEN** 例外が投げられる

## MODIFIED Requirements

### Requirement: テーブル名の重なりの禁止

`getPlugins` は、読み込むプラグインと索引の提供者の `table` に宣言したテーブルの SQL の名前が、別の持ち主 (既に読み込んだものを含む、別の名前のプラグインか提供者) のテーブルの名前と重なる場合と、
ワークスペース DB・端末 DB・中身の DB のどれかの内部の表と索引 (ログの `operations` テーブルと索引 `operations_unapplied`、形式の記録の表 `table_formats`、端末 DB の `registrations`、中身の DB の `blob_contents` など。db-format を参照) の名前と重なる場合にエラーに SHALL なり、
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
