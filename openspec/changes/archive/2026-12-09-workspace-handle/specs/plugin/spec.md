# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
