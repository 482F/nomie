## ADDED Requirements

### Requirement: 操作の列の自動生成

プラグインごとの commands (今の状態を読んで、ランダムな操作を 1 つ行う関数の一覧) から、seed で決まる操作の列を作り、できた operation の集合を、
手書きの fixture と同じ届ける順・未適用のまま残らないこと・状態とテーブルの一致・プラグインごとの replay で確かめ SHALL る。
列は 3 つの端末で、command・片方向の同期 (送り手が渡せる operation の全部か一部)・user の切り替え・プラグインの作り直しを混ぜて行い、最後にすべての端末を同期する。
allow が拒否した command (`NotAllowedError`) は飛ばす。固定ファイルは作らない。

#### Scenario: 手書きの fixture が見逃す consumer

- **WHEN** 同じキーの値を、ログの順で比べずに後から届いたもので上書きする consumer を持つプラグインを、同じキーへの重なりの無い手書きの fixture と、commands で検査する
- **THEN** 手書きの fixture の検査は違反が無く、commands の検査は違反になる

#### Scenario: 同じ seed

- **WHEN** 同じ commands と seed と手順の数で、操作の列を 2 回作る
- **THEN** 同じ手順と operation ができる

#### Scenario: 順の前に入る偽造

- **WHEN** command が `forge` で、既にある message を編集する operation を受信させる
- **THEN** その operation の `lamport` は、その端末のログの最大値の次か、それより前の値になる (message の `post` より前になることもある)

#### Scenario: command の例外

- **WHEN** command の中で、`NotAllowedError` でない例外が投げられる
- **THEN** 検査は、その例外と手順の記録を添えて失敗する

### Requirement: 違反のあった列の報告

操作の列の検査は、違反のあった列を、1 つ減らすと違反の出なくなる手順の数に縮め、同じ検査をもう一度するための seed・手順の数・ランダムな順の数、違反、手順と operation の一覧を出 SHALL す。
最初の seed・列の数・手順の数は環境変数で変えられ、指定しなければ固定の値を使う。

#### Scenario: もう一度作る

- **WHEN** 報告された seed・手順の数・ランダムな順の数で検査する
- **THEN** 同じ違反が出る。手順の数を 1 つ減らすと、違反は出ない

### Requirement: ビルトインのプラグインの commands

ビルトインのプラグインの一覧の各名前に、commands が SHALL ある。無い名前があれば、型の検査とテストの両方が失敗する。
既定の seed の列を合わせると、そのプラグインのすべての type の applied と、allow を持つ type の ignored を含む。

#### Scenario: type を足して command を書かない

- **WHEN** ビルトインのプラグインに type を足し、その operation を作る command を書かない
- **THEN** テストが失敗する

## MODIFIED Requirements

### Requirement: 届ける順

検査は、確かめる operation の集合を、新しい端末それぞれに次の順で受信させ SHALL る:
ログの順 (`lamport`, `id`) の replay、ログの逆順を 1 件ずつ、固定の seed から作ったランダムな順列とランダムな受信の区切り (手書きの fixture では既定で 8 通り)。
fixture か操作の列を実行した端末と、ログの順の replay の後で読み込んだプラグインをすべて作り直した端末も、比べる対象に含める。
さらに、operation をランダムに選んだ一部だけ受信した端末で、読み込んだプラグインをすべて作り直し、状態 (waiting を含む) とテーブルが作り直す前と同じであることを求める。
seed と回数は環境変数で変えられる。

#### Scenario: 同じ seed

- **WHEN** 環境変数を指定せずに、同じ fixture を 2 回検査する
- **THEN** どちらの検査も同じ順で受信させる

#### Scenario: seed を変える

- **WHEN** 環境変数で seed を変えて検査し、違反が見つかる
- **THEN** 違反は、その seed と何番目の順列かを含む順の名前を持つ

#### Scenario: 作り直すと戻らない

- **WHEN** consumer が、適用した operation を DB の外に覚えて 2 度目は何もしないプラグインを検査する
- **THEN** 作り直した端末でだけテーブルが食い違い、違反になる
