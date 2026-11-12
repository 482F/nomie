# Spec Delta

## MODIFIED Requirements

### Requirement: operation の生成

プラグインの `operator.<type>(...args)` は、テーブルを変更せずに operation の配列を返 SHALL す。
配列の先頭は `{ plugin: <name>, type: <type>, body: <consumer の第 2 引数以降> }` で、`operation` の関数が追加で返した他のプラグインの operation がその後に続く。
これにより、1 回の操作から、依存先のプラグインの operation も生成できる。
生成した時点の operation は付帯情報 (`id` / `lamport` / `actor` / `seq`) を持たず、ログに記録するときに付く (operation-log を参照)。

#### Scenario: 生成だけでは保存されない

- **WHEN** `operator` で operation を生成し、consume しない
- **THEN** プラグインのテーブルは変わらない

#### Scenario: body に付帯情報を含まない

- **WHEN** 第 1 引数で付帯情報を受け取る consumer `saveTag(op, tagId, name, color)` を持つプラグインで、operation を生成する
- **THEN** operation の `body` は `[tagId, name, color]` である

### Requirement: operation の consume

プラグインの `consume(operation)` は、`operation.type` と同じ名前の consumer を、第 1 引数に operation の付帯情報 `{ id, lamport, actor }`、第 2 引数以降に `operation.body` を渡して呼び、その完了を待 SHALL つ。
該当する consumer が無い場合はエラーになる。

#### Scenario: 存在しない type

- **WHEN** プラグインに無い `type` の operation を consume する
- **THEN** エラーになる

#### Scenario: 付帯情報の受け取り

- **WHEN** `id` が I、`lamport` が 5、`actor` が X の operation を consume する
- **THEN** consumer は第 1 引数として `{ id: I, lamport: 5, actor: X }` を受け取る

### Requirement: 画面向けの公開

plugin-runtime の `expose(plugins)` は、各プラグインの `operator` / `core` / `table` を公開 SHALL する。
公開された `operator` を呼ぶと、生成された operation をログに記録して手元で consume し、その完了後に、同じワークスペースの他の端末への配布を同期の仕組みに任せる (operation-sync を参照)。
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
