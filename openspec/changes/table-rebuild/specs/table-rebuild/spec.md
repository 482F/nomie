## ADDED Requirements

### Requirement: プラグインの作り直し

プラグインの作り直しは、次の順で行 SHALL う。

1. そのプラグインの表を捨てて今の定義で作り、宣言した索引の提供者 (記録にある宣言と今の宣言の両方) の表から `source` がそのプラグインの行を消し、そのプラグインの形式の記録を消す。これを 1 つのトランザクションで行う
2. ログにあるそのプラグインの operation をすべて (どの状態のものも)、ログの順 (`lamport`, `id`) に、受信した operation の適用 (operation-log の「受信した operation の適用」) と同じ規則で consume し、状態を書き直す
3. waiting の operation が残れば、applied になるものが無くなるまで、そのプラグインの waiting の operation を同じ順に再び consume する
4. そのプラグインの今の形式を記録する

捨てる表は、消す記録の `tables` にある表と、今の定義の表である。他のプラグインの表と operation の状態は変えない。

#### Scenario: 状態を求め直す

- **WHEN** 他のユーザの編集で ignored になる operation を含む message の operation を受信したワークスペースを閉じ、ワークスペース DB の message の形式の記録を今の形式と違う値に書き換えて、同じ保存先から開き直す
- **THEN** message の operation の状態とテーブルは、閉じる前と同じで、同じ operation をログの順に受信した端末と同じである

#### Scenario: broken だった operation

- **WHEN** 版が 1 の item の端末で、版 2 の `addItem` を受信して broken にしたあと、版 2 の item の定義で同じ保存先から開き直す
- **THEN** item は作り直され、その operation は applied になる

#### Scenario: 他のプラグインは変わらない

- **WHEN** tag と message を読み込んだワークスペースで、message を作り直す
- **THEN** tag の表と、tag の operation の状態と、searchable の表の `source` が `tag` の行は変わらない

### Requirement: 途中で止まった作り直し

作り直しが手順 1 の後、手順 4 の前で止まったワークスペース DB は、次に開くときに、そのプラグインを作り直 SHALL す (記録が無く、ログにそのプラグインの operation があるため。db-format を参照)。

#### Scenario: 記録を消したところで閉じる

- **WHEN** message の operation のあるワークスペースを閉じ、ワークスペース DB から message の形式の記録を消して、同じ保存先から開き直す
- **THEN** そのワークスペースは開いた状態で、message は作り直され、message の記録がある

### Requirement: 作り直しは公開面の処理より先に行う

開くときの照合で作り直すと決めたプラグイン (db-format を参照) の手順 2〜4 は、plugin-runtime が、operation の記録・適用・判定と同じ列 (排他) で行う処理
(手元の operator・`can`・公開面の core の読み取り・受信した operation の適用・未適用の operation の再試行) のうち最初のものの始めに、その処理より先に行 SHALL う。

#### Scenario: 開いた直後の読み取り

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、最初に公開面の `core.getTimeline` を呼ぶ
- **THEN** 結果は作り直した後の message を含む

### Requirement: 作り直しの通知

作り直しでは、plugin-runtime は `applied` を出さ SHALL ない。`broken` は、受信した operation の適用と同じ規則で出す。
作り直しを含む処理の 1 回の呼び出しの後で、作り直したプラグインの名前を、その呼び出しで applied になった operation のプラグインの名前とあわせて重なりを除き、`changed` で 1 回出す。
作り直しで状態とテーブルが変わらなくても、作り直したプラグインの名前を載せる。

#### Scenario: 開いた後の作り直し

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、`retryUnapplied` で作り直す
- **THEN** `applied` は出ず、`changed` が `plugins: ['message']` で 1 回出る

### Requirement: 実行時の作り直し

consumer が `RebuildRequiredError` を投げると、plugin-runtime は、受信した operation の適用 (再試行を含む) では、その operation の consume による変更をロールバックし、同じ排他の中でそのプラグインを作り直 SHALL す。
同じ呼び出しで適用する残りの operation のうち、そのプラグインのものは、作り直しで状態が決まったので consume しない。
作り直しの手順 2〜3 の中で投げたら、その operation は broken とする (作り直しを繰り返さない)。手元の operator では、ほかの例外と同じく全体をロールバックして reject する。
`RebuildRequiredError` は `WaitingError` と同じくクラスとして export する。

#### Scenario: 前の operation が後から届く

- **WHEN** mallory の `post` と `delete` を受信して applied にした端末が、同じ messageId でログの順で前の bob の `post` を受信する
- **THEN** message は作り直され、投稿者は bob で、mallory の `delete` は ignored で、bob の `post` は applied である

#### Scenario: replay の中で投げる

- **WHEN** consume で常に `RebuildRequiredError` を投げるテスト用のプラグインの operation を受信する
- **THEN** プラグインは 1 回だけ作り直され、その operation は broken になる
