# Spec Delta

## ADDED Requirements

### Requirement: メッセージの版

端末間でやりとりするメッセージ (プラグインの一覧の応答、取り寄せの要求と応答、配布) は、最上位にコアの形式の版 `version` を持つオブジェクトとし SHALL、
`version` を置く位置はコアの形式の版をまたいで変えない。
コアの形式は、operation の付帯情報の項目と、これらのメッセージの形を指す。この change の時点の版は 1 である。

#### Scenario: 配布のメッセージ

- **WHEN** 端末 A が operator を呼び、接続中の ally の端末 B に operation を送る
- **THEN** B が受け取るメッセージは、最上位に A のコアの形式の版 `version` を持つ

### Requirement: 版の違う ally

ally から受け取ったプラグインの一覧の応答か取り寄せの応答の `version` が、自身のコアの形式の版と一致しない (`version` が無い場合を含む) とき、
その ally が接続している間は、その ally と同期 SHALL しない (operation を送らず、取り寄せない)。
あわせて、ally と受け取った `version` を、その ally の接続の間に 1 回だけ `incompatibleAlly` として通知する。

#### Scenario: 版の違う ally

- **WHEN** コアの形式の版が 1 の端末 A が、プラグインの一覧の応答に `version` 2 を返す ally B を検知し、そのあとで operator を呼ぶ
- **THEN** A は B と B の版 2 を `incompatibleAlly` で 1 回だけ通知し、B に operation を送らず、B から取り寄せない

#### Scenario: 版を持たない ally

- **WHEN** プラグインの一覧の応答として、`version` を持たない値 (名前の配列) を返す ally を検知する
- **THEN** その ally を版の違う ally として扱い、`incompatibleAlly` で通知する

### Requirement: 版の違う要求

受信した取り寄せの要求か配布の `version` が、自身のコアの形式の版と一致しないとき、その中身を使わ SHALL ない。
配布なら記録も consume もせず、取り寄せの要求なら operation を返さずに、自身の `version` と空の operation の並びを応答する。

#### Scenario: 版の違う配布

- **WHEN** コアの形式の版が 1 の端末が、`version` 2 の配布を受け取る
- **THEN** 含まれる operation は記録も consume もされない

#### Scenario: 版の違う取り寄せの要求

- **WHEN** コアの形式の版が 1 の端末が、`version` 2 の取り寄せの要求を受け取る
- **THEN** `version` 1 と空の operation の並びを、続きが無いものとして応答する

### Requirement: メッセージの検査

受信したメッセージの `version` が一致したら、メッセージの形をコアの形式のスキーマで検査 SHALL する。
形が合わない (operation の並びが配列でない、など) メッセージは使わず、要求なら失敗を応答し、応答ならその ally とのやりとりの失敗として扱う。
メッセージに含まれる operation は 1 件ずつ検査し、不正なものだけを捨てる (operation-log の外枠の検査を参照)。

#### Scenario: 形の合わない配布

- **WHEN** operation の並びが配列でない配布を受け取る
- **THEN** 何も記録されず、送った ally への応答は失敗になる

#### Scenario: 不正な operation を含む取り寄せの応答

- **WHEN** 取り寄せの応答に、外枠の不正な operation が 1 件含まれる
- **THEN** その operation だけが捨てられ、他の operation は記録・適用される

### Requirement: 取り寄せの要求の summary

取り寄せの要求の summary は、(`plugin`, `actor`, `seq`) の組の配列で表 SHALL す。各組は、その (`plugin`, `actor`) について 1 から欠けずに持っている `seq` の最大値を表す。
同じ (`plugin`, `actor`) の組が複数ある要求を受け取ったら、最も小さい `seq` を使う。

#### Scenario: 重なった組

- **WHEN** actor X の tag の `seq` 1〜3 を持つ端末が、tag の X について `seq` 2 と 1 の 2 つの組を持つ取り寄せの要求を受け取る
- **THEN** `seq` 2 と 3 の operation を返す
