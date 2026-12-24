## MODIFIED Requirements

### Requirement: 受信した operation の適用

受信した operation は、ログに記録したうえで、1 件ずつ consume SHALL する (プラグインの作り直しでの consume し直しは、table-rebuild を参照)。
受信した operation の 1 周の適用は、記録とは別の 1 つのトランザクションで行う (operation の数によらない)。
その中で、1 件の consume とその operation の状態の更新をまとめて残すか取り消し、consume の結果で状態を次のように決める。

- consume が成功した: applied
- allow で拒否した (operation-permission を参照): ignored。consumer は呼ばない
- consumer か allow が `WaitingError` を投げた: その operation による変更だけを取り消し、waiting
- consumer が `RebuildRequiredError` を投げた: その operation による変更だけを取り消し、そのプラグインを作り直す (table-rebuild の「実行時の作り直し」)
- それ以外の例外 (新しすぎる operation を含む): その operation による変更だけを取り消し、broken。operation とエラーを `broken` で通知する

失敗しても、続く operation の適用は止めない。`broken` は、その周を確定した後に、broken になった順に出す。waiting では通知しない。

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

#### Scenario: 確定の回数

- **WHEN** waiting の周が 2 周以上要る複数の operation を、1 回で受信する (作り直しは含まない)
- **THEN** 確定は、記録の 1 回と、適用の周ごとに 1 回だけである

### Requirement: 未適用の operation の再試行

新しく受信した operation のうち 1 件以上が applied になったあと、waiting の operation を `lamport` と `id` の順に再び consume SHALL する。
その 1 周で 1 件以上が applied になったら、waiting の operation をもう 1 周試し、applied になるものが無くなるまで繰り返す。
明示的に再試行を求められたとき (`retryUnapplied`。起動時など) は、waiting と broken の両方を同じ順に再び consume し、そのあとで同じく waiting を繰り返し試す。
再試行の結果の状態は「受信した operation の適用」と同じ規則で決める。
再試行の周も、受信した operation の適用と同じく、周ごとに 1 つのトランザクションで行う。

#### Scenario: 参照先が後から届く

- **WHEN** ある operation が、まだ届いていない operation の結果を前提としているため `WaitingError` で waiting になり、そのあとで前提の operation を受信する
- **THEN** 前提の operation の適用後に再試行され、待っていた operation も applied になる

#### Scenario: broken は受信では再試行しない

- **WHEN** broken の operation がログにある状態で、別の operation を受信して適用する
- **THEN** broken の operation は consume されない

#### Scenario: 明示的な再試行

- **WHEN** broken の operation の consume が成功するようになってから `retryUnapplied` を呼ぶ
- **THEN** その operation は applied になる

#### Scenario: 待っている operation どうしの前後

- **WHEN** `lamport` の小さい operation A が、`lamport` の大きい operation B の結果を待ち、B が新しく受信した operation C を待っている状態で C を受信する
- **THEN** C の適用後の再試行で、B が applied になり、続く周で A も applied になる

### Requirement: 適用の通知

plugin-runtime は、operation を適用 (applied) してコミットしたあとで、適用した operation の一覧と出どころ (`origin`) を `applied` で通知 SHALL する。
手元の operator は 1 回の呼び出しで生成したすべての operation を `origin: 'local'` で 1 回通知し、
受信した operation (再試行で後から適用したものを含む) は、その周を確定した後に、applied になった順に 1 件ずつ `origin: 'received'` で通知する。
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

#### Scenario: 通知の時点

- **WHEN** 2 つの operation を 1 回で受信し、1 つ目の `applied` の通知を受けた時点で、2 つの operation の状態を見る
- **THEN** どちらも applied で、確定している

## ADDED Requirements

### Requirement: まとめた確定の失敗

受信した operation の適用か再試行の 1 周のトランザクションが、1 件の consume の失敗でない理由 (確定の失敗、1 件の変更を取り消せなかったこと、SQLite によるトランザクションの取り消しなど) で失敗したら、
plugin-runtime は、その周の変更をすべて取り消し、その周の operation を 1 件ずつのトランザクションで適用し直 SHALL す。
1 件のトランザクションでも失敗した operation は broken にし、その失敗を `broken` で通知する。取り消した周の分は通知しない。
プラグインの作り直しは、この要件に当たらない (table-rebuild の「作り直しの失敗」)。

#### Scenario: 確定が 1 回失敗する

- **WHEN** 適用できる 2 つの operation と、consume が例外を投げる operation を 1 回で受信し、まとめた確定が 1 回失敗する
- **THEN** 適用できる 2 つは applied、残りは broken になり、`applied` は 2 回、`broken` は 1 回だけ通知される

#### Scenario: 1 件の変更を取り消せない

- **WHEN** 適用できる 2 つの operation と、consume が途中で例外を投げる operation を 1 回で受信し、変更の取り消しが 1 回失敗する
- **THEN** 失敗した operation の変更は残らず、適用できる 2 つは applied になる

#### Scenario: 容量が足りない

- **WHEN** 200 件の waiting の operation のうち一部しか入らない空きで、`retryUnapplied` を呼ぶ
- **THEN** `retryUnapplied` は失敗せず、入る分は applied、残りは broken になる。空きができた後の `retryUnapplied` で、すべて applied になる
