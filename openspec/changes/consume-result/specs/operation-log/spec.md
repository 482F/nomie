# Spec Delta

## ADDED Requirements

### Requirement: operation の状態

ログの各 operation は、状態 `applied` `ignored` `waiting` `broken` のどれか 1 つを持 SHALL つ。
applied と ignored は適用済み、waiting と broken は未適用である。
手元で生成した operation は applied で記録し、受信した operation は waiting で記録してから適用を試みる。
未適用の一覧は (`lamport`, `id`) の順に返し、状態で絞り込める。

#### Scenario: 記録した直後の状態

- **WHEN** 手元の operator で operation を記録し、別の operation を受信して記録だけを行う
- **THEN** 前者は applied、後者は waiting である

#### Scenario: 未適用の一覧の絞り込み

- **WHEN** waiting の operation と broken の operation がログにある状態で、waiting だけの未適用の一覧を求める
- **THEN** waiting の operation だけが返る

### Requirement: 適用の通知

plugin-runtime は、operation を適用 (applied) してコミットしたあとで、適用した operation の一覧と出どころ (`origin`) を `applied` で通知 SHALL する。
手元の operator は 1 回の呼び出しで生成したすべての operation を `origin: 'local'` で 1 回通知し、
受信した operation (再試行で後から適用したものを含む) は 1 件のコミットごとに `origin: 'received'` で通知する。
ignored になったものと、失敗したものは通知しない。同期の仕組みは `origin: 'local'` の通知を受けて配布する (operation-sync を参照)。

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

## MODIFIED Requirements

### Requirement: 受信した operation の適用

受信した operation は、ログに記録したうえで、1 件ずつ consume SHALL する。
1 件の consume とその operation の状態の更新は 1 つのトランザクションで行い、consume の結果で状態を次のように決める。

- consume が成功した: applied
- allow で拒否した (operation-permission を参照): ignored。consumer は呼ばない
- consumer か allow が `WaitingError` を投げた: その operation による変更をロールバックし、waiting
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
- **THEN** その operation は ignored になり、未適用の一覧に現れず、再試行されない

### Requirement: 未適用の operation の再試行

新しく受信した operation のうち 1 件以上が applied になったあと、waiting の operation を `lamport` と `id` の順に再び consume SHALL する。
その 1 周で 1 件以上が applied になったら、waiting の operation をもう 1 周試し、applied になるものが無くなるまで繰り返す。
明示的に再試行を求められたとき (`retryUnapplied`。起動時など) は、waiting と broken の両方を同じ順に再び consume し、そのあとで同じく waiting を繰り返し試す。
再試行の結果の状態は「受信した operation の適用」と同じ規則で決める。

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

### Requirement: 新しすぎる版の operation の保持

受信した operation の consume が、新しすぎる operation であることが分かるエラーで失敗した場合は、broken として operation を未適用でログに残 SHALL す。
ログに残るので、取り寄せの応答で他の端末にも返る (中継される)。その type の版を読み込んだ端末は、受け取って適用できる。
同じ端末でプラグインを新しくした後は、`retryUnapplied` で適用できる。

#### Scenario: 新しすぎる版の中継

- **WHEN** item の `addItem` の版が 1 の端末 B が、版 2 の端末 A から `addItem` の版 2 の operation を受信し、そのあとで版 2 の端末 C が B から取り寄せる
- **THEN** B ではその operation が broken として未適用でログに残り、新しすぎることが分かるエラーが `broken` で通知され、C はその operation を受信して適用する
