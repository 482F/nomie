# Spec Delta

## MODIFIED Requirements

### Requirement: プラグインの構成

プラグインは builder (`definePlugin()`) で、次の要素を持つものとして定義 SHALL する。
`name`、`schema`、`consumer`、`operation` は必須で、どれかが無い場合 `define()` はエラーになる。
`define()` が返す定義は素のデータで、読み込む前に DI の scope への登録を要らない。

- `name`: プラグインの名前。operation の `plugin` に入り、consume 時の振り分けに使う
- `dependencies`: 依存先のプラグインの定義
- `indexes`: 使う索引の提供者の定義 (plugin-index を参照)
- `table`: プラグインが持つテーブルの定義
- `repository`: 自分のテーブルを読む関数 (`read`) と書く関数 (`write`) を作る関数
- `schema`: operation の種類 (`type`) ごとの版と body のスキーマ (「schema の宣言」を参照)
- `consumer`: type ごとに、付帯情報と body を受け取ってテーブルを更新する関数
- `operation`: type ごとに、引数から body (と、他のプラグインの operation) を生成する関数
- `core`: 自身のテーブルを読むなど、operation を介さない処理
- `query`: 自身のレコードを検索する条件 (Queries) を返す関数

`consumer`、`operation`、`core`、`query` は、受け取るもの (「各部分が受け取るもの」を参照) を引数にとり、type や名前ごとの関数を返す関数として書く。

#### Scenario: name の無い定義

- **WHEN** `name` を指定せずに `define()` を呼ぶ
- **THEN** エラーになる

#### Scenario: 定義の時点のエラー

- **WHEN** consumer のキーが schema の type と合わない定義で `define()` を呼ぶ
- **THEN** 読み込む前の `define()` の呼び出しがエラーになる

#### Scenario: dependencies に索引の提供者

- **WHEN** `.dependencies` に索引の提供者の定義を渡す
- **THEN** 型エラーになり、型の検査を迂回しても `define()` がエラーになる

#### Scenario: indexes に索引の提供者でないもの

- **WHEN** `.indexes` にプラグインの定義を渡す
- **THEN** 型エラーになり、型の検査を迂回しても `define()` がエラーになる

### Requirement: consumer と operation の型

`consumer` と `operation` は `schema` の後でしか書けず、返すオブジェクトのキーは `schema` の type と過不足なく一致 SHALL する。
consumer が受け取る body と operation が返す body の型は `schema` から導かれ、型引数や引数の型の注釈を書かずに型が付く。
各部分が受け取るもの (リポジトリ、依存先面、書き口) の型も、それより前に書いた `dependencies`、`indexes`、`table`、`repository` から導かれ、注釈を書かずに型が付く。

#### Scenario: schema より前の consumer

- **WHEN** `schema` を書く前に `consumer` を書く
- **THEN** 型エラーになる

#### Scenario: consumer のキーの過不足

- **WHEN** `schema` にある type の consumer を書かない、または `schema` に無い type の consumer を書く
- **THEN** 型エラーになり、型の検査を迂回しても `define()` がエラーになる

#### Scenario: 受け取るものの型

- **WHEN** `repository` で読む関数 `fetchTagByName` を定義したあとで、`core` の引数の `repo` を使う
- **THEN** 注釈を書かずに `repo.fetchTagByName` に型が付く

### Requirement: プラグインの登録と取得

plugin-manager の `getPlugins(defs)` は、渡した定義と、その依存先を定義からたどったすべてのプラグインを読み込み、渡したキーごとに、読み込んだプラグイン (runtime 面と依存先面を合わせたもの) を返 SHALL す。
読み込むときに、`table` に宣言したテーブルを作り、`indexes` に宣言した索引の提供者を読み込み (plugin-index を参照)、`repository` と各部分の関数を呼ぶ。プラグインは、宣言した依存先のプラグインの依存先面だけを受け取る。
読み込んだプラグインは、`getPluginByName(name)` で名前から引ける。読み込んでいないプラグインは undefined になる。
既に読み込んだプラグインと同じ名前の、別の定義を読み込もうとすると、`getPlugins` はエラーになり、名前から引けるプラグインは置き換わらない。
同じ定義を再び読み込むのはエラーにならず、同じインスタンスが返る。

#### Scenario: 名前での取得

- **WHEN** `getPlugins` でプラグインを読み込んだあとで、その名前で `getPluginByName` を呼ぶ
- **THEN** `getPlugins` が返したものと同じインスタンスが返る

#### Scenario: 依存先の読み込み

- **WHEN** プラグイン B に依存するプラグイン A の定義だけを `getPlugins` に渡す
- **THEN** B も読み込まれ、`getPluginByName('<B の名前>')` で引ける

#### Scenario: 同じ名前の別のプラグイン

- **WHEN** 名前が `tag` のプラグインを読み込んだあとで、名前が同じ `tag` の別の定義のプラグインを読み込む
- **THEN** `getPlugins` はエラーになり、`getPluginByName('tag')` は先に読み込んだものを返す

#### Scenario: 同じ定義の再取得

- **WHEN** 同じプラグインの定義を、`getPlugins` で 2 回読み込む (他のプラグインの依存として読み込まれる場合を含む)
- **THEN** エラーにならず、同じインスタンスが返る

### Requirement: ビルトインのプラグインの一覧

client-core は、ビルトインのプラグインの定義の一覧と、ビルトインの索引の提供者の定義の一覧を 1 か所に持 SHALL つ。
画面、テスト、形式の検査 (format-lock を参照) は、これらの一覧からビルトインのプラグインと索引の提供者を得る。

#### Scenario: 一覧の中身

- **WHEN** ビルトインのプラグインの一覧と索引の提供者の一覧を読む
- **THEN** プラグインの一覧には tag の定義が、索引の提供者の一覧には searchable の定義があり、キーはそれぞれの名前と等しい

### Requirement: 定義と公開面の補完

プラグインの定義と公開面は、書きかけの位置でも TypeScript の補完が文脈から候補を出 SHALL す。

#### Scenario: スキーマの型の作り手

- **WHEN** `.schema(({ ` の直後で補完する
- **THEN** 候補に `string` `integer` `ref` `lazy` などの型の作り手が出る

#### Scenario: consumer の type

- **WHEN** `.consumer(() => ({ ` の直後で補完する
- **THEN** 候補に `schema` の type 名が出る

#### Scenario: consumer の body のキー

- **WHEN** consumer の第 2 引数の分割代入 `{ ` の直後で補完する
- **THEN** 候補にその type の body のキーが出る

#### Scenario: 付帯情報

- **WHEN** consumer の第 1 引数 `meta.` の直後で補完する
- **THEN** 候補に `id` `lamport` `actor` `user` `time` が出る

#### Scenario: operation の body のキー

- **WHEN** `operation` の関数が返す配列の先頭のオブジェクト `[{ ` の直後で補完する
- **THEN** 候補にその type の body のキーが出る

#### Scenario: 公開された operator

- **WHEN** `expose(...)` の結果の `tag.operator.` の直後で補完する
- **THEN** 候補に `saveTag` が出る

#### Scenario: 各部分が受け取るもの

- **WHEN** `.consumer(({ ` 、`.operation(({ ` 、`.core(({ ` 、`.query(({ ` の直後で補完する
- **THEN** 候補に、それぞれが受け取るもの (consumer は `repo` と `derived`、operation と core は `repo` と `plugins`、query は `repo`) が出る

#### Scenario: 読む側のリポジトリ

- **WHEN** `core` の中の `repo.` の直後で補完する
- **THEN** 候補に `repository` の `read` の関数が出て、`write` の関数は出ない

#### Scenario: 依存先面

- **WHEN** `operation` の中の `plugins.<依存先>.` の直後で補完する
- **THEN** 候補に `operation` `core` `table` が出て、`consume` は出ない

#### Scenario: リポジトリの store

- **WHEN** `.repository({ read: ({ store }) => ` の中の `store.` の直後と、`write` の中の `store.` の直後で補完する
- **THEN** 読む側では `table` と `sql` が、書く側では `table` が出る

#### Scenario: 書き口

- **WHEN** consumer の中の `derived.searchable.` の直後で補完する
- **THEN** 候補に `put` と `remove` が出る

### Requirement: 各部分が受け取るもの

プラグインの各部分の関数は、次のものだけを引数のオブジェクトで受け取 SHALL る。

- consumer: `repo` (自分のリポジトリの読む関数と書く関数) と `derived` (宣言した索引の提供者の書き口)
- operation と core: `repo` (自分のリポジトリの読む関数) と `plugins` (依存先の依存先面)
- query: `repo` (自分のリポジトリの読む関数)

依存先面は、`operation` (operation を生成するだけで記録も consume もしない)、`core`、`table` を持ち、consume を持たない。

#### Scenario: consumer は他のプラグインを受け取らない

- **WHEN** 依存先を持つプラグインの consumer の引数から `plugins` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 読む側だけを受け取る

- **WHEN** core の引数の `repo` から、`repository` の `write` で定義した関数を参照する
- **THEN** 型エラーになり、実行時にも undefined である

## ADDED Requirements

### Requirement: 持ち主をまたぐ参照の禁止

プラグインの `table` の列の `references` は、同じプラグインの `table` に宣言したテーブル (定義オブジェクトの同一性で比べる) の列だけを指 SHALL す。
それ以外 (依存先のプラグインや索引の提供者のテーブル) を指す列があれば、`define()` はエラーになる。
他の持ち主のレコードを指す列は、外部キーにせず、ただの文字列の ID として持つ。

#### Scenario: 他のプラグインのテーブルへの参照

- **WHEN** プラグインのテーブルの列が、依存先のプラグインのテーブルの列を `references` で指す
- **THEN** `define()` がエラーになる

#### Scenario: 自分のテーブルへの参照

- **WHEN** プラグインのテーブルの列が、同じプラグインの `table` の別のテーブルの列を `references` で指す
- **THEN** `define()` はエラーにならず、読み込むと外部キーになる
