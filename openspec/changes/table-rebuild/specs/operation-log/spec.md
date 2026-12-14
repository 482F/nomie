## MODIFIED Requirements

### Requirement: 受信した operation の適用

受信した operation は、ログに記録したうえで、1 件ずつ consume SHALL する (プラグインの作り直しでの consume し直しは、table-rebuild を参照)。
1 件の consume とその operation の状態の更新は 1 つのトランザクションで行い、consume の結果で状態を次のように決める。

- consume が成功した: applied
- allow で拒否した (operation-permission を参照): ignored。consumer は呼ばない
- consumer か allow が `WaitingError` を投げた: その operation による変更をロールバックし、waiting
- consumer が `RebuildRequiredError` を投げた: その operation による変更をロールバックし、そのプラグインを作り直す (table-rebuild の「実行時の作り直し」)
- それ以外の例外 (新しすぎる operation を含む): その operation による変更をロールバックし、broken。operation とエラーを `broken` で通知する

失敗しても、続く operation の適用は止めない。waiting では通知しない。

#### Scenario: 一部の consume が失敗する

- **WHEN** 3 つの operation を受信し、2 つ目の consume が `WaitingError` 以外の例外で失敗する
- **THEN** 1 つ目と 3 つ目は applied になり、2 つ目は broken として未適用でログに残り、2 つ目による変更はテーブルに残らない

#### Scenario: 失敗の通知

- **WHEN** 受信した operation の consume が `WaitingError` 以外の例外で失敗する
- **THEN** 失敗した operation とエラーが `broken` で通知される

#### Scenario: 参照先が未着

- **WHEN** 受信した operation の consumer が `WaitingError` を投げる
- **THEN** その operation は waiting として未適用でログに残り、その operation による変更はテーブルに残らず、`broken` は通知されない

#### Scenario: 拒否された operation

- **WHEN** 受信した operation が allow で拒否される
- **THEN** その operation は ignored になり、未適用の一覧に現れず、再試行されない (そのプラグインを作り直すときだけ consume し直す)

### Requirement: 適用の通知

plugin-runtime は、operation を適用 (applied) してコミットしたあとで、適用した operation の一覧と出どころ (`origin`) を `applied` で通知 SHALL する。
手元の operator は 1 回の呼び出しで生成したすべての operation を `origin: 'local'` で 1 回通知し、
受信した operation (再試行で後から適用したものを含む) は 1 件のコミットごとに `origin: 'received'` で通知する。
ignored になったものと、失敗したものは通知しない。プラグインの作り直しで applied になったものも通知しない (table-rebuild を参照)。同期の仕組みは `origin: 'local'` の通知を受けて配布する (operation-sync を参照)。

#### Scenario: 手元の operator の通知

- **WHEN** 2 つの operation を生成する `operator` を呼んで成功する
- **THEN** その 2 つの operation が `origin: 'local'` で 1 回だけ通知される

#### Scenario: 受信した operation の通知

- **WHEN** 2 つの operation を受信して両方を適用する
- **THEN** 1 件ずつ、`origin: 'received'` で 2 回通知される

#### Scenario: 待っていた operation の通知

- **WHEN** waiting で残っていた operation が、参照先の受信の後の再試行で適用される
- **THEN** その operation が `origin: 'received'` で通知される

#### Scenario: 拒否と失敗は通知しない

- **WHEN** 受信した operation が ignored、waiting、broken のどれかになる
- **THEN** `applied` は通知されない
