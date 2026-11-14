# Spec Delta

## Purpose

1 つのワークスペースを、画面に依存しない 1 つの関数で開き、型付きの公開面・変化の取り直し・ログイン・接続の状態をまとめたハンドルとして渡す。
初期化の順序と DI の組み立てを client-core に閉じ込め、画面と test が同じ手順でワークスペースを使えるようにする。サーバにワークスペースを作る操作は、開く操作と分ける。

## ADDED Requirements

### Requirement: ワークスペースを開く

開く関数は、接続の設定 (サーバの URL とパスワード、ワークスペースの名前とパスワード)・プラグインの定義の組・ワークスペース DB の保存先を受け取り、
渡した定義とその依存先を読み込み、未適用の operation を再試行し、同期を用意してから接続を始め、ハンドルを返 SHALL す。
接続の終わりを待たずに返す。保存先の種類は呼び出し側が決める。開くたびに新しい actorId で operation を記録する。
プラグインの読み込みに失敗したら reject し、接続を始めない。

#### Scenario: 接続を待たずに開く

- **WHEN** 接続を受け付けないサーバの URL を設定して開き、ハンドルの公開面の operator を呼んでから core で読む
- **THEN** 開く関数は resolve し、operator で作った operation の結果を core で読める

#### Scenario: 読み込みの失敗

- **WHEN** 同じ名前の別の定義を 2 つ含む組を渡して開く
- **THEN** 開く関数は reject し、サーバに接続しない

### Requirement: ハンドルの公開面

ハンドルは、開くときに渡した定義の組のキーごとに、そのプラグインの公開面 (operator・can・core・table) を持 SHALL つ。
公開面の振る舞いは plugin-runtime の公開面と同じで、型は渡した定義から決まる。組に無いキーは持たない。

#### Scenario: operator の結果を core で読む

- **WHEN** tag の定義をキー `tag` で渡して開き、`plugins.tag.operator.saveTag('todo', 'red')` を呼んでから `plugins.tag.core.getTagByName('todo')` を呼ぶ
- **THEN** 名前が `todo` のタグを返す

#### Scenario: 組に無いキー

- **WHEN** tag の定義だけを渡して開き、`plugins.message` を参照する
- **THEN** 型エラーになる

### Requirement: ハンドルの watch

ハンドルの `watch` は、読む関数と、結果と例外の受け取り手をとり、公開面のキーごとに core だけを持つ追跡用の面で、
change-notification の `watch` と同じく読む関数を実行し、依存に当たる変化で実行し直 SHALL す。取り直しを止める関数を返す。

#### Scenario: 受信した operation で取り直す

- **WHEN** 同じワークスペースを 2 つの端末で開いて接続し、端末 b で tag の一覧を読む関数を `watch` してから、端末 a で `saveTag` を呼ぶ
- **THEN** b の結果の受け取り手が、a のタグを含む結果で呼ばれる

### Requirement: 定義から公開面を引く

ハンドルの `select` は、定義の組 (キー → 定義) を受け取 SHALL り、どの定義もそのワークスペースで読み込んだ定義 (依存先として読み込んだものを含む) と同一なら、
キーごとの公開面と、その公開面の追跡用の面で読む `watch` を返す。1 つでも読み込んでいない定義があれば、無いことを返す。
同じ名前でも別の定義は、読み込んでいないものとする。`select` はプラグインを読み込まない。

#### Scenario: 依存先として読み込んだ定義

- **WHEN** label の定義だけを渡して開き、tag の定義で `select` する
- **THEN** tag の公開面を返し、label の operator で作ったタグを、その公開面の core で読める

#### Scenario: 読み込んでいない定義

- **WHEN** tag の定義だけを渡して開き、tag と message の定義の組で `select` する
- **THEN** 無いことを返し、その後も message の定義で `select` すると無いことを返す

#### Scenario: 同じ名前の別の定義

- **WHEN** item の定義を渡して開き、`addItem` の版だけが違う同じ名前の item の定義で `select` する
- **THEN** 無いことを返す

### Requirement: ハンドルのログイン

ハンドルは、ログイン中のユーザの今の値と変化の event を読む口と、`login(handle, displayName)` と `logout()` を持 SHALL つ。
ログイン中のユーザの初期値は null。`login` は builtin-user のログインの関数と同じく振る舞い、`logout` はログイン中のユーザを null にする。
user プラグインは、開くときに渡した定義に無くても読み込む。ハンドルは、ログイン中のユーザを `login` と `logout` のほかで設定する口を持たない。

#### Scenario: user の定義を渡さずにログインする

- **WHEN** tag の定義だけを渡して開き、`login('alice', 'Alice')` を呼ぶ
- **THEN** ログイン中のユーザは `alice` になり、変化の event が出て、user の定義で `select` した公開面の `getUser('alice')` が表示名 `Alice` のユーザを返す

#### Scenario: ログアウト

- **WHEN** `alice` でログインしてから `logout()` を呼ぶ
- **THEN** ログイン中のユーザは null になり、前の値が `alice` の変化の event が出る

#### Scenario: 規則に合わない handle

- **WHEN** `login('Alice')` を呼ぶ
- **THEN** reject し、ログイン中のユーザは変わらない

### Requirement: 接続の状態

ハンドルは接続の状態 (接続中・接続済み・失敗・切断・閉じた) と、その変化の event を持 SHALL つ。開いた直後は接続中。
サーバへの接続、サーバのログイン、ワークスペースのログインがすべて成功したら接続済みになる。どれかに失敗したら失敗になり、どの段階で失敗したかを持つ。
接続済みから接続が終わったら切断になる。失敗と切断の後に、自分から接続し直さない。失敗しても切断しても、公開面はそのまま使える。

#### Scenario: 接続済みになる

- **WHEN** サーバに作ったワークスペースの正しい設定で開く
- **THEN** 接続の状態が接続中から接続済みに変わり、変化の event が出る

#### Scenario: サーバに接続できない

- **WHEN** 接続を受け付けないサーバの URL を設定して開く
- **THEN** 接続の状態が失敗 (サーバへの接続) になる

#### Scenario: サーバのパスワードが違う

- **WHEN** 誤ったサーバのパスワードを設定して開く
- **THEN** 接続の状態が失敗 (サーバのログイン) になる

#### Scenario: ワークスペースのパスワードが違う

- **WHEN** 誤ったワークスペースのパスワードを設定して開き、失敗になってから operator を呼ぶ
- **THEN** 接続の状態は失敗 (ワークスペースのログイン) で、operator の結果を core で読める

#### Scenario: サーバに無いワークスペース

- **WHEN** サーバに作っていない名前を設定して開く
- **THEN** 接続の状態が失敗 (ワークスペースのログイン) になり、サーバにその名前のワークスペースは作られない

#### Scenario: 接続済みから切断する

- **WHEN** 接続済みのハンドルの接続先のサーバを止める
- **THEN** 接続の状態が切断になり、その後も接続中に戻らない

### Requirement: 失敗の知らせ

ハンドルは、受信した operation の consume が `WaitingError` 以外の例外で失敗したこと (broken) と、ally とのやりとりの失敗と、
コアの形式の版が合わない ally を、それぞれ event で知ら SHALL せる。

#### Scenario: 受信した operation の consume の失敗

- **WHEN** 端末 a が `addItem` の版が 2 の item の定義で、端末 b が版が 1 の定義で同じワークスペースを開いて接続し、a で `addItem` を呼ぶ
- **THEN** b のハンドルが、その operation の broken の event を出す

### Requirement: ハンドルを閉じる

`close` は接続を終え、ハンドルの `watch` と `select` の `watch` で始めた取り直しをすべて止め、接続の状態を閉じたにし SHALL、
実行中の operation の記録と適用が終わってから resolve する。閉じた後のハンドルの公開面の operator・can・core、`watch`、`select`、`login`、`logout` は失敗する。
2 回目以降の `close` は何もせず、1 回目の `close` が終わったときに resolve する。

#### Scenario: 閉じると ally から外れる

- **WHEN** 同じワークスペースを 2 つの端末で開いて接続し、端末 a のハンドルを閉じる
- **THEN** 端末 b の ally から a が外れ、a の接続の状態は閉じたになる

#### Scenario: 閉じた後の呼び出し

- **WHEN** ハンドルを `watch` してから閉じ、その後で公開面の operator を呼ぶ
- **THEN** operator は reject し、`watch` の受け取り手は閉じた後に呼ばれない

### Requirement: サーバにワークスペースを作る

作る関数は接続の設定を受け取り、サーバに接続してサーバにログインし、同じ名前のワークスペースが無ければ作 SHALL る。
同じ名前のワークスペースがあれば、作らずに reject する (既存のワークスペースのパスワードを上書きしない)。
サーバへの接続かログインに失敗したら reject する。終わったら、成否によらずその接続を終える。作る関数はワークスペースを開かない。

#### Scenario: 作ってから開く

- **WHEN** 新しい名前でワークスペースを作り、同じ設定で開く
- **THEN** 作る関数は resolve し、開いたハンドルの接続の状態は接続済みになる

#### Scenario: 既存の名前

- **WHEN** 作ったワークスペースと同じ名前で、別のパスワードを設定して作る
- **THEN** 作る関数は reject し、最初のパスワードで開いたハンドルが接続済みになる

#### Scenario: サーバのパスワードが違う

- **WHEN** 誤ったサーバのパスワードを設定して作る
- **THEN** 作る関数は reject する

### Requirement: パスワードからの導出の設定

開く関数と作る関数は、ワークスペースのパスワードから、サーバに渡す値と c2c の暗号化の鍵を、client-core が固定した設定 (salt・ストレッチ回数・ハッシュのアルゴリズム) で導 SHALL く。
設定は呼び出し側から変えられない。設定を変えると、変える前の端末と同じワークスペースで通信できないので、変えるときはコアの形式と同じく互換性の扱いを決める。

#### Scenario: 別の端末の層で開いたハンドルどうし

- **WHEN** 2 つの端末の層で、同じ接続の設定で同じワークスペースを開く
- **THEN** 互いを ally として認識し、一方の operator で作った operation が他方に届く
