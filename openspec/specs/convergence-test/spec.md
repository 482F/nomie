# convergence-test Specification

## Purpose

プラグインごとの fixture (operator を呼ぶ手順) から operation を作り、届く順・waiting からの再試行・ログの順の replay によらず、
各端末が同じ状態と同じテーブルになることをテストで確かめる。手書きの fixture に無い入力は、操作の列を自動で作って確かめる。ビルトインのプラグインは結果をスナップショットに固定し、
テーブル定義も版も変えずに consume の処理だけを変えたことを `pnpm run check` で落とす。

## Requirements

### Requirement: fixture

収束のテストの fixture は、2 つの端末 (a, b) の公開面と、端末ごとの user の切り替えと、互いに足りない operation をすべて渡す同期を受け取り、
operator を呼ぶ手順を書 SHALL く。検査は、fixture を実行したあとで両方の端末のログを合わせたものを、確かめる operation の集合とする。

#### Scenario: 並行な操作

- **WHEN** fixture で同期したあとに、a と b がそれぞれ operator を 1 回ずつ呼ぶ
- **THEN** 2 つの operation は同じ lamport を持ち、どちらも確かめる operation の集合に入る

#### Scenario: user の切り替え

- **WHEN** fixture で b の user を `'bob'` にしてから operator を呼ぶ
- **THEN** その operation の user は `'bob'` で、a の operation の user は変わらない

### Requirement: 決定的な生成

同じ fixture からは、実行のたびに同じ operation (id、actor、seq、lamport、user、body) ができ SHALL る。
乱数と時刻の差し替えは fixture の実行の間だけで、実行のあとは元に戻る。検査は fixture を 2 回実行して比べ、違えば違反にする。

#### Scenario: 2 回の実行

- **WHEN** 同じ fixture を 2 回実行する
- **THEN** 同じ operation の列ができる

#### Scenario: 差し替えない乱数を使う

- **WHEN** operation の関数が、差し替えの対象でない乱数 (node の `crypto.randomBytes`) で body の値を作るプラグインを検査する
- **THEN** 違反になる

#### Scenario: fixture の外

- **WHEN** fixture の実行のあとで乱数の UUID を 2 回作る
- **THEN** 違う値になる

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

### Requirement: 未適用のまま残らない

検査は、受信させ終えたどの端末でも、各 operation の状態が applied か ignored であることを求め SHALL る。
waiting か broken のものが残っていれば、順の名前、operation、状態 (broken ならそのエラー) を添えた違反にする。
受信させ終えたあとで、broken を再試行する処理は呼ばない。

#### Scenario: 参照先の未着に普通の例外を投げる

- **WHEN** 参照先が無いときに `WaitingError` ではなく普通の例外を投げる consumer を持つプラグインを検査する
- **THEN** 参照先より先に届く順の端末で broken が残り、違反になる

#### Scenario: 参照先の未着に WaitingError を投げる

- **WHEN** tag の fixture を検査する (タグより先に届いた付け外しは waiting になる)
- **THEN** 違反は無い

### Requirement: 状態とテーブルの一致

検査は、各端末の各 operation の状態と、読み込んだプラグインのテーブルの全行 (行の順は問わない) が、ログの順の replay の端末と同じであることを求め SHALL る。
違えば、順の名前と、食い違った operation かテーブルを添えた違反にする。

#### Scenario: consume で乱数を使う

- **WHEN** consume で乱数の値を行に書くプラグインを検査する
- **THEN** 端末の間でテーブルが食い違い、違反になる

### Requirement: プラグインごとの replay

検査は、確かめる operation の集合に含まれるプラグインごとに、そのプラグインの operation だけを新しい端末にログの順で受信させ SHALL る。
その端末で、そのプラグインの operation の状態と、そのプラグインの分のテーブル (自分のテーブルと、索引の提供者のテーブルのうち元のプラグインがそのプラグインの行) が、
ログの順の replay の端末と同じであり、未適用のまま残らないことを求める。
consume が読む側の store で他のプラグインのテーブルを読むことは、検査の端末が持つ読む範囲の検査 (plugin-read-scope) が、fixture を実行する時点で先に見つける。

#### Scenario: consume で他のプラグインのテーブルを読む

- **WHEN** consume で依存先のテーブルを SQL で読み、行が無ければ `WaitingError` を投げるプラグインを検査する
- **THEN** fixture の中のそのプラグインの `operator` が読む範囲の検査のエラーで reject し、検査はそのエラーで失敗する

### Requirement: 許可されない operation の受信

fixture は、a でも b でもない端末が指定の user で作ったことにした operation を、a と b に受信させる手段 (`forge`) を受け取 SHALL る。
受信なので、allow が拒否しても記録され (ignored)、確かめる operation の集合に入る。operation は、端末の operation を作る関数 (記録も consume もしない) で作る。
ビルトインのプラグインのうち allow を持つもの (message、user、tag) の fixture は、ignored になる operation を含む。

#### Scenario: 投稿者でないユーザの編集

- **WHEN** fixture が、bob の message を編集する operation を user `'mallory'` で `forge` する
- **THEN** その operation は、どの届ける順の端末でも ignored になり、message のテーブルを変えない

#### Scenario: 参照先より先に届く

- **WHEN** `forge` した編集の operation が、対象の message の `post` より先に届く
- **THEN** その operation は waiting になり、`post` が適用されたあとの再試行で ignored になる

#### Scenario: ID と名前の合わないタグ

- **WHEN** tag の fixture が、`tagId` が `tag:todo` で `name` が `forged` の `saveTag` を `forge` する
- **THEN** その operation は、どの届ける順の端末でも ignored になり、tag のテーブルを変えない

### Requirement: ビルトインのプラグインの fixture

ビルトインのプラグインの一覧の各名前に、fixture が SHALL ある。fixture の無い名前があれば、型の検査とテストの両方が失敗する。
索引の提供者は operation を持たないので、fixture を持たない。

#### Scenario: fixture の無いプラグイン

- **WHEN** ビルトインのプラグインの一覧にプラグインを足し、fixture を書かない
- **THEN** 型の検査とテストが失敗する

### Requirement: 収束の固定ファイル

ビルトインの各プラグインは、定義の隣に収束の固定ファイル (`convergence.json`) を持 SHALL つ。固定ファイルは、fixture の operation のうちそのプラグインのものと、
それをプラグインごとに replay した状態とそのプラグインの分のテーブル、固定したときの各 type の版とテーブル定義 (宣言した索引の提供者のものを含む) の記録を持つ。
索引の提供者は固定ファイルを持たない。

#### Scenario: tag の固定ファイル

- **WHEN** tag の収束の固定ファイルを読む
- **THEN** tag の `saveTag`・`attach`・`detach` の operation と、`tags`・`tag_records` の行、`searchable_records` のうち元のプラグインが tag の行がある

### Requirement: consume の処理だけの変更

固定ファイルの operation を今のコードでプラグインごとに replay した状態かテーブルが固定と違い、しかも各 type の版とテーブル定義が固定したときの記録と同じなら、
検査は失敗 SHALL し、更新用の実行 (`UPDATE_FORMAT=1 pnpm run test`) でも固定ファイルを書かない。

#### Scenario: 版もテーブルも変えずに consume を変える

- **WHEN** 版もテーブル定義も変えずに、consume の書く値を変える
- **THEN** 検査が失敗し、更新用の実行をしても固定ファイルは変わらない

#### Scenario: 版を上げて consume を変える

- **WHEN** type の版を上げて consume の書く値を変え、更新用の実行をしてから `pnpm run check` を実行する
- **THEN** 固定ファイルが書き直され、検査が通る

### Requirement: 古い固定ファイル

「consume の処理だけの変更」に当たらず、今の fixture から作ったそのプラグインの operation・状態・テーブルか、版とテーブル定義が固定ファイルと違うか、固定ファイルが無ければ、
検査は失敗 SHALL する。更新用の実行は固定ファイルを今のもので書き直す。通常の実行と `pnpm run check` は固定ファイルを書かない。

#### Scenario: fixture を変える

- **WHEN** fixture に operator の呼び出しを足し、更新用の実行をせずに `pnpm run check` を実行する
- **THEN** 失敗し、固定ファイルは変わらない。更新用の実行のあとは通る

#### Scenario: テーブルに列を足す

- **WHEN** プラグインのテーブルに列を足し、形式と収束の固定ファイルを更新用の実行で書いてから `pnpm run check` を実行する
- **THEN** 検査が通る

#### Scenario: 固定ファイルの無いプラグイン

- **WHEN** ビルトインのプラグインの一覧にプラグインと fixture を足し、収束の固定ファイルを作らない
- **THEN** 検査が失敗する

### Requirement: 一覧に無いプラグインの固定ファイル

収束の固定ファイルがあって、ビルトインのプラグインの一覧に無いプラグインがあれば、検査は失敗 SHALL する。

#### Scenario: 一覧から消えたプラグイン

- **WHEN** 収束の固定ファイルのあるプラグインを、ビルトインのプラグインの一覧から外す
- **THEN** 検査が失敗する

### Requirement: ビルトイン以外のプラグインの検査

ビルトインでないプラグインも、固定ファイルを使わずに、fixture から「未適用のまま残らない」「状態とテーブルの一致」「プラグインごとの replay」を確かめられ SHALL る。

#### Scenario: テスト用のプラグイン

- **WHEN** テスト用の item と label の fixture を、固定ファイルなしで検査する
- **THEN** 違反は無く、固定ファイルを読みも書きもしない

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

### Requirement: 中身の参照の登録

プラグインの検査では、schema の中の `lazy` の位置ごと (配列は要素をまとめて 1 つの位置) に、fixture の operation のその位置の値のうち少なくとも 1 つが、
ログの順の replay の端末の `blob_refs` に、そのプラグインの行として SHALL ある。無ければ、type と位置を添えた違反にする。
fixture に、その位置の値を持つ operation が 1 つも無いときも違反にする。

#### Scenario: 登録を忘れる

- **WHEN** `lazy` の値を `blobRefs` に登録しない consumer を持つプラグインを検査する
- **THEN** その type と位置を添えた違反になる

#### Scenario: 2 か所の片方の登録を忘れる

- **WHEN** 1 つの type に `lazy` が 2 か所あり、片方だけを登録する consumer を持つプラグインを検査する
- **THEN** もう片方の位置を添えた違反になる

#### Scenario: 無視された operation の参照

- **WHEN** fixture が、同じ type の適用される operation と、`allow` が拒否する operation を、違う `lazy` の値で含む
- **THEN** 適用された方だけが登録されていれば、違反は無い
