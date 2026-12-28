## MODIFIED Requirements

### Requirement: 手元に置く

file プラグインは、端末の部分に `keepAll('manual')` を使 SHALL う (取り方を設定していない端末は、頼んだ中身だけを取る。手元で足した中身と、開いた中身は手元に残る)。

#### Scenario: 中身を取る

- **WHEN** 端末 a がファイルを足し、取り方を設定していない端末 b がつながる
- **THEN** b はその中身を自動では取らず、状態は `notRequested` になる。b が `fetch` で頼むと手元に置き、開ける

#### Scenario: 開いた中身は残る

- **WHEN** 取り方を設定していない端末 b が、手元に無いファイルの中身を開く
- **THEN** 中身はつながっている端末から取られ、b の手元に残る
