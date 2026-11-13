# Spec Delta

## MODIFIED Requirements

### Requirement: プラグインごとの replay

検査は、確かめる operation の集合に含まれるプラグインごとに、そのプラグインの operation だけを新しい端末にログの順で受信させ SHALL る。
その端末で、そのプラグインの operation の状態と、そのプラグインの分のテーブル (自分のテーブルと、索引の提供者のテーブルのうち元のプラグインがそのプラグインの行) が、
ログの順の replay の端末と同じであり、未適用のまま残らないことを求める。
consume が読む側の store で他のプラグインのテーブルを読むことは、検査の端末が持つ読む範囲の検査 (plugin-read-scope) が、fixture を実行する時点で先に見つける。

#### Scenario: consume で他のプラグインのテーブルを読む

- **WHEN** consume で依存先のテーブルを SQL で読み、行が無ければ `WaitingError` を投げるプラグインを検査する
- **THEN** fixture の中のそのプラグインの `operator` が読む範囲の検査のエラーで reject し、検査はそのエラーで失敗する
