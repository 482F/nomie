# Spec Delta

## ADDED Requirements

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

### Requirement: 画面向けの公開

plugin-runtime の `expose(plugins)` は、`getPlugins` で読み込んだ各プラグインの公開面 (`operator` / `can` / `core` / `table`) を返 SHALL す。公開面は consume と `operation` を持たない。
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

- **WHEN** `expose` の結果の `tag` の `consume` や `operation` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 公開面の can

- **WHEN** `expose` の結果の `tag.can.saveTag('name', 'red')` を呼ぶ
- **THEN** tag は allow を持たないので真になり、ログとテーブルは変わらない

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
