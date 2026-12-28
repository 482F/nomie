## MODIFIED Requirements

### Requirement: 共通の端末の部分 keepAll

`keepAll(defaultPolicy)` は、そのプラグインの参照する中身を手元に置く端末の部分を返す。取り方 (`unmetered`・`always`・`manual`) だけを端末固有の設定に保存 SHALL し、中身ごとの選択は端末に保存しない。取り方を設定していない端末は `defaultPolicy` (省くと `unmetered`) で取る。
`fetch` で頼んだ中身は本体の記憶に持ち、一覧の先頭に入れる。取れたら記憶から外し、本体を閉じると記憶は消える。`cancel` は記憶から外す。
`unmetered` と `always` は頼んだもの + すべてを (`always` は従量制でも)、`manual` は頼んだものだけを一覧に入れる。`evict` は、取り方が `manual` のときだけ `drop` を呼び、ほかの取り方では断る。
`keepAll` を使うプラグインは、`keepAll.deviceLocal` を `.deviceLocal` の宣言に入れる。

#### Scenario: 検索の結果の画像をすべて取る

- **WHEN** `manual` の端末で、検索の条件と `image/*` で `list` し、手元に無いものを `fetch` する
- **THEN** 条件に合う record の画像だけが取られ、`changed` の event で、それぞれが `stored` になったことが分かる

#### Scenario: 取り終える前に閉じる

- **WHEN** `manual` の端末で `fetch` し、取り終える前に開き直す
- **THEN** 取れた分は残り、残りは自動では取られない

#### Scenario: 検索の結果の画像を消す

- **WHEN** すべての中身を持つ `manual` の端末で、検索の条件と `image/*` で `list` したものを `evict` し、すべてを持つ ally がつながったまま、開き直す
- **THEN** 条件に合う record の画像だけがこの端末から消え、開き直した後も自動では取られず、状態は `notRequested` になる。ally の中身は残る

#### Scenario: 自動で取る設定では消さない

- **WHEN** `unmetered` の端末で `evict` する
- **THEN** 失敗し、中身は手元に残る

#### Scenario: 消した中身を戻す

- **WHEN** `manual` の端末で `evict` した中身の 1 つを `open` し、1 つを `fetch` する
- **THEN** どちらも手元にあり、開き直しても残る

#### Scenario: やめる

- **WHEN** `manual` の端末で、取っている途中の中身を `cancel` する
- **THEN** 今のかたまりで止まり、取れたかたまりは残り、もう一度 `fetch` すると続きから取る

#### Scenario: 既定の取り方

- **WHEN** `keepAll('manual')` を使うプラグインで、取り方を設定していない端末が、`fetch` で頼まずにつながる
- **THEN** 中身は取られず、`evict` もできる。取り方を `unmetered` にすると、すべてを取る
