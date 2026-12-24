## MODIFIED Requirements

### Requirement: 境を越える値

画面と本体の間の通り道に送る値は、JSON の値 (null・文字列・真偽値・有限の数と、それだけからなる配列とプレーンなオブジェクト) でなければならない (SHALL)。
例外は、中身の口 (`blobs`。blob-store を参照) の要求と応答だけで、JSON の値に、バイト列を 1 つ添えられる。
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

#### Scenario: プラグインの関数の引数のバイト列

- **WHEN** core の関数を、型の検査を迂回して `Uint8Array` を含む引数で呼ぶ
- **THEN** 本体に送らずに `NotJsonError` で失敗する

### Requirement: ハンドル

ハンドルは、識別子・ワークスペースの名前、`select`、ログイン中のユーザと `login`・`logout`、接続の状態、失敗の event、中身の口 `blobs` (blob-sync の「画面の口」) を持 SHALL つ。
キーごとの公開面と `watch` は持たない (定義の組で `select` して得る)。画面の側のハンドルは自分を閉じる口を持たない (閉じるのは端末の層の `remove` と、本体の端末の層の `close`)。
サーバの URL は変わるので (terminal の「保存した接続の設定を変える」)、ハンドルでなく一覧の項目が持つ。
画面の側の端末の層の `open` が返すハンドルと、`get(識別子)`・一覧の開いた項目で引くハンドルは同じ形で、1 本の通り道の中では、同じ識別子のハンドルは同じオブジェクトである。

#### Scenario: 識別子から引いたハンドル

- **WHEN** tag の定義で `open` し、返されたハンドルの識別子で `get` し、tag の定義で `select` する
- **THEN** `get` の結果は `open` が返したハンドルと同じオブジェクトで、`select` の公開面の core で、`open` の公開面の operator で作ったタグを読める

### Requirement: ハンドルを閉じる

ハンドルは、端末の層の `remove` か本体の端末の層の `close` で閉じ SHALL る。閉じると、接続を終え、そのワークスペースの `open` と `select` が返した `watch` で始めた取り直しをすべて止め、接続の状態を閉じたにし、
閉じる前に受け付けた `login` と `logout` が終わり (その変化は知らせ、端末の層が保存する)、実行中の operation の記録と適用が終わってから、ワークスペース DB を閉じる。
中身の取り寄せは止め、待っている `blobs` の `import`・`open` を `WorkspaceClosedError` で終え、中身の DB を閉じる。
閉じた後の、そのワークスペースの公開面の operator・can・core、`watch`、`select`、`login`、`logout`、`blobs` の口は `WorkspaceClosedError` で失敗する。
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

#### Scenario: 中身を入れている途中に閉じる

- **WHEN** 大きい中身を `import` している途中と、持っている端末のいない中身を `open` して待っている途中に、本体の端末の層を `close` する
- **THEN** `import` と `open` は `WorkspaceClosedError` で reject し、`close` は resolve し、中身の DB を開いた接続は残っていない
