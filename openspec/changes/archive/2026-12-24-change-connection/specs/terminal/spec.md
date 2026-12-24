## ADDED Requirements

### Requirement: 保存した接続の設定を変える

画面の側の端末の層の `changeConnection(識別子, 変更)` は、開いた項目の登録の、サーバの URL・サーバのパスワード・ワークスペースのパスワードを端末 DB で書き換えてから、
一覧の項目のサーバの URL を替え、そのハンドルを新しい設定で接続し直させ (workspace-handle の「接続の設定を替える」) SHALL る。パスワードに null を渡すと、保存したものを変えない。
resolve した時点で、一覧のサーバの URL は新しく、ハンドルの接続の状態は接続中か、その後の状態である。接続の結果は待たない。
識別子・登録した順・ワークスペースの名前・actorId・ワークスペース DB・ログイン中のユーザ・ハンドルのオブジェクトは変わらない。
端末 DB に書けなければ、何も変えずに reject する。
新しいサーバの URL と名前が、ほかの項目 (開けなかった項目を含む) か開いている途中のワークスペースと同じなら (「同じワークスペースを 2 つ開かない」と同じ比べ方。サーバの URL を変えないときは調べない)、何も変えずに `AlreadyOpenError` で reject する。
外している途中のワークスペースと同じなら、そのハンドルが閉じ終わるのを待ってから変える。
続けて呼んだ変更は、呼んだ順に 1 つずつ行う。
一覧に無い項目、開けなかった項目、書く間に外された項目では `WorkspaceClosedError` で reject する。

#### Scenario: 中継サーバを DB ごと移す

- **WHEN** 端末 a と b で同じワークスペースを開いて接続し、中継サーバを止め、a で operator を呼んでから、中継サーバの DB のファイルを写して別の URL で起動し、a と b でサーバの URL を変える
- **THEN** a と b の接続の状態は接続済みになり、止めている間の a の operation を b の core で読める。a のハンドルは変える前と同じオブジェクトで、変える前に始めた `watch` は、その後に b から届いた変化で読み直す

#### Scenario: 用意し直しても残る

- **WHEN** サーバの URL と 2 つのパスワードを変えてから、本体の端末の層を閉じ、同じ保存先で用意し直す
- **THEN** 一覧の項目は同じ識別子で、サーバの URL は新しく、新しい設定で接続済みになる

#### Scenario: パスワードに null を渡す

- **WHEN** 接続済みのワークスペースで、2 つのパスワードに null を渡し、同じ中継サーバに届く別の URL に変える
- **THEN** 接続の状態は接続済みになる

#### Scenario: 書けない

- **WHEN** 端末 DB への書き込みが失敗する保存先で、サーバの URL を変える
- **THEN** `changeConnection` は reject し、一覧のサーバの URL と接続の状態は変わらない

#### Scenario: ほかの項目と同じになる

- **WHEN** 同じ名前で URL の違う 2 つの項目の一方を、もう一方の URL に変える
- **THEN** `AlreadyOpenError` で reject し、一覧は変わらない

#### Scenario: 前の URL で開く

- **WHEN** 項目のサーバの URL を変えてから、前の URL と同じ名前で `open` する
- **THEN** `open` は resolve し、一覧は 2 つになる

#### Scenario: 書く間に外す

- **WHEN** 端末 DB の文を止めてから `changeConnection` を呼び、その文が止まったところで同じ識別子を `remove` し、一覧から除かれてから放す
- **THEN** `changeConnection` は `WorkspaceClosedError` で reject し、用意し直しても一覧にその項目は無い

#### Scenario: 続けて変える

- **WHEN** 1 つの項目のサーバの URL を、応答を待たずに続けて 3 回変える
- **THEN** 一覧と、用意し直した一覧のサーバの URL は、最後に渡したものである

#### Scenario: パスワードを知らせない

- **WHEN** 2 本の通り道をつなぎ、1 本目からサーバの URL とパスワードを変える
- **THEN** 2 本目の一覧のサーバの URL も新しくなり、本体から 2 本の通り道に送ったメッセージのどれにも、渡したパスワードは含まれない

## MODIFIED Requirements

### Requirement: 同じワークスペースを 2 つ開かない

端末の層は、サーバの URL の文字列と、pinipi の正規化 (NFKC) を通したワークスペースの名前の両方が等しいワークスペースを、2 つ登録 SHALL しない。
そのワークスペースが一覧にあるか (開けなかった項目を含む)、開いている途中か、項目をそのサーバの URL に変えている途中なら、`open` は開かずに `AlreadyOpenError` で reject する。別の通り道からの `open` も同じである。
外している途中なら、`open` は前のハンドルが閉じ終わるのを待ってから開き、待っている間は開いている途中に数える。外している途中の項目は一覧に無い。

#### Scenario: 正規化すると同じ名前

- **WHEN** 名前 `ｗｓ` (全角) のワークスペースを `open` し、同じサーバの URL で名前 `ws` (半角) を `open` する
- **THEN** 2 回目の `open` は `AlreadyOpenError` で reject し、一覧は 1 つのままである

#### Scenario: 開いているワークスペースを開く

- **WHEN** ワークスペースを `open` し、同じサーバの URL と名前で再び `open` する
- **THEN** 2 回目の `open` は `AlreadyOpenError` で reject し、一覧は 1 つのままである

#### Scenario: 開けなかった項目と同じワークスペースを開く

- **WHEN** 用意し直したときにワークスペース DB が無くて開けなかった項目と、同じサーバの URL と名前で `open` する
- **THEN** `open` は `AlreadyOpenError` で reject し、一覧はその開けなかった項目だけである

#### Scenario: 開いている途中に、別の通り道から開く

- **WHEN** 1 本目の通り道でワークスペースを `open` し、その resolve を待たずに、2 本目の通り道で同じサーバの URL と名前で `open` する
- **THEN** 2 本目の `open` は `AlreadyOpenError` で reject し、1 本目の `open` は resolve して、一覧は 1 つになる

#### Scenario: 閉じている途中に、2 つの通り道から開く

- **WHEN** ワークスペースを `open` し、その `remove` を待たずに (ハンドルが閉じている途中に)、1 本目と 2 本目の通り道から同じ設定で続けて `open` する
- **THEN** 先の `open` は前のハンドルが閉じ終わった後に resolve し、後の `open` は `AlreadyOpenError` で reject して、一覧は 1 つになる

#### Scenario: 閉じている途中に開く

- **WHEN** ワークスペースを `open` し、その `remove` を待たずに (ハンドルが閉じている途中に)、同じ設定で再び `open` する
- **THEN** 2 回目の `open` は、前のハンドルが閉じ終わった後に resolve し、前と異なる識別子のハンドルが一覧に加わる

#### Scenario: 変えている途中の URL で開く

- **WHEN** 端末 DB の文を止めてから、項目のサーバの URL を `changeConnection` で変え、その文が止まったところで、新しい URL と同じ名前で `open` する
- **THEN** `open` は `AlreadyOpenError` で reject し、放すと `changeConnection` は resolve して、一覧は 1 つのままである

### Requirement: 一覧の変化の event

端末の層は、項目を一覧に加えたとき (`open`) と除いたとき (`remove` と、本体の端末の層の `close`) と、項目のサーバの URL を変えたとき (`changeConnection`) に、識別子と、加えたか除いたか変えたかを持つ変化の event を出 SHALL す。
event を出す時点で、一覧はその変化を反映している。リスナは登録した側が明示的に外せる。
用意のときに開いた項目と開けなかった項目は、用意が resolve した時点で一覧にあり、加えた event を出さない。

#### Scenario: 開いて外す

- **WHEN** 変化の event のリスナを登録してから、ワークスペースを `open` して `remove` する
- **THEN** リスナは、その識別子の「加えた」と「除いた」の順に 2 回呼ばれ、それぞれの時点で一覧の引き当ての結果が変化と合っている

#### Scenario: 開いて閉じる

- **WHEN** 変化の event のリスナを登録してから、ワークスペースを `open` し、本体の端末の層を `close` する
- **THEN** リスナは、その識別子の「加えた」と「除いた」の順に 2 回呼ばれる

#### Scenario: 接続の設定を変える

- **WHEN** ワークスペースを `open` してから変化の event のリスナを登録し、そのサーバの URL を `changeConnection` で変える
- **THEN** リスナはその識別子の「変えた」で 1 回呼ばれ、その時点で一覧の項目のサーバの URL は新しい

### Requirement: 本体の端末の層を閉じる

本体の側の端末の層の `close` は、閉じた印を立て、途中の `open`・`remove`・`changeConnection` が終わるのを待ち (止めない)、一覧のすべての項目を一覧から除き、開いたハンドルをすべて閉じ、
端末 DB を閉じてから resolve SHALL する。登録とワークスペース DB は消さない。
閉じた印の後に呼んだ `open`・`remove`・`changeConnection` は `TerminalClosedError` で失敗する。画面の側の端末の層は `close` を持たない。
本体の側の端末の層が返すハンドルは、自分を閉じる口を持たない (ハンドルを閉じるのは、端末の層の `remove` と `close` だけ)。
一覧の項目をすべて除いた後に、本体の端末の層が閉じたことを、つないだすべての通り道の向こうに知らせる (閉じた後につないだ通り道には、状態の後に知らせる)。
画面の側の端末の層は、それを受けると閉じた状態になり、閉じたの event を出す。待っている要求は、本体の応答か、境の本体の側を終えたときの最後の知らせで決着する (「境の本体の側を終える」)。
閉じた状態の画面の側の端末の層の `open`・`remove`・`changeConnection`・`createWorkspaceOnServer` は、本体に送らずに `TerminalClosedError` で失敗する。

#### Scenario: 閉じると通り道の向こうのハンドルも閉じる

- **WHEN** ワークスペースを `open` し、本体の端末の層を `close` する
- **THEN** 通り道の向こうのハンドルの接続の状態は閉じたになり、一覧から除かれる

#### Scenario: 閉じると通り道の向こうの端末の層も閉じる

- **WHEN** 通り道の向こうで閉じたの event のリスナを登録し、ワークスペースを `open` してから、本体の端末の層を `close` する
- **THEN** リスナは 1 回呼ばれ、その時点で通り道の向こうの一覧は空である

#### Scenario: 閉じた後につないだ通り道

- **WHEN** 本体の端末の層を `close` してから、2 本目の通り道をつなぐ
- **THEN** 2 本目の画面の側の端末の層は、一覧が空で、閉じた状態である

#### Scenario: 開いている途中に閉じる

- **WHEN** 保存先の口の、ワークスペース DB を作る呼び出しを止めてから、本体の側の端末の層でワークスペースを `open` し、その呼び出しが止まったところで本体の端末の層の `close` を呼んでから放し、
  `open` と `close` を待って、同じ保存先で用意し直す
- **THEN** 本体の側の `open` と `close` は resolve し、`close` の後にそのワークスペース DB を開いた接続は残っておらず、用意し直した一覧にそのワークスペースが開いた状態である

#### Scenario: 外している途中に閉じる

- **WHEN** ワークスペースを `open` し、保存先の口の、ワークスペース DB を消す呼び出しを止めてから `remove` し、その呼び出しが止まったところで本体の端末の層の `close` を呼んでから放し、
  `remove` と `close` を待って、同じ保存先で用意し直す
- **THEN** `remove` と `close` は resolve し、用意し直した一覧は空で、保存先にそのワークスペース DB は無い

#### Scenario: 本体の側のハンドルを閉じる口

- **WHEN** 本体の側の端末の層の一覧から引いたハンドルの `close` を参照する
- **THEN** 型エラーになる

#### Scenario: 閉じた後に開く

- **WHEN** 本体の端末の層を `close` してから、通り道の向こうで `open` する
- **THEN** `open` は `TerminalClosedError` で reject し、保存先にワークスペース DB は作られない

#### Scenario: 閉じた後に本体の側で開く

- **WHEN** 本体の端末の層を `close` してから、本体の側の端末の層で `open` する
- **THEN** `open` は `TerminalClosedError` で reject し、保存先にワークスペース DB は作られない

#### Scenario: 接続の設定を変えている途中に閉じる

- **WHEN** ワークスペースを `open` し、端末 DB の文を止めてから `changeConnection` で URL を変え、その文が止まったところで本体の端末の層の `close` を呼んでから放し、両方を待って、同じ保存先で用意し直す
- **THEN** `changeConnection` と `close` は resolve し、用意し直した一覧の項目のサーバの URL は新しい
