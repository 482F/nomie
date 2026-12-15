## ADDED Requirements

### Requirement: timeline の範囲の読み取り

`core.getTimelineRange({ from, to? })` は、削除されていない message のうち、(作成時刻, ID) が `from` 以上で、`to` があれば `to` 以下のものを、古い順にすべて返 SHALL す。
`from` と `to` は (作成時刻, ID) の組で、その位置の message が無くても (削除されていても) 範囲の端として使え SHALL る。各件は `getTimeline` と同じ形とする。

#### Scenario: 両端を含む

- **WHEN** 作成時刻の違う message を 4 件投稿し、2 件目と 3 件目のカーソルを `from` と `to` にして `getTimelineRange` を呼ぶ
- **THEN** 2 件目と 3 件目が古い順に返る

#### Scenario: to が無い

- **WHEN** 4 件の message の 2 件目のカーソルを `from` にして、`to` を渡さずに呼ぶ
- **THEN** 2 件目から 4 件目が古い順に返る

#### Scenario: 途中に入った message

- **WHEN** 1 件目と 3 件目のカーソルを範囲にして読んだ後、作成時刻がその間の message を受信し、同じ範囲で読み直す
- **THEN** 受信した message を含む 3 件が返る

#### Scenario: 端の message を削除した

- **WHEN** 2 件目を削除してから、2 件目のカーソルを `from` にして呼ぶ
- **THEN** 3 件目以降が返る
