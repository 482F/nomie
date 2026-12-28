## ADDED Requirements

### Requirement: 送り手を登録する口

ハンドルの `registerSender({ handle, displayName, allowed })` は、ログイン中に、投函口に投函者を登録し、`sender.register` と、その handle が user の一覧に無ければ handle を user にした `user.register(handle, displayName)` を記録して、送り手に渡す資格の文字列を返 SHALL す。
ログインしていない、`dropSupported()` が false、handle が規則に合わないか、人か取り消されていない送り手に使われている、`allowed` に読み込んでいないか送ってよいと宣言されていない type がある、のどれかなら、何も登録せずに失敗する。
記録に失敗したら、`sender.register` を記録できていれば `sender.revoke` を記録し、投函者の登録の取り消しを試みて失敗する。
ハンドルの `listSenders()` は、送り手ごとに、投函口に登録が残っているか (`onServer`) を添えて返し、投函口にあって一覧に無い投函者も返す。
`revokeSender(senderId)` は `sender.revoke` を記録し、投函者の登録の取り消しを試みる。接続したとき、`sender` で取り消し済みなのに投函口に残る投函者を取り消す。

#### Scenario: 登録して資格を受け取る

- **WHEN** ログインしたメンバーが `registerSender` を呼ぶ
- **THEN** 資格が返り、`sender` の一覧と user の一覧にその handle が現れる

#### Scenario: オフラインでの取り消しの後追い

- **WHEN** 接続していない間に `revokeSender` を呼び、あとで接続する
- **THEN** 接続したあとで、投函口からその投函者が取り消される

#### Scenario: 取り消した送り手の handle を使い回す

- **WHEN** handle `rss` の送り手を取り消したあとで、同じ handle で `registerSender` を呼ぶ
- **THEN** 登録でき、新しい送り手の operation の user は `rss` で、`user.register` は新しく記録されない

#### Scenario: 登録の途中の失敗

- **WHEN** `sender.register` を記録したあとで、`user.register` の記録が失敗する
- **THEN** `registerSender` は失敗し、その送り手は `sender` の一覧で取り消し済みになり、投函口からも取り消される

### Requirement: 送り手の実行の部品

`@nomie/sender` の `initSender({ credential, dbPath })` は送り手の DB を作って資格を取り込み、DB が既にあれば失敗 SHALL する。`openSender({ dbPath, plugins })` は DB を開き、無ければ失敗する。
送り手の公開の口 (`send`・`flush`・`setServerUrl`) は 1 本の列で順に行う。`setServerUrl(url)` は送り手の DB の中継サーバの URL を書き換える。
送り手の `send(items)` は、`{ plugin, type, body }` の一覧から、1 回の DB のトランザクションで operation を作り (id・actor・seq・lamport・user・版を付け、body をスキーマで確かめる)、pinipi の `seal` で封をして、`tooLarge` でなければ封をした投函を未送の列に書き、1 件の投函として投函する。送り直しは同じ封を送る。
大きすぎるとき、資格の `allowed` に無い type か、渡した定義で送ってよいと宣言されていない type があるときは、何も書かずに失敗する。seq は (plugin, actor) ごとに 1 から振り、lamport は seq と同じ値にする。1 回の `send` の `items` は 1 つのプラグインのものに限る。送り手の DB は nomie の形式の記録で照合し、形が違えば開かない。
未送の列は古い順に送り、結果が `stored` か `duplicate` なら消し、つながらないか `quotaExceeded` なら残して、次の `send` か `flush()` で同じ投函 ID で送り直す。`unknownDropper` なら残したまま止まり、`SenderRevokedError` を投げる。
送り手はワークスペースのデータを読まず、operation を作る関数を呼ばない。

#### Scenario: 並べて呼ぶ send

- **WHEN** 待たずに `send` を 2 回呼ぶ
- **THEN** どちらも成功し、seq は重ならずに続く

#### Scenario: 送り直し

- **WHEN** 投函の途中で接続が切れ、結果が分からないまま、送り手が `flush()` で送り直す
- **THEN** 受け手の端末では、その operation は 1 回だけログにある

#### Scenario: 開き直しても seq が重ならない

- **WHEN** 送り手を同じ DB で開き直して `send` する
- **THEN** seq は前の続きから付く

#### Scenario: DB の無い送り手

- **WHEN** DB を消したあとで `openSender` を呼ぶ
- **THEN** 失敗し、資格を取り込み直す口は無い (登録し直す)

#### Scenario: 大きすぎる send

- **WHEN** 封をすると上限を超える `send` を呼び、そのあとで小さい `send` を呼ぶ
- **THEN** 1 回目は失敗して何も送らず、2 回目の operation の seq は 1 回目の前の続きになる

#### Scenario: 取り消された送り手

- **WHEN** 送り手を取り消したあとで `send` を呼ぶ
- **THEN** `SenderRevokedError` が投げられ、未送の列に残る
