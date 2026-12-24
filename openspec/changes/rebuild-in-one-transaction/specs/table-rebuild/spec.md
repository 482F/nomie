## MODIFIED Requirements

### Requirement: プラグインの作り直し

プラグインの作り直しは、次の順で行 SHALL う。

1. 始め: そのプラグインの表を捨てて今の定義で作り、宣言した索引の提供者 (記録にある宣言と今の宣言の両方) の表から `source` がそのプラグインの行を消し、
   そのプラグインの形式の記録を作り直しの途中の印 (「途中で止まった作り直し」) に書き換える。これを 1 つのトランザクションで行う
2. ログにあるそのプラグインの operation をすべて (どの状態のものも)、ログの順 (`lamport`, `id`) に、受信した operation の適用 (operation-log の「受信した operation の適用」) と同じ規則で consume し、状態を書き直す
3. waiting の operation が残れば、applied になるものが無くなるまで、そのプラグインの waiting の operation を同じ順に再び consume する
4. 終わり: そのプラグインの今の形式を記録する

手順 2〜4 は、手順 1 とは別の、1 つのトランザクションで行う (operation と waiting の周の数によらない)。その中で 1 件の consume が失敗したら、その operation による変更だけを取り消し、続く operation の consume を止めない。

#### Scenario: 状態を求め直す

- **WHEN** 他のユーザの編集で ignored になる operation を含む message の operation を受信したワークスペースを閉じ、ワークスペース DB の message の形式の記録を今の形式と違う値に書き換えて、同じ保存先から開き直す
- **THEN** message の operation の状態とテーブルは、閉じる前と同じで、同じ operation をログの順に受信した端末と同じである

#### Scenario: broken だった operation

- **WHEN** 版が 1 の item の端末で、版 2 の `addItem` を受信して broken にしたあと、版 2 の item の定義で同じ保存先から開き直す
- **THEN** item は作り直され、その operation は applied になる

#### Scenario: 途中の operation の consume が失敗する

- **WHEN** consume の途中で例外を投げるもの、外部キーに違反するもの、allow で拒否されるもの、参照先を待つものを、適用できる operation の間に含むプラグインを作り直す
- **THEN** 失敗した operation の変更は残らず、適用できる operation はすべて applied で、どの operation の状態も、同じ operation を受信したときと同じである

#### Scenario: 確定の回数

- **WHEN** waiting の周が 2 周以上要る、200 件を超える operation を持つプラグインを作り直す
- **THEN** 確定は、手順 1 と手順 2〜4 の 2 回だけである

### Requirement: 作り直しの通知

作り直しでは、plugin-runtime は `applied` を出さ SHALL ない。`broken` は、手順 2〜4 を確定した後に、受信した operation の適用と同じ規則で、broken になった順に出す。
作り直しを含む処理の 1 回の呼び出しの後で、作り直したプラグインの名前を、その呼び出しで applied になった operation のプラグインの名前とあわせて重なりを除き、`changed` で 1 回出す。
作り直しで状態とテーブルが変わらなくても、作り直したプラグインの名前を載せる。

#### Scenario: 開いた後の作り直し

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、`retryUnapplied` で作り直す
- **THEN** `applied` は出ず、`changed` が `plugins: ['message']` で 1 回出る

## ADDED Requirements

### Requirement: 作り直しの失敗

手順 2〜4 が、1 件の consume の失敗でない理由 (確定の失敗、1 件の変更を取り消せなかったこと、SQLite によるトランザクションの取り消しなど) で失敗したら、plugin-runtime は、手順 2〜4 の変更をすべて取り消し、`broken` を出さず、
その作り直しを行った処理を失敗 SHALL させる。
1 件の変更を取り消せなかったときのエラーは、その 1 件の consume の失敗を文言と原因に含む。そのプラグインは、次に排他に入る処理の始めに、手順 1 から作り直す。

#### Scenario: 確定が失敗する

- **WHEN** broken になる operation を含むプラグインの作り直しで、手順 2〜4 の確定が 1 回失敗する
- **THEN** 作り直しを行った処理は失敗し、そのプラグインの表は空で、`broken` は出ず、次の処理で作り直されて、`broken` が出る

#### Scenario: 1 件の変更を取り消せない

- **WHEN** broken になる operation の変更の取り消しが 1 回失敗する
- **THEN** 作り直しを行った処理は失敗し、その operation の変更は保存されず、次の処理で始めから作り直される

#### Scenario: SQLite がトランザクションを取り消す

- **WHEN** 作り直しの途中の consume の中で、SQLite がトランザクションごと取り消す
- **THEN** 作り直しを行った処理は失敗し、それより後の operation の変更は保存されず、次の処理ですべての operation から作り直される
