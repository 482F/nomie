# Spec Delta

## MODIFIED Requirements

### Requirement: 手元で生成した operation のユーザ

手元で生成した operation の `user` には、同じワークスペースの DI スコープのログイン中のユーザ (current-user) の、公開面の operator を呼んだ時点の値を付け SHALL る。
operator を呼んでから記録するまでの間にログイン中のユーザが切り替わっても、呼んだ時点の値を付ける (公開面の `can` が呼んだ時点の値で判定するのと同じ)。
ただし、user を指定して記録する内部の口 (builtin-user のログインの `register` だけが使う) で記録する operation には、指定した値を付ける。
どちらの場合も、付ける値が null か handle の規則に合う文字列でなければ、記録せずに失敗する。
1 回の記録で生成した複数の operation には、同じ値を付ける。ログイン中のユーザの初期値を渡さずに用意し、設定もしていなければ null を付ける。

#### Scenario: user

- **WHEN** ログイン中のユーザを `alice` にして operation を生成し、`bob` に切り替えてから、もう 1 つ operation を生成する
- **THEN** 1 つ目の operation の `user` は `alice`、2 つ目は `bob` である

#### Scenario: ログインしていない

- **WHEN** ログイン中のユーザの初期値を渡さずにスコープを用意し、設定もせずに operation を生成する
- **THEN** その operation の `user` は null である

#### Scenario: 1 回の呼び出しで生成した複数の operation の user

- **WHEN** ログイン中のユーザが `alice` の端末で label の `saveLabel` を呼び、label と tag の 2 つの operation が生成される
- **THEN** どちらの operation の `user` も `alice` である

#### Scenario: 規則に合わない user

- **WHEN** user を指定して記録する内部の口で、`Alice` を user にして operation を記録する
- **THEN** 記録せずに失敗し、ログは変わらない

#### Scenario: 呼んでから記録するまでの切り替え

- **WHEN** ログイン中のユーザが `alice` の端末で、consume の中で外から与えた Promise を待つ operator を呼び、待っている間に同じ端末で tag の operator を呼び、ログイン中のユーザを `bob` に切り替えてから Promise を解決する
- **THEN** 後から呼んだ tag の operation の `user` は `alice` である

## ADDED Requirements

### Requirement: ログを閉じる

ログの `close()` を呼んだ後に `exclusive` に渡した処理は、始めずに `WorkspaceClosedError` で失敗 SHALL する。
`close()` を呼ぶ前に `exclusive` に渡した処理は、順に実行する。`close()` は、それらが終わってから resolve する。2 回目以降の `close()` は、1 回目と同じときに resolve する。

#### Scenario: 閉じる前に渡した処理

- **WHEN** 外から与えた Promise を待つ処理を `exclusive` に渡し、続けてもう 1 つの処理を渡してから `close()` を呼び、その後で Promise を解決する
- **THEN** 2 つの処理はどちらも実行され、`close()` は 2 つ目の処理が終わった後に resolve する

#### Scenario: 閉じた後に渡した処理

- **WHEN** `close()` を呼んだ後に、処理を `exclusive` に渡す
- **THEN** その処理は実行されず、`exclusive` は `WorkspaceClosedError` で reject する
