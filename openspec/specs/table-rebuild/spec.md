# table-rebuild Specification

## Purpose

TBD - created by archiving change table-rebuild. Update Purpose after archive.

## Requirements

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

### Requirement: 作り直しで捨てるもの

作り直しの始めで捨てる表は、書き換える前の記録 (印なら印) の `tables` にある表と、今の定義の表で SHALL ある。他のプラグインの表と、他のプラグインの operation の状態は変えない。

#### Scenario: 他のプラグインは変わらない

- **WHEN** tag と message を読み込んだワークスペースで、message を作り直す
- **THEN** tag の表と、tag の operation の状態と、searchable の表の `source` が `tag` の行は変わらない

### Requirement: 途中で止まった作り直し

作り直しの始めで書く印は、JSON のオブジェクト `{ rebuilding: { bodies, tables, indexes } }` で SHALL ある。
`bodies` は書き換える前の記録の `bodies` (前の記録も印なら、その `bodies`)、`tables` は捨てた表と作った表の SQL の名前の一覧、`indexes` は書き換える前の記録と今の宣言の索引の提供者の名前の一覧とする。
印は今の形式と等しくないので、作り直しの終わりの前で止まったワークスペース DB は、次に開くときに、そのプラグインを作り直す (db-format を参照)。
そのとき、印の `tables` の表を捨て、印の `indexes` の提供者から行を消す。

#### Scenario: 始めのあとで閉じる

- **WHEN** message の operation のあるワークスペースを閉じ、ワークスペース DB の message の記録を、作り直しの始めが書く印に書き換え、印の `tables` に無い名前の表を 1 つ足して印の `tables` に加え、同じ保存先から開き直す
- **THEN** そのワークスペースは開いた状態で、message は作り直され、足した表は無く、message の記録は今の形式である

### Requirement: 作り直しは公開面の処理より先に行う

開くときの照合で作り直すと決めたプラグイン (db-format を参照) の手順 2〜4 は、plugin-runtime が、operation の記録・適用・判定と同じ列 (排他) で行う処理
(手元の operator・`can`・公開面の core の読み取り・`watch` の読む関数の core の読み取り・受信した operation の適用・未適用の operation の再試行) のうち最初のものの始めに、その処理より先に行 SHALL う。

#### Scenario: 開いた直後の読み取り

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、最初に公開面の `core.getTimeline` を呼ぶ
- **THEN** 結果は作り直した後の message を含む

### Requirement: 作り直しの通知

作り直しでは、plugin-runtime は `applied` を出さ SHALL ない。`broken` は、手順 2〜4 を確定した後に、受信した operation の適用と同じ規則で、broken になった順に出す。
作り直しを含む処理の 1 回の呼び出しの後で、作り直したプラグインの名前を、その呼び出しで applied になった operation のプラグインの名前とあわせて重なりを除き、`changed` で 1 回出す。
作り直しで状態とテーブルが変わらなくても、作り直したプラグインの名前を載せる。

#### Scenario: 開いた後の作り直し

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、`retryUnapplied` で作り直す
- **THEN** `applied` は出ず、`changed` が `plugins: ['message']` で 1 回出る

### Requirement: 実行時の作り直し

consumer が `RebuildRequiredError` を投げると、plugin-runtime は、受信した operation の適用 (再試行を含む) では、その operation の consume による変更だけを取り消し、
その周の適用を確定した後に、同じ排他の中でそのプラグインを作り直 SHALL す。
同じ周の残りの operation のうち、そのプラグインのものは、作り直しで状態が決まるので consume しない。ほかのプラグインの operation の適用は続ける。
作り直しの手順 2〜3 の中で投げたら、その operation は broken とする (作り直しを繰り返さない)。手元の operator では、ほかの例外と同じく全体をロールバックして reject する。
allow が `RebuildRequiredError` を投げたら、ふつうの例外として扱う (受信では broken、`can` では reject)。
`RebuildRequiredError` は `WaitingError` と同じくクラスとして export する。

#### Scenario: 前の operation が後から届く

- **WHEN** mallory の `post` と `delete` を受信して applied にした端末が、同じ messageId でログの順で前の bob の `post` を受信する
- **THEN** message は作り直され、投稿者は bob で、mallory の `delete` は ignored で、bob の `post` は applied である

#### Scenario: replay の中で投げる

- **WHEN** consume で常に `RebuildRequiredError` を投げるテスト用のプラグインの operation を受信する
- **THEN** プラグインは 1 回だけ作り直され、その operation は broken になる

#### Scenario: ほかのプラグインの operation と一緒に届く

- **WHEN** tag の operation、message の作り直しを求める `post`、別の tag の operation の順に、1 回で受信する
- **THEN** 2 つの tag の operation は applied になって 1 件ずつ `applied` で通知され、message は 1 回だけ作り直され、`changed` は `tag` と `message` を載せて 1 回だけ出る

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
