# Spec Delta

## Purpose

端末が生成・受信した operation を、ワークスペース DB にログとして保持する。
operation に端末間で共通の識別子と順序の情報を付け、重複なく適用し、他の端末との差分を求められるようにする。

## ADDED Requirements

### Requirement: operation の付帯情報

ログに記録する operation は、プラグインが生成した `plugin` / `type` / `body` に加えて、次の付帯情報を持 SHALL つ。

- `id`: UUIDv7。operation を一意に表す
- `lamport`: Lamport タイムスタンプ
- `actor`: operation を生成した端末の actorId
- `seq`: (`plugin`, `actor`) ごとに 1 から始まる連番

付帯情報は端末間で operation を受け渡しても変わらない。

#### Scenario: 手元で生成した operation の付帯情報

- **WHEN** actorId が X の端末で、tag の operation を初めて生成する
- **THEN** その operation の `actor` は X、`seq` は 1 で、`id` は UUIDv7 の形式である

#### Scenario: プラグインごとの連番

- **WHEN** 同じ端末で tag の operation を 2 つ、searchable の operation を 1 つ生成する
- **THEN** tag の operation の `seq` は 1, 2、searchable の operation の `seq` は 1 になる

### Requirement: actorId は外から渡す

ログは actorId を自身で生成・保存せず、生成時に外から渡された値を使 SHALL う。
ワークスペース DB には、どの actor が自分であるかを保存しない (端末固有の情報をワークスペース DB に持たない)。

#### Scenario: 渡された actorId の使用

- **WHEN** actorId Y を渡してログを用意し、operation を生成する
- **THEN** 生成された operation の `actor` は Y である

### Requirement: Lamport タイムスタンプ

手元で生成する operation の `lamport` は、その時点でログにあるすべての operation の `lamport` の最大値より大き SHALL い。
1 回の operator の呼び出しで複数の operation を生成した場合、生成した順に `lamport` が大きくなる。
受信した operation の `lamport` は書き換えない。

#### Scenario: 受信した operation より後の operation

- **WHEN** `lamport` が 10 の operation を受信して記録したあとで、手元で operation を生成する
- **THEN** 生成した operation の `lamport` は 10 より大きい

#### Scenario: 1 回の呼び出しで生成した複数の operation

- **WHEN** tag の `saveTag` を呼び、tag と searchable の 2 つの operation が生成される
- **THEN** 後の operation の `lamport` は前の operation より大きい

### Requirement: operation の順序

operation の順序は、`lamport` の小さい方を先とし、`lamport` が等しい場合は `id` の文字列の比較で小さい方を先とする全順序で決め SHALL る。
この順序を比較する関数を、プラグインが後勝ちなどの判定に使えるように提供する。

#### Scenario: Lamport が等しい operation

- **WHEN** `lamport` が等しく `id` が異なる 2 つの operation を比較する
- **THEN** `id` の小さい方が先と判定され、比較する順を入れ替えても結果は矛盾しない

### Requirement: 重複の除外

同じ `id` の operation を再び受け取った場合、ログは記録も consume もせずに無視 SHALL する。

#### Scenario: 同じ operation を 2 回受信する

- **WHEN** 同じ operation を 2 回受信する
- **THEN** ログには 1 件だけ記録され、consume は 1 回だけ行われる

### Requirement: 導入していないプラグインの operation を保存しない

受信した operation のうち、端末が読み込んでいないプラグインのものは、ログに記録せず consume もせずに捨て SHALL る。

#### Scenario: 導入していないプラグインの operation を受信する

- **WHEN** searchable だけを読み込んだ端末が、tag と searchable の operation を受信する
- **THEN** searchable の operation だけが記録・consume され、tag の operation はログに残らない

### Requirement: 受信した operation の適用

受信した operation は、ログに記録したうえで、1 件ずつ consume SHALL する。
1 件の consume とその operation を適用済みにすることは 1 つのトランザクションで行い、consume が失敗した場合はその operation による変更をロールバックし、operation は未適用としてログに残す。
失敗しても、続く operation の適用は止めない。

#### Scenario: 一部の consume が失敗する

- **WHEN** 3 つの operation を受信し、2 つ目の consume が失敗する
- **THEN** 1 つ目と 3 つ目は適用され、2 つ目は未適用としてログに残り、2 つ目による変更はテーブルに残らない

#### Scenario: 失敗の通知

- **WHEN** 受信した operation の consume が失敗する
- **THEN** 失敗した operation とエラーが通知される

### Requirement: 未適用の operation の再試行

未適用の operation は、新しく受信した operation のうち 1 件以上を適用できたあとと、明示的に再試行を求められたときに、`lamport` と `id` の順に再び consume SHALL する。
成功したものは適用済みになり、失敗したものは未適用のまま残る。

#### Scenario: 参照先が後から届く

- **WHEN** ある operation が、まだ届いていない operation の結果を前提としているため consume に失敗し、そのあとで前提の operation を受信する
- **THEN** 前提の operation の適用後に再試行され、失敗していた operation も適用済みになる

### Requirement: summary

ログは、指定したプラグインについて、actor ごとに「1 から欠けずに持っている `seq` の最大値」を表す summary を返 SHALL す。
持っている operation に欠番がある場合、欠番より後の operation は summary に含めない。

#### Scenario: 欠番がある場合

- **WHEN** actor X の tag の operation を `seq` 1, 2, 4 だけ持っている
- **THEN** summary の tag の X は 2 である

### Requirement: summary との差分

ログは、相手のプラグインの一覧と summary を受け取り、相手が持っていない operation を返 SHALL す。

- 返すのは、相手のプラグインの一覧に含まれ、かつ自身が読み込んでいるプラグインの operation に限る
- 自身が (`plugin`, `actor`) ごとに欠けずに持っている範囲のうち、相手の summary の値より `seq` が大きいものを返す
- `lamport` と `id` の順に並べ、上限の件数までを返し、続きがあるかどうかもあわせて返す

#### Scenario: 相手が持っていないものだけを返す

- **WHEN** 自身が actor X の tag の operation を `seq` 1〜3 持ち、相手の summary の tag の X が 1 である
- **THEN** `seq` 2 と 3 の operation が `lamport` の順に返る

#### Scenario: 相手が導入していないプラグイン

- **WHEN** 相手のプラグインの一覧に tag が含まれない
- **THEN** tag の operation は返らない

#### Scenario: 上限を超える場合

- **WHEN** 相手が持っていない operation が上限より多い
- **THEN** 上限の件数の operation と、続きがあることが返り、返した operation を反映した summary で再び求めると続きが返る
