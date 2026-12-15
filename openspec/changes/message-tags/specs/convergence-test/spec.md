## MODIFIED Requirements

### Requirement: 許可されない operation の受信

fixture は、a でも b でもない端末が指定の user で作ったことにした operation を、a と b に受信させる手段 (`forge`) を受け取 SHALL る。
受信なので、allow が拒否しても記録され (ignored)、確かめる operation の集合に入る。operation は、端末の operation を作る関数 (記録も consume もしない) で作る。
ビルトインのプラグインのうち allow を持つもの (message、user、tag) の fixture は、ignored になる operation を含む。

#### Scenario: 投稿者でないユーザの編集

- **WHEN** fixture が、bob の message を編集する operation を user `'mallory'` で `forge` する
- **THEN** その operation は、どの届ける順の端末でも ignored になり、message のテーブルを変えない

#### Scenario: 参照先より先に届く

- **WHEN** `forge` した編集の operation が、対象の message の `post` より先に届く
- **THEN** その operation は waiting になり、`post` が適用されたあとの再試行で ignored になる

#### Scenario: ID と名前の合わないタグ

- **WHEN** tag の fixture が、`tagId` が `tag:todo` で `name` が `forged` の `saveTag` を `forge` する
- **THEN** その operation は、どの届ける順の端末でも ignored になり、tag のテーブルを変えない
