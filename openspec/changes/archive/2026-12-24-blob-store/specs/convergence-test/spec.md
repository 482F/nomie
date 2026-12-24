## ADDED Requirements

### Requirement: 中身の参照の登録

プラグインの検査では、schema の中の `lazy` の位置ごと (配列は要素をまとめて 1 つの位置) に、fixture の operation のその位置の値のうち少なくとも 1 つが、
ログの順の replay の端末の `blob_refs` に、そのプラグインの行として SHALL ある。無ければ、type と位置を添えた違反にする。
fixture に、その位置の値を持つ operation が 1 つも無いときも違反にする。

#### Scenario: 登録を忘れる

- **WHEN** `lazy` の値を `blobRefs` に登録しない consumer を持つプラグインを検査する
- **THEN** その type と位置を添えた違反になる

#### Scenario: 2 か所の片方の登録を忘れる

- **WHEN** 1 つの type に `lazy` が 2 か所あり、片方だけを登録する consumer を持つプラグインを検査する
- **THEN** もう片方の位置を添えた違反になる

#### Scenario: 無視された operation の参照

- **WHEN** fixture が、同じ type の適用される operation と、`allow` が拒否する operation を、違う `lazy` の値で含む
- **THEN** 適用された方だけが登録されていれば、違反は無い
