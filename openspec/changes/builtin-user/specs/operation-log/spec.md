# Spec Delta

## MODIFIED Requirements

### Requirement: 手元で生成した operation のユーザ

手元で生成した operation の `user` には、同じワークスペースの DI スコープのログイン中のユーザ (current-user) の、記録する時点の値を付け SHALL る。
1 回の記録で生成した複数の operation には、同じ値を付ける。ログイン中のユーザの初期値を渡さずに用意し、設定もしていなければ null を付ける。

#### Scenario: user

- **WHEN** ログイン中のユーザを `alice` にして operation を生成し、`bob` に切り替えてから、もう 1 つ operation を生成する
- **THEN** 1 つ目の operation の `user` は `alice`、2 つ目は `bob` である

#### Scenario: user の関数を渡さない

- **WHEN** ログイン中のユーザの初期値を渡さずにスコープを用意し、設定もせずに operation を生成する
- **THEN** その operation の `user` は null である

#### Scenario: 1 回の呼び出しで生成した複数の operation の user

- **WHEN** ログイン中のユーザが `alice` の端末で label の `saveLabel` を呼び、label と tag の 2 つの operation が生成される
- **THEN** どちらの operation の `user` も `alice` である
