# workspace-handle Specification

## Purpose

1 つのワークスペースを、型付きの公開面・変化の取り直し・ログイン・接続の状態をまとめたハンドルとして、画面に渡す。
ハンドルは、DB と接続を持つ本体と、画面の側の間の通り道を越えて使う (terminal を参照)。初期化の順序と DI の組み立ては本体の側に閉じ込める。
境を越える値は JSON の値に限り、失敗は種類を保って渡す。

## Requirements

### Requirement: ワークスペースを開く

画面の側の端末の層の `open` は、接続の設定 (サーバの URL とパスワード、ワークスペースの名前とパスワード) とプラグインの定義の組 (キー → 定義) を受け取り、
本体で、その定義とその依存先と user プラグインを読み込み、未適用の operation を再試行し、同期を用意してから接続を始め、
ハンドルと、渡した定義の組の公開面と `watch` (`select` の結果と同じもの) を返 SHALL す。
接続の終わりを待たずに返す。operation は登録の actorId で記録する (terminal を参照。新しく登録したワークスペースは新しい actorId を使い、用意し直して開いた登録は、登録したときの actorId を使う)。
プラグインの読み込みに失敗したら reject し、接続を始めない。

#### Scenario: 接続を待たずに開く

- **WHEN** 接続を受け付けないサーバの URL を設定して開き、返された公開面の operator を呼んでから core で読む
- **THEN** `open` は resolve し、operator で作った operation の結果を core で読める

#### Scenario: 読み込みの失敗

- **WHEN** 本体の開けるプラグインの一覧に、テーブル名が tag と重なるテスト用のプラグインを入れておき、tag とそのプラグインの組で開き、その後で同じ設定で tag だけの組で開く
- **THEN** 1 回目の `open` は reject してサーバに接続せず、2 回目の `open` は resolve する

#### Scenario: 用意し直した後も同じ actorId

- **WHEN** operation の actor を読めるテスト用のプラグインでワークスペースを開いて operator を呼び、本体の端末の層を閉じて同じ保存先で用意し直してから、再び operator を呼ぶ
- **THEN** 2 つの operation の actor は同じである

#### Scenario: 外して開き直すと新しい actorId

- **WHEN** 端末 a と b で同じワークスペースを開いて接続し、a で operator を呼んで b に届いてから、a でそのワークスペースを `remove` して同じ設定で開き直し、再び operator を呼ぶ
- **THEN** a の 2 つの operation の actor は異なり、2 つ目の operation も b に届いて、b の core で読める

### Requirement: ハンドル

ハンドルは、識別子・サーバの URL・ワークスペースの名前、`select`、ログイン中のユーザと `login`・`logout`、接続の状態、失敗の event を持 SHALL つ。
キーごとの公開面と `watch` は持たない (定義の組で `select` して得る)。画面の側のハンドルは自分を閉じる口を持たない (閉じるのは端末の層の `remove` と、本体の端末の層の `close`)。
画面の側の端末の層の `open` が返すハンドルと、`get(識別子)`・一覧の開いた項目で引くハンドルは同じ形で、1 本の通り道の中では、同じ識別子のハンドルは同じオブジェクトである。

#### Scenario: 識別子から引いたハンドル

- **WHEN** tag の定義で `open` し、返されたハンドルの識別子で `get` し、tag の定義で `select` する
- **THEN** `get` の結果は `open` が返したハンドルと同じオブジェクトで、`select` の公開面の core で、`open` の公開面の operator で作ったタグを読める

### Requirement: 開いた定義の公開面

`open` と `select` が返す公開面は、渡した定義の組のキーごとに、そのプラグインの公開面 (operator・can・core) を持 SHALL つ。
公開面の振る舞いは plugin-runtime の公開面と同じで、型は渡した定義から決まり、どの関数も Promise を返す。組に無いキーと `table` は持たない。

#### Scenario: operator の結果を core で読む

- **WHEN** tag の定義をキー `tag` で渡して開き、`plugins.tag.operator.saveTag('todo', 'red')` を呼んでから `plugins.tag.core.getTagByName('todo')` を呼ぶ
- **THEN** 名前が `todo` のタグを返す

#### Scenario: 組に無いキーと table

- **WHEN** tag の定義だけを渡して開き、`plugins.message` と `plugins.tag.table` を参照する
- **THEN** どちらも型エラーになる

#### Scenario: 許可されない operator

- **WHEN** ログイン中のユーザが null のまま、user の `register` を operator で呼ぶ
- **THEN** reject し、その失敗は client-core の `NotAllowedError` のインスタンスである

### Requirement: 境を越える値

画面と本体の間の通り道に送る値は、JSON の値 (null・文字列・真偽値・有限の数と、それだけからなる配列とプレーンなオブジェクト) でなければならない (SHALL)。
送る値は、公開面の core・operator・can の引数、`login` の引数、接続の設定、公開面の core の関数の戻り値、知らせの detail である。
`open` と `select` は定義そのものでなく名前と形式を、`watch` は読む関数でなく中の core の呼び出しの引数を送る。
operator・`login`・`logout`・`remove` など値を返さない関数は、値を返さずに成功する。
送る側は、オブジェクトのプロパティの値の `undefined` を落としてから調べ、JSON の値でなければ送らずに `NotJsonError` で失敗する。失敗は位置を持ち、message と失敗のどちらも値を含まない。
本体の側の core の関数が JSON の値でない値を返したときも、画面の側の呼び出しは `NotJsonError` で失敗する。

#### Scenario: 省略できるプロパティの undefined

- **WHEN** message の `getTimeline` を `{ before: undefined, limit: 10 }` で呼ぶ
- **THEN** `{ limit: 10 }` で呼んだときと同じ結果を返す

#### Scenario: JSON でない引数

- **WHEN** core の関数を、型の検査を迂回して Date を含む引数で呼ぶ
- **THEN** 本体に送らずに `NotJsonError` で失敗し、message は引数の中の位置を含む

#### Scenario: JSON でない戻り値

- **WHEN** 型の検査を迂回して Date を返す core の関数と `undefined` を返す core の関数を持つテスト用のプラグインで開き、それぞれを呼ぶ
- **THEN** どちらも `NotJsonError` で失敗し、ハンドルの他の呼び出しはそのまま使える

### Requirement: 開いた定義の watch

`open` と `select` が返す `watch` は、読む関数と、結果と例外の受け取り手をとり、渡した定義の組のキーごとに core だけを持つ追跡用の面で、
change-notification の `watch` と同じく読む関数を実行し、依存に当たる変化で実行し直 SHALL す。取り直しを止める関数を返す。

#### Scenario: 受信した operation で取り直す

- **WHEN** 同じワークスペースを 2 つの端末の層で開いて接続し、端末 b で `getTagByName('todo')` を読む関数を `watch` してから、端末 a で `saveTag('todo', 'red')` を呼ぶ
- **THEN** b の結果の受け取り手が、null の後に、名前が `todo` のタグで呼ばれる

#### Scenario: 実行中の変化

- **WHEN** 読む関数が core を呼んで結果を受け取った後に外から与えた Promise を待ち、待っている間に同じプラグインの operator を呼んで、その完了の後に Promise を解決する
- **THEN** その実行の結果は受け取り手に渡されず、読む関数が実行し直されて、operator の変化を含む結果が渡される

### Requirement: 定義から公開面を引く

ハンドルの `select` は、定義の組 (キー → 定義) を受け取 SHALL り、どの定義も、名前と形式 (type ごとの版と body のスキーマ、テーブル定義) が、
そのワークスペースで読み込んだプラグイン (依存先として読み込んだものを含む) と等しいなら、キーごとの公開面と、その組の追跡用の面で読む `watch` を返す。
1 つでも等しいものが無ければ、無いことを返す。同期的に返し、プラグインを読み込まない。

#### Scenario: 依存先として読み込んだ定義

- **WHEN** label の定義だけを渡して開き、tag の定義で `select` する
- **THEN** tag の公開面を返し、label の operator で作ったタグを、その公開面の core で読める

#### Scenario: 読み込んでいない定義

- **WHEN** tag の定義だけを渡して開き、tag と message の定義の組で `select` する
- **THEN** 無いことを返し、その後も message の定義で `select` すると無いことを返す

#### Scenario: 同じ名前で形式の違う定義

- **WHEN** item の定義を渡して開き、`addItem` の版だけが違う同じ名前の item の定義で `select` する
- **THEN** 無いことを返す

### Requirement: ハンドルのログイン

ハンドルは、ログイン中のユーザの今の値を同期的に読む口と変化の event と、`login(handle, displayName)` と `logout()` を持 SHALL つ。
ログイン中のユーザの初期値は、新しく登録したワークスペースでは null、用意し直して開いた登録では、その登録に保存した値である。ログイン中のユーザが変わったら、端末の層が登録に保存する。
`login` は builtin-user のログインの関数と同じく振る舞い、`logout` はログイン中のユーザを null にする。
user プラグインは、開くときに渡した定義に無くても読み込む。ハンドルは、ログイン中のユーザを `login` と `logout` のほかで設定する口を持たない。
同じワークスペースのハンドルを、同じ本体につないだ別の通り道から使うときも、ログイン中のユーザは 1 つである。
`login` と `logout` は、どの通り道から呼んでも、ワークスペースごとに本体に届いた順に 1 つずつ行い、前の呼び出しが終わるまで次を始めない。

#### Scenario: 続けて呼んだログイン

- **WHEN** `login('alice', 'Alice')` と `login('bob', 'Bob')` を待たずに続けて呼び、両方を待つ
- **THEN** どちらも成功し、ログイン中のユーザは `bob` で、user の一覧に `alice` と `bob` がある

#### Scenario: ログインの途中のログアウト

- **WHEN** 登録していない handle で `login('alice', 'Alice')` を呼び、待たずに `logout()` を呼んで、両方を待つ
- **THEN** `login` は成功し、ログイン中のユーザは null で、変化の event は `alice`、null の順に出る

#### Scenario: user の定義を渡さずにログインする

- **WHEN** tag の定義だけを渡して開き、`login('alice', 'Alice')` を呼ぶ
- **THEN** ログイン中のユーザは `alice` になり、変化の event が出て、user の定義で `select` した公開面の `getUser('alice')` が表示名 `Alice` のユーザを返す

#### Scenario: ログアウト

- **WHEN** `alice` でログインしてから `logout()` を呼ぶ
- **THEN** ログイン中のユーザは null になり、前の値が `alice` の変化の event が出る

#### Scenario: 規則に合わない handle

- **WHEN** `login('Alice', 'Alice')` を呼ぶ
- **THEN** reject し、ログイン中のユーザは変わらない

#### Scenario: 別の通り道からのログイン

- **WHEN** 同じ本体に 2 本の通り道をつなぎ、1 本目から開いたワークスペースのハンドルを 2 本目で引き、1 本目のハンドルで `login('alice', 'Alice')` を呼ぶ
- **THEN** 2 本目のハンドルのログイン中のユーザも `alice` になり、2 本目でも変化の event が出る

#### Scenario: 用意し直してもログイン中のユーザが残る

- **WHEN** 2 つのワークスペースを開き、一方で `login('alice', 'Alice')` を呼んでから、本体の端末の層を閉じて同じ保存先で用意し直す
- **THEN** ログインしたワークスペースのハンドルのログイン中のユーザは `alice` で、もう一方は null である

#### Scenario: 用意し直したハンドルでのログインも残る

- **WHEN** ワークスペースを開き、本体の端末の層を閉じて同じ保存先で用意し直し、用意し直したハンドルで `login('alice', 'Alice')` を呼んでから、もう一度閉じて用意し直す
- **THEN** そのハンドルのログイン中のユーザは `alice` である

#### Scenario: ログアウトも残る

- **WHEN** `alice` でログインしてから `logout()` を呼び、本体の端末の層を閉じて同じ保存先で用意し直す
- **THEN** そのハンドルのログイン中のユーザは null である

### Requirement: 接続の状態

ハンドルは接続の状態 (接続中・接続済み・失敗・切断・閉じた) を同期的に読む口と、その変化の event を持 SHALL つ。開いた直後は接続中。
サーバへの接続、サーバのログイン、ワークスペースのログインがすべて成功したら接続済みになる。どれかに失敗したら失敗になり、どの段階で失敗したかを持つ。
ワークスペースのログインでは、ワークスペース DB に保存したサーバのワークスペースの識別子 (保存していなければ `null`) を送る。
成功して、保存した識別子が無ければ、受け取った識別子をワークスペース DB に保存してから接続済みになる (保存が終わる前に接続済みにならない)。
パスワードが違えば失敗 (ワークスペースのログイン)、識別子が違えば失敗 (ワークスペースの識別子) になる。
接続中に接続が終わったら (サーバが要求に応答する前に接続を切った、など)、その時点の段階の失敗になり、接続中のまま残らない。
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

#### Scenario: サーバのログインに応答する前にサーバが接続を切る

- **WHEN** 接続を受け付け、サーバのログインの要求を受けたところで、応答せずに接続を切るサーバの URL を設定して開く
- **THEN** 接続の状態が失敗 (サーバのログイン) になる

#### Scenario: 接続済みから切断する

- **WHEN** 接続済みのハンドルの接続先のサーバを止める
- **THEN** 接続の状態が切断になり、その後も接続中に戻らない

#### Scenario: 識別子を受け取って保存する

- **WHEN** サーバに作ったワークスペースの正しい設定で新しく開き、接続済みになってから閉じ、同じ保存先で開き直す
- **THEN** 開き直したハンドルは、最初の接続で受け取った識別子をログインで送り、接続済みになる

#### Scenario: 作り直したワークスペース

- **WHEN** ワークスペースを開いて接続済みになってから閉じ、サーバでそのワークスペースを削除して同じ名前とパスワードで作り直し、同じ保存先で開き直して operator を呼ぶ
- **THEN** 接続の状態は失敗 (ワークスペースの識別子) で、operator の結果を core で読める

#### Scenario: 作り直したワークスペースに新しく登録した端末

- **WHEN** サーバで作り直したワークスペースを、別の保存先で新しく開く
- **THEN** 接続の状態は接続済みになる

#### Scenario: 識別子を保存する前に閉じる

- **WHEN** ワークスペースのログインが成功してから、受け取った識別子の保存が終わる前に、ハンドルを閉じる
- **THEN** 接続の状態は閉じた (接続済みにならない) で、閉じたあとで同じ保存先を開き直すと、保存した識別子があるか、無ければ `null` を送ってログインする

### Requirement: 失敗の知らせ

ハンドルは、受信した operation の consume が `WaitingError` 以外の例外で失敗したこと (broken) と、ally とのやりとりの失敗と、
コアの形式の版が合わない ally を、それぞれ event で知ら SHALL せる。broken の event は、その operation と、失敗の名前と message を持つ。

#### Scenario: 受信した operation の consume の失敗

- **WHEN** 端末 a が `addItem` の版が 2 の item の定義で、端末 b が版が 1 の定義で同じワークスペースを開いて接続し、a で `addItem` を呼ぶ
- **THEN** b のハンドルが、その operation の broken の event を出す

### Requirement: ハンドルを閉じる

ハンドルは、端末の層の `remove` か本体の端末の層の `close` で閉じ SHALL る。閉じると、接続を終え、そのワークスペースの `open` と `select` が返した `watch` で始めた取り直しをすべて止め、接続の状態を閉じたにし、
閉じる前に受け付けた `login` と `logout` が終わり (その変化は知らせ、端末の層が保存する)、実行中の operation の記録と適用が終わってから、ワークスペース DB を閉じる。
閉じた後の、そのワークスペースの公開面の operator・can・core、`watch`、`select`、`login`、`logout` は `WorkspaceClosedError` で失敗する。
同じ本体の別の通り道のハンドルも、閉じたになる。

#### Scenario: 閉じると ally から外れる

- **WHEN** 同じワークスペースを 2 つの端末の層で開いて接続し、端末 a でそのワークスペースを `remove` する
- **THEN** 端末 b の ally から a が外れ、a の接続の状態は閉じたになる

#### Scenario: ログインの途中に閉じる

- **WHEN** ワークスペースを開き、そのワークスペース DB の文を止めてから、登録していない handle で `login('alice', 'Alice')` を呼び、その文が止まったところで本体の端末の層の `close` を呼び、
  通り道の向こうのハンドルの接続の状態が閉じたになってから文を放し、`login` と `close` を待って、同じ保存先で用意し直す
- **THEN** `login` と `close` は resolve し、用意し直したハンドルのログイン中のユーザは `alice` である

#### Scenario: 閉じた後の呼び出し

- **WHEN** `open` が返した `watch` で読む関数を登録してから `remove` し、その後で公開面の operator を呼ぶ
- **THEN** operator は `WorkspaceClosedError` で reject し、`watch` の受け取り手は閉じた後に呼ばれない

### Requirement: サーバにワークスペースを作る

画面の側の端末の層の `createWorkspaceOnServer` は接続の設定を受け取り、本体で、サーバに接続してサーバにログインし、同じ名前のワークスペースが無ければ作 SHALL る。
同じ名前のワークスペースがあれば、作らずに `WorkspaceExistsError` で reject する (既存のワークスペースのパスワードを変えない)。
サーバへの接続かログインに失敗したら reject する。途中で接続が終わったら (サーバが要求に応答する前に接続を切った、など)、待ち続けずに「結果が分からない」(`ResultUnknownError`) で reject する。
作る要求の応答の前に接続が終わったときは、ワークスペースが作られたかどうかは分からない (作る要求の前に終わったときも、同じく「結果が分からない」とする)。
始めてから上限時間 (既定は 30 秒。本体の関数の引数で変えられる) が過ぎても終わらなければ、「結果が分からない」(`ResultUnknownError`) で reject SHALL し、確立した接続を終え SHALL る。上限の後で接続が確立したときも、その接続をすぐ終え、ログインと作る要求を送らな SHALL い。
終わったら、成否によらずその接続を終える。作る関数はワークスペースを開かない。
本体の側で、接続が終わったことによる失敗 (pinipi の `SessionEndedError`) は、要求の種類によらず、境を越える前に「結果が分からない」に写す。

#### Scenario: 作ってから開く

- **WHEN** 新しい名前でワークスペースを作り、同じ設定で開く
- **THEN** 作る関数は resolve し、開いたハンドルの接続の状態は接続済みになる

#### Scenario: 既存の名前

- **WHEN** 作ったワークスペースと同じ名前で、別のパスワードを設定して作る
- **THEN** 作る関数は `WorkspaceExistsError` で reject し、最初のパスワードで開いたハンドルが接続済みになる

#### Scenario: サーバのパスワードが違う

- **WHEN** 誤ったサーバのパスワードを設定して作る
- **THEN** 作る関数は reject する

#### Scenario: サーバのログインに応答する前にサーバが接続を切る

- **WHEN** 接続を受け付け、サーバのログインの要求を受けたところで、応答せずに接続を切るサーバの URL を設定して作る
- **THEN** 作る関数は `ResultUnknownError` で reject し、その失敗は `WorkspaceExistsError` ではない

#### Scenario: 応答しないサーバ

- **WHEN** 接続を受け付けて WebSocket の握手を終え、その後の要求に応答しないサーバの URL を設定し、上限時間を短くして作る
- **THEN** 作る関数は上限時間の後に `ResultUnknownError` で reject し、その接続は終わっている

#### Scenario: 上限の後で接続が確立する

- **WHEN** 握手の後に要求に応答しないサーバの URL を設定し、鍵の導出より短い上限時間で作る
- **THEN** 作る関数は上限時間の後に `ResultUnknownError` で reject し、その後で確立した接続も終わり、サーバはログインの要求を受けない

### Requirement: 別の端末の層との同期

2 つの本体の端末の層で同じ接続の設定で同じワークスペースを開いたハンドルは、互いを ally として認識し、一方の operator で作った operation が他方に届 SHALL く。

#### Scenario: 2 つの端末の層

- **WHEN** 2 つの本体の端末の層で、同じ接続の設定で同じワークスペースを開き、a で message の `post` を呼ぶ
- **THEN** b の `getTimeline` が、その message を返す

### Requirement: 識別子を保存するまで同期しない

ハンドルは、サーバのワークスペースの識別子をワークスペース DB に保存するまで (保存していた識別子でログインしたときは、ログインが成功するまで)、ally と同期 SHALL しない。
保存したあとで同期を許す (operation-sync の「アプリが許すまで同期しない」)。ワークスペースのログインが失敗したハンドルは、同期を許さない。

#### Scenario: 保存の前の ally

- **WHEN** 端末 A が接続済みのワークスペースを、端末 B が新しく開き、B のワークスペースのログインが成功してから識別子の保存が終わる前に、A が operator を呼ぶ
- **THEN** 識別子の保存が終わるまで、A は B からプラグインの一覧の問い合わせを受け取らず、B のログに A の operation は無い。保存が終わったあとで、B は A の operation を受信して consume する
