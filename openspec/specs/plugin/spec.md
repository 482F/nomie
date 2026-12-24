# plugin Specification

## Purpose

nomie の機能 (タグ、検索対象の登録など) はプラグインとして定義する。
プラグインは、データを変える操作を operation として生成し、operation を consume して自身のテーブルを更新する。
operation を端末間で配布すれば、同じ operation を consume した端末は同じ状態になる (document/architecture.md を参照)。

実装: `client-core/src/plugin/definer/index.ts` (createDefiner / definePlugin)、`client-core/src/plugin/type.ts`、
`client-core/src/plugin-manager.ts`、`client-core/src/plugin-runtime.ts`。

## Requirements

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
- `allow`: type ごとに、operation を出してよいかを判定する関数。任意 (operation-permission を参照)
- `operation`: type ごとに、引数から body (と、他のプラグインの operation) を生成する関数
- `core`: 自身のテーブルを読むなど、operation を介さない処理
- `query`: 自身のレコードを検索する条件 (Queries) を返す関数

`consumer`、`allow`、`operation`、`core`、`query` は、受け取るもの (「各部分が受け取るもの」を参照) を引数にとり、type や名前ごとの関数を返す関数として書く。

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

### Requirement: schema の宣言

`schema` は、operation の type ごとに版と body のスキーマ (body-schema を参照) を宣言 SHALL する。
版は 1 以上の整数で、type ごとに明示する。body はキーに名前を持つオブジェクトで、一番外側の `object` は省略して書ける。

#### Scenario: 不正な版

- **WHEN** 版に `0` や `1.5` を書いた `schema` で `define()` を呼ぶ
- **THEN** エラーになる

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

### Requirement: operation の生成

依存先面と runtime の `operation.<type>(...args)` は、テーブルを変更せずに operation の配列を返 SHALL す。
配列の先頭は `{ plugin: <name>, type: <type>, body: <operation の関数が返した body> }` で、`operation` の関数が追加で返した他のプラグインの operation がその後に続く。
body は、その type の body のスキーマに従う、キーに名前を持つオブジェクトである。
これにより、1 回の操作から、依存先のプラグインの operation も生成できる。
生成した時点の operation は付帯情報 (`id` / `lamport` / `actor` / `seq` / `version` / `user`) を持たず、ログに記録するときに付く (operation-log を参照)。

#### Scenario: 生成だけでは保存されない

- **WHEN** 依存先面の `operation` で operation を生成し、consume しない
- **THEN** プラグインのテーブルは変わらない

#### Scenario: body に付帯情報を含まない

- **WHEN** body のスキーマが `{ tagId, name, color }` の type `saveTag` を持つプラグインで、operation を生成する
- **THEN** operation の `body` は `{ tagId, name, color }` のオブジェクトで、付帯情報を含まない

#### Scenario: スキーマと合わない body

- **WHEN** `operation` の関数が、body のスキーマに無いキーを持つ body や、キーの値の型が違う body を返す
- **THEN** 型エラーになる

#### Scenario: 依存先の operation を混ぜる

- **WHEN** tag に依存するプラグインの `operation` の関数が、依存先面の `plugins.tag.operation.saveTag(...)` の結果を続けて返す
- **THEN** 生成した operation の配列は、自分の operation のあとに tag の operation を含む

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

### Requirement: テーブル名の重なりの禁止

`getPlugins` は、読み込むプラグインと索引の提供者の `table` に宣言したテーブルの SQL の名前が、別の持ち主 (既に読み込んだものを含む、別の名前のプラグインか提供者) のテーブルの名前と重なる場合と、
ワークスペース DB・端末固有の DB・中身の DB のどれかの内部の表と索引 (ログの `operations` テーブルと索引 `operations_unapplied`、形式の記録の表 `table_formats`、端末固有の DB の `registration`・`device_values`、中身の DB の `blob_contents` など。db-format を参照) の名前と重なる場合にエラーに SHALL なり、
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

- **WHEN** テーブル `registration` を持つプラグインと、テーブル `blob_contents` を持つプラグインを、それぞれ読み込む
- **THEN** どちらの `getPlugins` もエラーになる

### Requirement: 画面向けの公開

plugin-runtime の `expose(plugins)` は、`getPlugins` で読み込んだ各プラグインの公開面 (`operator` / `can` / `core`) を返 SHALL す。公開面は consume と `operation` と `table` を持たない。
公開された `operator` を呼ぶと、生成された operation をログに記録して手元で consume し、その完了後に、同じワークスペースの他の端末への配布を同期の仕組みに任せる (operation-sync を参照)。
手元で consume する body は、ログに記録する JSON の形を読み戻したもので、他の端末が受け取るものと同じ値になる。
記録と consume は 1 つのトランザクションで行い、どれかの consume が失敗するか allow で拒否された場合は、ログへの記録も含めてすべてロールバックし、`operator` は reject して何も配布しない (operation-permission を参照)。
`can` は `operator` と同じ引数で、操作が許可されるかを返す (operation-permission の「操作できるかの判定」)。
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

#### Scenario: 公開面に consume が無い

- **WHEN** `expose` の結果の `tag` の `consume`・`operation`・`table` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 公開面の can

- **WHEN** `expose` の結果の `tag.can.saveTag('name', 'red')` を呼ぶ
- **THEN** tag は allow を持たないので真になり、ログとテーブルは変わらない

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

- **WHEN** `.consumer(({ ` 、`.allow(({ ` 、`.operation(({ ` 、`.core(({ ` 、`.query(({ ` の直後で補完する
- **THEN** 候補に、それぞれが受け取るもの (consumer は `repo` と `derived`、allow と query は `repo`、operation と core は `repo` と `plugins`) が出る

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

#### Scenario: allow の type と付帯情報

- **WHEN** `.allow(() => ({ ` の直後と、allow の第 1 引数の分割代入 `{ ` の直後で補完する
- **THEN** 前者では `schema` の type 名が、後者では `user` だけが出る

#### Scenario: 公開された can

- **WHEN** `expose(...)` の結果の `tag.can.` の直後で補完する
- **THEN** 候補に `saveTag` が出る

### Requirement: 各部分が受け取るもの

プラグインの各部分の関数は、次のものだけを引数のオブジェクトで受け取 SHALL る。

- consumer: `repo` (自分のリポジトリの読む関数と書く関数) と `derived` (宣言した索引の提供者の書き口)
- allow: `repo` (自分のリポジトリの読む関数)
- operation と core: `repo` (自分のリポジトリの読む関数) と `plugins` (依存先の依存先面)
- query: `repo` (自分のリポジトリの読む関数)

依存先面は、`operation` (operation を生成するだけで記録も consume もしない)、`core`、`table` を持ち、consume を持たない。

#### Scenario: consumer は他のプラグインを受け取らない

- **WHEN** 依存先を持つプラグインの consumer の引数から `plugins` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 読む側だけを受け取る

- **WHEN** core の引数の `repo` から、`repository` の `write` で定義した関数を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: allow は書き口と依存先を受け取らない

- **WHEN** allow の引数から `derived` や `plugins` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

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

### Requirement: リポジトリの書く側

`repository` の `write` は、書くための store と、同じリポジトリの読む関数を受け取 SHALL る。
書く側の store の `table(def)` は、そのプラグインの `table` に宣言したテーブル定義 (同じオブジェクト) だけを受け付け、`saveAll` と `delete` を持つ。それ以外の定義はエラーになる。
書く側の store は生 SQL を持たない。書く関数は、そのプラグインの consume の間だけ書け、consume の外で書くとエラーになりテーブルは変わらない。

#### Scenario: 他のプラグインのテーブル

- **WHEN** tag の `write` で、searchable のテーブル定義を書く側の store の `table` に渡す
- **THEN** 型エラーになり、型の検査を迂回するとエラーになる

#### Scenario: consume の外での書き込み

- **WHEN** consumer が受け取った書く関数を持ち出し、consume が終わったあとで呼ぶ
- **THEN** エラーになり、テーブルは変わらない

#### Scenario: consume の中での書き込み

- **WHEN** consumer が書く関数でタグを保存する
- **THEN** consume の完了後に、読む関数でそのタグを読める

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

### Requirement: 参照先が未着であることの表明

client-core は、consumer と allow が「判定や更新に要る record がまだ届いていない」ことを示すためのエラーのクラス `WaitingError` を提供 SHALL する。
consumer か allow が `WaitingError` (またはその派生) を投げると、受信した operation は waiting になる (operation-log の「受信した operation の適用」)。
外部キーの制約の違反などの他の例外は、参照先が未着によるものでも waiting にしない。
手元の operator の consume で `WaitingError` が投げられた場合は、他の consume の失敗と同じく reject する。

#### Scenario: WaitingError を投げる consumer

- **WHEN** 参照先の record が無いときに `throw new WaitingError(...)` する consumer に、参照先の無い operation を受信させる
- **THEN** その operation は waiting として未適用に残り、失敗 (`broken`) の通知は出ない

#### Scenario: 外部キーの違反

- **WHEN** `WaitingError` を投げずに、参照先の無い note を外部キーの制約付きのテーブルに書いて失敗する consumer に、item の無い note の operation を受信させる
- **THEN** その operation は broken になる

#### Scenario: 手元の operator

- **WHEN** consume が `WaitingError` を投げる operation を生成する `operator` を呼ぶ
- **THEN** `operator` は reject し、ログにもテーブルにも何も残らない

### Requirement: core と operation の関数が受け渡す値

プラグインの core の関数の引数と戻り値 (Promise なら解決する値)、operation の関数の引数は、JSON の値の型 (null・文字列・真偽値・数と、それだけからなる配列とオブジェクト。配列とオブジェクトは readonly でもよい) でなければならない (SHALL)。
定義の builder (`.core()` と `.operation()`) は、そうでない関数を、関数ごとに引数か戻り値のどちらが JSON の値でないかを示す型エラーにする。
オブジェクトの型の省略できるプロパティは許す。値が無いことは null で表す。
これらの値は、画面と本体の間の通り道を越えて渡る (workspace-handle の「境を越える値」)。

#### Scenario: JSON の値を受け渡す core

- **WHEN** type の別名で書いた、省略できるプロパティと readonly の配列を持つオブジェクトか null を返す core の関数を定義する
- **THEN** 型エラーにならない

#### Scenario: JSON の値でない戻り値

- **WHEN** Date を返す core の関数、`undefined` を返しうる core の関数、何も返さない (`void`) core の関数、interface の型を返す core の関数を、それぞれ定義する
- **THEN** どれも、戻り値が JSON の値でないことを示す型エラーになる

#### Scenario: JSON の値でない引数

- **WHEN** Date を受け取る core の関数、省略できる引数を持つ core の関数、Date を受け取る operation の関数を、それぞれ定義する
- **THEN** どれも、引数が JSON の値でないことを示す型エラーになる

#### Scenario: ビルトインの 1 件の読み取り

- **WHEN** ビルトインの message の `getMessage`、user の `getUser`、tag の `getTagByName` を、無い ID・handle・名前で呼ぶ
- **THEN** どれも null を返す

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
