# Spec Delta

## MODIFIED Requirements

### Requirement: 本体の端末の層を閉じる

本体の側の端末の層の `close` は、閉じた印を立て、途中の `open` と `remove` が終わるのを待ち (止めない)、一覧のすべての項目を一覧から除き、開いたハンドルをすべて閉じ、
端末 DB を閉じてから resolve SHALL する。登録とワークスペース DB は消さない。
閉じた印の後に呼んだ `open` と `remove` は `TerminalClosedError` で失敗する。画面の側の端末の層は `close` を持たない。
本体の側の端末の層が返すハンドルは、自分を閉じる口を持たない (ハンドルを閉じるのは、端末の層の `remove` と `close` だけ)。
一覧の項目をすべて除いた後に、本体の端末の層が閉じたことを、つないだすべての通り道の向こうに知らせる (閉じた後につないだ通り道には、状態の後に知らせる)。
画面の側の端末の層は、それを受けると閉じた状態になり、閉じたの event を出す。待っている要求は、本体の応答か、境の本体の側を終えたときの最後の知らせで決着する (「境の本体の側を終える」)。
閉じた状態の画面の側の端末の層の `open`・`remove`・`createWorkspaceOnServer` は、本体に送らずに `TerminalClosedError` で失敗する。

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

## ADDED Requirements

### Requirement: 用意の結果を通り道の向こうに知らせる

本体の側は、端末の層の用意が終わる前でも通り道をつなげ SHALL る。用意が resolve したら、つないだ通り道に本体の今の状態を送る (「通り道の向こうから使う」)。
用意が reject したら、理由が `TerminalClosedError` なら本体の端末の層が閉じたことを、それ以外なら用意の失敗とその原因を、つないだすべての通り道と、その後につないだ通り道に知らせる。
原因は、形式の変化 (db-format を参照。違った持ち主を持つ) か、その他の失敗 (名前と message) で、開けなかった登録の理由と同じ規則で決める。
画面の側のつなぐ処理は、状態を受け取る前に用意の失敗を受けたら `TerminalSetupFailedError` (原因を持つ) で、閉じたことを受けたら `TerminalClosedError` で reject する。
`TerminalClosedError` と `ResultUnknownError` は、画面と本体の両方が使うエラーのクラスで、要求の失敗として境を越えると同じクラスに作り直される。

#### Scenario: 端末 DB の形式の変化

- **WHEN** 本体の端末の層を用意して閉じ、端末 DB の登録の表の形式の記録を今の形式と違う値に書き換えてから、同じ保存先で用意し、通り道の向こうでつなぐ
- **THEN** つなぐ処理は `TerminalSetupFailedError` で reject し、その原因は形式の変化で、違った持ち主は端末 DB の登録の表である

#### Scenario: 用意の失敗の後につないだ通り道

- **WHEN** 端末 DB の形式の記録を書き換えた保存先で用意し、用意が reject した後に、2 本目の通り道をつなぐ
- **THEN** 2 本目のつなぐ処理も `TerminalSetupFailedError` で reject する

#### Scenario: 用意が閉じたことで終わる

- **WHEN** 端末 DB を開くと `TerminalClosedError` で失敗する保存先の口で用意し、通り道の向こうでつなぐ
- **THEN** つなぐ処理は `TerminalClosedError` で reject する

#### Scenario: 用意の前につないだ通り道

- **WHEN** 保存先の口の、端末 DB を開く呼び出しを止めてから用意し、通り道の向こうでつないでから、止めた呼び出しを放す
- **THEN** つなぐ処理は resolve し、一覧は空である

### Requirement: 境の本体の側を終える

境の本体の側は `end` を持ち SHALL つ。`end` は新しい要求を受けるのをやめ、受けた要求に応答し終えてから、つないだすべての通り道に最後の知らせを送って resolve する。
画面の側の端末の層は、最後の知らせを受けると、待っているすべての要求 (ハンドルの要求も) を `TerminalClosedError` で reject し、閉じた状態になる。
通り道は送った順に届くので、本体が応答した要求は応答で決着し、残る要求は本体が実行していない。

#### Scenario: 終える途中の要求

- **WHEN** 本体の側で core の要求の処理を止めておき、画面の側から core を呼び、本体の側がその要求を受けてから `end` を呼ぶ
- **THEN** 止めた処理を放すまで `end` は resolve せず、放すと core の呼び出しは本体の応答で resolve し、`end` も resolve する

#### Scenario: 終えた後に着いた要求

- **WHEN** 本体の側で `end` を呼び、それが resolve した後に、最後の知らせを受ける前の画面の側から開いたハンドルの operator を呼ぶ
- **THEN** operator の呼び出しは `TerminalClosedError` で reject し、本体の側では実行されない
