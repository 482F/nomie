# Spec Delta

## MODIFIED Requirements

### Requirement: プラグインの構成

プラグインは builder (`createDefiner()`) で、次の要素を持つものとして定義 SHALL する。
`name`、`schema`、`consumer`、`operation` は必須で、どれかが無い場合 `define()` はエラーになる。

- `name`: プラグインの名前。operation の `plugin` に入り、consume 時の振り分けに使う
- `schema`: operation の種類 (`type`) ごとの、版と body のスキーマ (body-schema を参照)。版は 1 以上の整数で、type ごとに明示する。
  body はキーに名前を持つオブジェクトで、一番外側の `object` は省略して書ける
- `table`: プラグインが持つテーブルの定義
- `consumer`: `schema` の type ごとに、operation の付帯情報と body を受け取ってテーブルを更新する関数
- `operation`: `schema` の type ごとに、引数から body (と、他のプラグインの operation) を生成する関数
- `core`: 自身のテーブルを読むなど、operation を介さない処理
- `query`: 自身のレコードを検索する条件 (Queries) を返す関数

`consumer` と `operation` は `schema` の後でしか書けず、キーは `schema` の type と過不足なく一致しなければならない。
consumer が受け取る body と operation が返す body の型は `schema` から導かれ、型引数や引数の型の注釈を書かずに型が付く。

#### Scenario: name の無い定義

- **WHEN** `name` を指定せずに `define()` を呼ぶ
- **THEN** エラーになる

#### Scenario: schema より前の consumer

- **WHEN** `schema` を書く前に `consumer` を書く
- **THEN** 型エラーになる

#### Scenario: consumer のキーの過不足

- **WHEN** `schema` にある type の consumer を書かない、または `schema` に無い type の consumer を書く
- **THEN** 型エラーになり、型の検査を迂回しても `define()` がエラーになる

#### Scenario: 不正な版

- **WHEN** 版に `0` や `1.5` を書いた `schema` で `define()` を呼ぶ
- **THEN** エラーになる

### Requirement: operation の生成

プラグインの `operator.<type>(...args)` は、テーブルを変更せずに operation の配列を返 SHALL す。
配列の先頭は `{ plugin: <name>, type: <type>, body: <operation の関数が返した body> }` で、`operation` の関数が追加で返した他のプラグインの operation がその後に続く。
body は、その type の body のスキーマに従う、キーに名前を持つオブジェクトである。
これにより、1 回の操作から、依存先のプラグインの operation も生成できる。
生成した時点の operation は付帯情報 (`id` / `lamport` / `actor` / `seq`) を持たず、ログに記録するときに付く (operation-log を参照)。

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

プラグインの `consume(operation)` は、`operation.body` を `operation.type` の body のスキーマで検査し、合えば同じ名前の consumer を、
第 1 引数に operation の付帯情報 `{ id, lamport, actor }`、第 2 引数に `operation.body` を渡して呼び、その完了を待 SHALL つ。
該当する consumer が無い場合と、body がスキーマに合わない場合はエラーになり、consumer は呼ばれない。

#### Scenario: 存在しない type

- **WHEN** プラグインに無い `type` の operation を consume する
- **THEN** エラーになる

#### Scenario: 付帯情報の受け取り

- **WHEN** `id` が I、`lamport` が 5、`actor` が X、`body` が B の operation を consume する
- **THEN** consumer は第 1 引数として `{ id: I, lamport: 5, actor: X }` を、第 2 引数として B を受け取る

#### Scenario: スキーマに合わない body

- **WHEN** body のスキーマが `{ name: string() }` の type の operation を、body `{ name: 1 }` で consume する
- **THEN** エラーになり、エラーは合わなかった位置 `name` を含み、consumer は呼ばれない

### Requirement: 画面向けの公開

plugin-runtime の `expose(plugins)` は、各プラグインの `operator` / `core` / `table` を公開 SHALL する。
公開された `operator` を呼ぶと、生成された operation をログに記録して手元で consume し、その完了後に、同じワークスペースの他の端末への配布を同期の仕組みに任せる (operation-sync を参照)。
手元で consume する body は、ログに記録する JSON の形を読み戻したもので、他の端末が受け取るものと同じ値になる。
記録と consume は 1 つのトランザクションで行い、どれかの consume が失敗した場合は、ログへの記録も含めてすべてロールバックし、`operator` は reject して何も配布しない。
`expose` と `operator` は、サーバに接続していなくても使える。
operation の `plugin` に当たるプラグインが取得されていない場合、consume はエラーになる。

#### Scenario: 未取得のプラグインの operation

- **WHEN** 取得していないプラグインの operation を consume する
- **THEN** エラー (`plugin '<name>' is not loaded`) になる

#### Scenario: consume の失敗

- **WHEN** `operator` が生成した 2 つの operation のうち、2 つ目の consume が失敗する
- **THEN** `operator` は reject し、1 つ目による変更もテーブルに残らず、どちらの operation もログに記録されず、他の端末にも送られない

#### Scenario: 接続していない状態での操作

- **WHEN** サーバに接続していない端末で `expose` して `operator` を呼ぶ
- **THEN** operation は手元で consume されてログに記録され、`operator` は成功する

#### Scenario: JSON で往復できない body

- **WHEN** `operation` の関数が、値が `undefined` のキーや、`real()` の位置に `NaN` を含む body を (型の検査を迂回して) 返す operator を呼ぶ
- **THEN** JSON で往復した body (キーが消える、`NaN` が `null` になる) がスキーマに合わないので consume が失敗し、`operator` は reject して何も記録・配布しない

## ADDED Requirements

### Requirement: ビルトインのプラグインの一覧

client-core は、ビルトインのプラグインの定義の一覧を 1 か所に持 SHALL つ。
画面、テスト、形式の検査 (format-lock を参照) は、この一覧からビルトインのプラグインを得る。

#### Scenario: 一覧の中身

- **WHEN** ビルトインのプラグインの一覧を読む
- **THEN** tag と searchable の定義があり、キーはそれぞれのプラグインの名前と等しい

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
- **THEN** 候補に `id` `lamport` `actor` が出る

#### Scenario: operation の body のキー

- **WHEN** `operation` の関数が返す配列の先頭のオブジェクト `[{ ` の直後で補完する
- **THEN** 候補にその type の body のキーが出る

#### Scenario: 公開された operator

- **WHEN** `expose(...)` の結果の `tag.operator.` の直後で補完する
- **THEN** 候補に `saveTag` が出る
