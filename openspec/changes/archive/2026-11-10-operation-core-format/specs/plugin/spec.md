# Spec Delta

## MODIFIED Requirements

### Requirement: プラグインの登録と取得

plugin-manager は、`registerPlugin(def)` でプラグインとそのリポジトリの実装を scope に登録し、`getPlugins(defs)` で登録済みのプラグインのインスタンスを返 SHALL す。
プラグインは、定義時に宣言した依存先のプラグインとリポジトリのインスタンスを受け取る。
`getPlugins` で取得したプラグインは、`getPluginByName(name)` で名前から引ける。取得していないプラグインは undefined になる。
既に取得したプラグインと同じ名前の、別のプラグインを取得しようとすると、`getPlugins` はエラーになり、名前から引けるプラグインは置き換わらない。
同じ定義を再び取得するのはエラーにならず、同じインスタンスが返る。

#### Scenario: 名前での取得

- **WHEN** `getPlugins` でプラグインを取得したあとで、その名前で `getPluginByName` を呼ぶ
- **THEN** 同じインスタンスが返る

#### Scenario: 同じ名前の別のプラグイン

- **WHEN** 名前が `tag` のプラグインを取得したあとで、名前が同じ `tag` の別の定義のプラグインを取得する
- **THEN** `getPlugins` はエラーになり、`getPluginByName('tag')` は先に取得したインスタンスを返す

#### Scenario: 同じ定義の再取得

- **WHEN** 同じプラグインの定義を、`getPlugins` で 2 回取得する (他のプラグインの依存として取得される場合を含む)
- **THEN** エラーにならず、同じインスタンスが返る

### Requirement: operation の生成

プラグインの `operator.<type>(...args)` は、テーブルを変更せずに operation の配列を返 SHALL す。
配列の先頭は `{ plugin: <name>, type: <type>, body: <operation の関数が返した body> }` で、`operation` の関数が追加で返した他のプラグインの operation がその後に続く。
body は、その type の body のスキーマに従う、キーに名前を持つオブジェクトである。
これにより、1 回の操作から、依存先のプラグインの operation も生成できる。
生成した時点の operation は付帯情報 (`id` / `lamport` / `actor` / `seq` / `version` / `user`) を持たず、ログに記録するときに付く (operation-log を参照)。

#### Scenario: 生成だけでは保存されない

- **WHEN** `operator` で operation を生成し、consume しない
- **THEN** プラグインのテーブルは変わらない

#### Scenario: body に付帯情報を含まない

- **WHEN** body のスキーマが `{ tagId, name, color }` の type `saveTag` を持つプラグインで、operation を生成する
- **THEN** operation の `body` は `{ tagId, name, color }` のオブジェクトで、付帯情報を含まない

#### Scenario: スキーマと合わない body

- **WHEN** `operation` の関数が、body のスキーマに無いキーを持つ body や、キーの値の型が違う body を返す
- **THEN** 型エラーになる

### Requirement: operation の consume

プラグインの `consume(operation)` は、`operation.version` をその type のスキーマの版と比べ、等しければ `operation.body` をその type の body のスキーマで検査し、
合えば同じ名前の consumer を、第 1 引数に付帯情報 `{ id, lamport, actor, user, time }`、第 2 引数に `operation.body` を渡して呼び、その完了を待 SHALL つ。
`time` は `id` (UUIDv7) の先頭 48 bit が表す作成時刻 (unix 時刻のミリ秒) である。
type がプラグインに無いか、版がスキーマの版より大きい場合は、新しすぎる operation であることが分かるエラーになる。
版がスキーマの版より小さい場合 (古い版を最新の形にする仕組みは最初に版を上げるときに作る) と、body がスキーマに合わない場合もエラーになる。
エラーになるときは、consumer は呼ばれない。

#### Scenario: 存在しない type

- **WHEN** プラグインに無い `type` の operation を consume する
- **THEN** 新しすぎる operation であることが分かるエラーになり、consumer は呼ばれない

#### Scenario: 付帯情報の受け取り

- **WHEN** `id` が I、`lamport` が 5、`actor` が X、`user` が U、`body` が B の operation を consume する
- **THEN** consumer は第 1 引数として `{ id: I, lamport: 5, actor: X, user: U, time: T }` を、第 2 引数として B を受け取る。T は I の先頭 48 bit が表すミリ秒である

#### Scenario: 新しすぎる版

- **WHEN** 版が 1 の type の operation を、`version` 2 で consume する
- **THEN** 新しすぎる operation であることが分かるエラーになり、consumer は呼ばれない

#### Scenario: 古い版

- **WHEN** 版が 2 の type の operation を、`version` 1 で consume する
- **THEN** エラーになり、consumer は呼ばれない

#### Scenario: スキーマに合わない body

- **WHEN** body のスキーマが `{ name: string() }` の type の operation を、body `{ name: 1 }` で consume する
- **THEN** エラーになり、エラーは合わなかった位置 `name` を含み、consumer は呼ばれない

### Requirement: 定義と公開面の補完

プラグインの定義と公開面は、書きかけの位置でも TypeScript の補完が文脈から候補を出 SHALL す。

#### Scenario: スキーマの型の作り手

- **WHEN** `.schema(({ ` の直後で補完する
- **THEN** 候補に `string` `integer` `ref` `lazy` などの型の作り手が出る

#### Scenario: consumer の type

- **WHEN** `.consumer({ ` の直後で補完する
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
