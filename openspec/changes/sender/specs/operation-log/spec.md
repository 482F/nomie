## MODIFIED Requirements

### Requirement: 適用の通知

plugin-runtime は、operation を適用 (applied) してコミットしたあとで、適用した operation の一覧と出どころ (`origin`) を `applied` で通知 SHALL する。
手元の operator は 1 回の呼び出しで生成したすべての operation を `origin: 'local'` で 1 回通知し、
受信した operation (再試行で後から適用したものを含む) は、その周を確定した後に、applied になった順に 1 件ずつ `origin: 'received'` で通知する。
投函口から取り込んだ operation (drop-intake) は、受信と同じく 1 件ずつ `origin: 'dropped'` で通知する。
ignored になったものと、失敗したものは通知しない。プラグインの作り直しで applied になったものも通知しない (table-rebuild を参照)。同期の仕組みは `origin: 'local'` と `origin: 'dropped'` の通知を受けて配布する (operation-sync を参照)。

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

#### Scenario: 取り込んだ operation の通知

- **WHEN** 投函口から取り込んだ operation が applied になる
- **THEN** その operation が `origin: 'dropped'` で通知され、同期の仕組みが接続中の ally に配る
