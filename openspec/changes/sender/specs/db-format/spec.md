## ADDED Requirements

### Requirement: 投函の取り込みの表

端末固有の DB の内部の持ち主に、読んだ番号の表 `drop_cursor` と保留の表 `drop_pending` を足 SHALL す。どちらも、開くときに足してよい持ち主の印 (`addableOnOpen`) を持つ。
`addableOnOpen` の印の無い内部の持ち主の記録がすべて今の形式と等しく、印のある持ち主のそれぞれが、表も記録も揃っているか、どちらも無い端末固有の DB は、無い持ち主の表を作って開く。

#### Scenario: 表の無い端末固有の DB

- **WHEN** この change より前に作った端末固有の DB のある登録を開く
- **THEN** 登録は開け、`drop_cursor` と `drop_pending` が作られている

#### Scenario: 印のある表がどれも無い DB

- **WHEN** `device_settings` も `drop_cursor` も `drop_pending` も無い (この change と `device-local-timer` の両方より前の) 端末固有の DB のある登録を開く
- **THEN** 登録は開け、3 つの表が作られている
