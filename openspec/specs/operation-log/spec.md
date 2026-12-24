# operation-log Specification

## Purpose

端末が生成・受信した operation を、ワークスペース DB にログとして保持する。
operation に端末間で共通の識別子と順序の情報を付け、重複なく適用し、他の端末との差分を求められるようにする。

## Requirements

### Requirement: operation の付帯情報

ログに記録する operation は、プラグインが生成した `plugin` / `type` / `body` に加えて、次の付帯情報を持 SHALL つ。

- `id`: UUIDv7。operation を一意に表す。作成時刻は `id` の先頭 48 bit から導き、付帯情報の項目には持たない
- `lamport`: Lamport タイムスタンプ
- `actor`: operation を生成した端末の actorId
- `seq`: (`plugin`, `actor`) ごとに 1 から始まる連番
- `version`: その type の body の版 (「手元で生成した operation の版」を参照)
- `user`: operation を生成したユーザの ID か null (「手元で生成した operation のユーザ」を参照)

付帯情報は端末間で operation を受け渡しても変わらない。

#### Scenario: 手元で生成した operation の付帯情報

- **WHEN** actorId が X の端末で、tag の operation を初めて生成する
- **THEN** その operation の `actor` は X、`seq` は 1 で、`id` は UUIDv7 の形式である

#### Scenario: プラグインごとの連番

- **WHEN** 同じ端末で tag の operation を 2 つ、別のプラグイン (label) の operation を 1 つ生成する
- **THEN** tag の operation の `seq` は 1, 2、label の operation の `seq` は 1 になる

### Requirement: 手元で生成した operation の版

手元で生成した operation の `version` には、記録する時点で読み込んでいるプラグインのスキーマの、その type の版を付け SHALL る。

#### Scenario: 版

- **WHEN** `saveTag` の版が 1 の tag を読み込んだ端末で、tag の operation を生成する
- **THEN** その operation の `version` は 1 である

### Requirement: 手元で生成した operation のユーザ

手元で生成した operation の `user` には、同じワークスペースの DI スコープのログイン中のユーザ (current-user) の、公開面の operator を呼んだ時点の値を付け SHALL る。
operator を呼んでから記録するまでの間にログイン中のユーザが切り替わっても、呼んだ時点の値を付ける (公開面の `can` が呼んだ時点の値で判定するのと同じ)。
ただし、user を指定して記録する内部の口 (builtin-user のログインの `register` だけが使う) で記録する operation には、指定した値を付ける。
どちらの場合も、付ける値が null か handle の規則に合う文字列でなければ、記録せずに失敗する。
1 回の記録で生成した複数の operation には、同じ値を付ける。ログイン中のユーザの初期値を渡さずに用意し、設定もしていなければ null を付ける。

#### Scenario: user

- **WHEN** ログイン中のユーザを `alice` にして operation を生成し、`bob` に切り替えてから、もう 1 つ operation を生成する
- **THEN** 1 つ目の operation の `user` は `alice`、2 つ目は `bob` である

#### Scenario: ログインしていない

- **WHEN** ログイン中のユーザの初期値を渡さずにスコープを用意し、設定もせずに operation を生成する
- **THEN** その operation の `user` は null である

#### Scenario: 1 回の呼び出しで生成した複数の operation の user

- **WHEN** ログイン中のユーザが `alice` の端末で label の `saveLabel` を呼び、label と tag の 2 つの operation が生成される
- **THEN** どちらの operation の `user` も `alice` である

#### Scenario: 規則に合わない user

- **WHEN** user を指定して記録する内部の口で、`Alice` を user にして operation を記録する
- **THEN** 記録せずに失敗し、ログは変わらない

#### Scenario: 呼んでから記録するまでの切り替え

- **WHEN** ログイン中のユーザが `alice` の端末で、consume の中で外から与えた Promise を待つ operator を呼び、待っている間に同じ端末で tag の operator を呼び、ログイン中のユーザを `bob` に切り替えてから Promise を解決する
- **THEN** 後から呼んだ tag の operation の `user` は `alice` である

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

- **WHEN** label の `saveLabel` を呼び、label と tag の 2 つの operation が生成される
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

- **WHEN** label だけを読み込んだ端末が、tag と label の operation を受信する
- **THEN** label の operation だけが記録・consume され、tag の operation はログに残らない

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

### Requirement: 受信した operation の外枠の検査

受信した operation は、記録する前に 1 件ずつ外枠を検査 SHALL する。外枠がコアの形式 (operation-sync を参照) のスキーマに合わない (項目の過不足を含む) もの、
`id` が小文字の UUIDv7 の形 (8-4-4-4-12 の 16 進で、version の桁が 7、variant の上位 2 bit が 10) でないもの、
`seq` `lamport` `version` が 1 未満のものは、記録も consume もせずに捨て、捨てた値と理由を通知する。
捨てても、同じ受信の他の operation の記録と適用は止めない。

#### Scenario: 不正な 1 件

- **WHEN** 3 つの operation を受信し、2 つ目の `seq` が文字列 `'2'` である
- **THEN** 1 つ目と 3 つ目は記録・適用され、2 つ目はログに残らず、2 つ目の値と理由が通知される

#### Scenario: UUIDv7 でない id

- **WHEN** `id` が UUIDv4 (version の桁が 4) の operation を受信する
- **THEN** その operation はログに残らず、通知される

#### Scenario: 余分な項目

- **WHEN** 付帯情報に無い項目を持つ operation を受信する
- **THEN** その operation はログに残らず、通知される

#### Scenario: 1 未満の seq

- **WHEN** `seq` が 0 の operation を受信する
- **THEN** その operation はログに残らず、通知される

### Requirement: (plugin, actor, seq) の重なり

受信した operation の (`plugin`, `actor`, `seq`) が、ログにある別の `id` の operation と同じ場合、その operation を記録も consume もせずに捨て、
受信した operation と、ログにある operation の `id` を通知 SHALL する。
同じ `id` の operation (重複) は、これまでどおり通知せずに無視する。

#### Scenario: 別の operation との重なり

- **WHEN** actor X の tag の `seq` 1 をログに持つ端末が、`id` だけが違う actor X の tag の `seq` 1 の operation を受信する
- **THEN** 受信した operation はログに残らず consume もされず、受信した operation とログにある operation の `id` が通知される

#### Scenario: 重複は通知しない

- **WHEN** ログにある operation と同じ `id` の operation を受信する
- **THEN** 記録も consume もされず、重なりは通知されない

### Requirement: ログを書く手段

ログに operation を記録する手段と、operation を適用済みにする手段は、ログごとに 1 回だけ取り出せ SHALL る。2 回目の取り出しはエラーになる。
plugin-runtime は用意されるときにこれを取り出すので、plugin-runtime と同じ scope の他の処理はログを書けず、読む手段 (summary、差分、未適用の一覧) だけを使える。

#### Scenario: runtime の外からの取り出し

- **WHEN** plugin-runtime を用意した scope で、ログを書く手段を取り出す
- **THEN** エラーになる

#### Scenario: 2 回目の取り出し

- **WHEN** plugin-runtime の無い scope で、ログを書く手段を 2 回取り出す
- **THEN** 1 回目は取り出せ、2 回目はエラーになる

### Requirement: 新しすぎる版の operation の保持

受信した operation の consume が、新しすぎる operation であることが分かるエラーで失敗した場合は、broken として operation を未適用でログに残 SHALL す。
ログに残るので、取り寄せの応答で他の端末にも返る (中継される)。その type の版を読み込んだ端末は、受け取って適用できる。
同じ端末でプラグインを新しくした後は、`retryUnapplied` で適用できる。

#### Scenario: 新しすぎる版の中継

- **WHEN** item の `addItem` の版が 1 の端末 B が、版 2 の端末 A から `addItem` の版 2 の operation を受信し、そのあとで版 2 の端末 C が B から取り寄せる
- **THEN** B ではその operation が broken として未適用でログに残り、新しすぎることが分かるエラーが `broken` で通知され、C はその operation を受信して適用する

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

### Requirement: ログを閉じる

ログの `close()` を呼んだ後に `exclusive` に渡した処理は、始めずに `WorkspaceClosedError` で失敗 SHALL する。
`close()` を呼ぶ前に `exclusive` に渡した処理は、順に実行する。`close()` は、それらが終わってから resolve する。2 回目以降の `close()` は、1 回目と同じときに resolve する。

#### Scenario: 閉じる前に渡した処理

- **WHEN** 外から与えた Promise を待つ処理を `exclusive` に渡し、続けてもう 1 つの処理を渡してから `close()` を呼び、その後で Promise を解決する
- **THEN** 2 つの処理はどちらも実行され、`close()` は 2 つ目の処理が終わった後に resolve する

#### Scenario: 閉じた後に渡した処理

- **WHEN** `close()` を呼んだ後に、処理を `exclusive` に渡す
- **THEN** その処理は実行されず、`exclusive` は `WorkspaceClosedError` で reject する
