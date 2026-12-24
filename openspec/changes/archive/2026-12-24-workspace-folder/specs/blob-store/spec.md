## ADDED Requirements

### Requirement: 中身の DB を捨てても端末固有の値は変わらない

ハンドルの `blobs.discard()` は、中身の DB を消して空で作り直し、Promise<void> で resolve SHALL する。プラグインの端末固有の値は端末固有の DB にあり、`discard()` は読みも書きもしない。

#### Scenario: 捨てた後の端末固有の値

- **WHEN** `keepAll()` の設定を `manual` にしてから `blobs.discard()` を呼ぶ
- **THEN** 設定は `manual` のままで、作り直した中身の DB に `device_values` の表は無い
