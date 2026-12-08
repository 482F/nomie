# Spec Delta

## MODIFIED Requirements

### Requirement: 手元の operator の拒否

公開面の `operator` は、生成した operation を記録して consume するトランザクションの中で、各 operation の consumer を呼ぶ前に、その type の allow を、
記録に付けた `user` (operator を呼んだ時点のログイン中のユーザ。ログインの `register` では、ログインする handle) で評価 SHALL する。混ざった他のプラグインの operation も含めて 1 つでも偽なら、記録と consume をすべてロールバックし、
拒否であることが分かるエラーで reject する。何も配布せず、適用の通知も出さない。

#### Scenario: 拒否された operator

- **WHEN** 現在のユーザが、allow で拒否される operation を出す `operator` を呼ぶ
- **THEN** `operator` は拒否であることが分かるエラーで reject し、ログにもテーブルにも何も残らない

#### Scenario: 混ざった operation の拒否

- **WHEN** 先頭の operation は許可され、混ざった依存先のプラグインの operation が拒否される `operator` を呼ぶ
- **THEN** `operator` は reject し、先頭の operation による変更もテーブルに残らず、どちらもログに記録されない
