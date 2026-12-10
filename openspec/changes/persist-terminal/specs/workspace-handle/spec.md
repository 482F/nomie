# Spec Delta

## MODIFIED Requirements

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
