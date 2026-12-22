## MODIFIED Requirements

### Requirement: timeline の範囲の読み取り

`core.getTimelineRange({ from, to, limit, side })` は、削除されていない message のうち、(作成時刻, ID) が `from` 以上 `to` 以下のものから、`side` が `'oldest'` なら古い側の、`'newest'` なら新しい側の `limit` 件を、どちらも古い順に返 SHALL す。
`from` と `to` は (作成時刻, ID) の組で、その位置の message が無くても (削除されていても) 範囲の端として使え SHALL る。各件は `getTimeline` と同じ形とする。

#### Scenario: 両端を含む

- **WHEN** 作成時刻の違う message を 4 件投稿し、2 件目と 3 件目のカーソルを `from` と `to` にして `limit` 10、`side` `'oldest'` で呼ぶ
- **THEN** 2 件目と 3 件目が古い順に返る

#### Scenario: 古い側の limit 件

- **WHEN** 4 件の message の 1 件目と 4 件目のカーソルを範囲にして、`limit` 2、`side` `'oldest'` で呼ぶ
- **THEN** 1 件目と 2 件目が古い順に返る

#### Scenario: 新しい側の limit 件

- **WHEN** 4 件の message の 1 件目と 4 件目のカーソルを範囲にして、`limit` 2、`side` `'newest'` で呼ぶ
- **THEN** 3 件目と 4 件目が古い順に返る

#### Scenario: 途中に入った message

- **WHEN** 1 件目と 3 件目のカーソルを範囲にして読んだ後、作成時刻がその間の message を受信し、同じ範囲で読み直す
- **THEN** 受信した message を含む 3 件が返る

#### Scenario: 端の message を削除した

- **WHEN** 2 件目を削除してから、2 件目のカーソルを `from`、4 件目のカーソルを `to` にして呼ぶ
- **THEN** 3 件目と 4 件目が返る
