# operation-sync Specification

## Purpose

同じワークスペースの端末間で operation を配布し、オフライン中の操作や取り逃した operation も含めて、
同じプラグインを読み込んだ端末どうしが同じ operation を持つようにする。

## Requirements

### Requirement: 接続はアプリが行う

同期は、c2c communicator の接続・ログイン・再接続を自身では行わず、アプリが接続して同期を許した (`allowSync`) あとの ally の検知と受信に反応して行 SHALL う。
切断して再接続しても、同じ同期の仕組みがそのまま働く。
プラグインは接続より前に読み込んでおく (同期は、その時点で読み込まれているプラグインを自身のプラグインとして扱う)。

#### Scenario: 再接続後の同期

- **WHEN** 端末 A が切断したあとで再び接続してワークスペースにログインして同期を許し、ally の端末 B が operation を生成する
- **THEN** A はその operation を受信して consume する

### Requirement: リアルタイムの配布

手元で operator を呼んで operation を生成・consume したら、接続中の各 ally に、その ally が読み込んでいるプラグインの operation だけを送 SHALL る。
対象のプラグインの operation が 1 つも無い ally には送らない。送信の失敗は operator の結果に影響しない。
`expose` を呼んだ時期にかかわらず、接続中のすべての ally が対象になる。

#### Scenario: 先に接続していた ally への配布

- **WHEN** 端末 B が接続したあとで、端末 A が `expose` して operator を呼ぶ
- **THEN** B は A の operation を受信して consume する

#### Scenario: 導入していないプラグインの operation を送らない

- **WHEN** 端末 A が label の `saveLabel` (label と tag の operation を生成する) を呼び、ally の端末 B は tag だけを読み込んでいる
- **THEN** B には tag の operation だけが送られ、label の operation は送られない

### Requirement: ally のプラグインの一覧

ally を検知したら、その ally に読み込んでいるプラグインの一覧を問い合わせ、その ally が接続している間だけ保持 SHALL する。
一覧の応答を受け取る前に生成した operation は、応答を受け取ってからその ally に送る。

#### Scenario: 一覧の応答の前に生成した operation

- **WHEN** 端末 A が端末 B を検知し、B のプラグインの一覧の応答が届く前に operation を生成する
- **THEN** 応答が届いたあとで、B が読み込んでいるプラグインの operation が B に送られる

### Requirement: ally の検知時の取り寄せ

ally を検知したら、その ally に自身のプラグインの一覧と summary を送り、持っていない operation を取り寄せて適用 SHALL する。
応答に続きがあれば、取り寄せた分を反映した summary で続きを求める。
取り寄せは 1 台ずつ順に行い、途中で失敗した場合はその ally からの取り寄せをやめる。
応答を待っている間に、その ally が抜けたとき、自身の接続が終わったとき、応答が上限の時間 (既定は 30 秒) 内に届かないときは、失敗として扱い、次の ally に進む (応答を待ち続けない)。
自身の接続が終わったら、それより前に始めた取り寄せは、続きの要求を送らない (接続し直した後の取り寄せが、改めて求める)。
検知した側とされた側の両方が取り寄せを行うので、オフライン中に生成した operation も相手に届く。

#### Scenario: オフライン中の operation

- **WHEN** 端末 A が切断している間に operator を呼び、そのあとで再び接続する
- **THEN** 接続中の端末 B は A の operation を受信して consume し、A も切断中に B が生成した operation を受信して consume する

#### Scenario: 後から参加した端末

- **WHEN** 端末 A と B が operation をやりとりしたあとで、端末 C が初めて参加する
- **THEN** C は A と B が生成したすべての operation (C が読み込んでいるプラグインのもの) を受信して consume する

#### Scenario: 上限を超える量の取り寄せ

- **WHEN** 取り寄せる operation が 1 回の応答の上限より多い
- **THEN** 続きを繰り返し求め、すべての operation を受信する

#### Scenario: 応答しない ally

- **WHEN** 端末 B が、取り寄せの要求に応答しない ally P の応答を待っている間に、operation を持つ端末 A が参加する
- **THEN** B は上限の時間が過ぎたところで P からの取り寄せをやめ、A から operation を取り寄せる

#### Scenario: 応答を待っている ally が抜ける

- **WHEN** 端末 B が、取り寄せの要求に応答しない ally P の応答を待っている間に、operation を持つ端末 A が参加し、そのあとで P が抜ける
- **THEN** B は上限の時間を待たずに、A から operation を取り寄せる

#### Scenario: 応答を待っている間に自身の接続が終わる

- **WHEN** 端末 B が、最初の取り寄せの要求にだけ応答しない ally P の応答を待っている間に切断し、端末 A が operation を生成してから、B が再び接続する
- **THEN** B は上限の時間を待たずに、A から operation を取り寄せる

#### Scenario: 取り寄せの途中で自身が接続し直す

- **WHEN** 端末 B が ally P からの取り寄せを始め、P に要求を送る前に、切断して再び接続する
- **THEN** P が受ける取り寄せの要求は、接続し直した後の取り寄せの 1 回だけである

### Requirement: 欠番の検知

ally から受信した operation を記録したあとで、その `seq` が、その (`plugin`, `actor`) について 1 から欠けずに持っている最大の `seq` より大きい場合 (それより前に欠番がある場合)、
接続中の ally から 1 台ずつ、持っていない operation を取り寄せ SHALL る。

#### Scenario: 取り逃した operation

- **WHEN** 端末 B が、端末 A の tag の operation の `seq` 1 を持たないまま `seq` 2 を受信する
- **THEN** B は接続中の ally から取り寄せ、`seq` 1 の operation も受信して consume する

### Requirement: 受信した operation の適用

ally から受信した operation は、ログの重複の除外・導入していないプラグインの扱い・適用の規則 (operation-log を参照) に従って記録し consume SHALL する。

#### Scenario: 同じ operation が複数の経路で届く

- **WHEN** 同じ operation を、リアルタイムの配布と取り寄せの両方で受信する
- **THEN** consume は 1 回だけ行われる

### Requirement: メッセージの版

端末間でやりとりするメッセージ (プラグインの一覧の応答、取り寄せの要求と応答、配布) は、最上位にコアの形式の版 `version` を持つオブジェクトとし SHALL、
`version` を置く位置はコアの形式の版をまたいで変えない。
コアの形式は、operation の付帯情報の項目と、これらのメッセージの形を指す。今の版は 1 である。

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

#### Scenario: 版の違いを知った後の欠番の検知

- **WHEN** 端末 A が、版の違う ally B を通知したあとで、別の ally C から seq の飛んだ operation を受信する
- **THEN** A は C から取り逃した operation を取り寄せ、B には取り寄せの要求を送らない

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

### Requirement: アプリが許すまで同期しない

同期は、アプリが同期を許す (`allowSync`) まで、ally から取り寄せず、ally から届いた operation をログに書か SHALL ない。
許す前に検知した ally は記録するだけで、プラグインの一覧の問い合わせも取り寄せも送らず、自身の operation も配布しない。
許す前に ally から届いた配布 (`operate`) は、ログに書かずに成功を応答する。読むだけの要求 (プラグインの一覧、取り寄せの要求) には、許す前でも応答する。
許されたら、記録した ally の問い合わせと取り寄せを、検知した順に始める (許す前に捨てた配布の operation は、この取り寄せで受け取る)。
自身の接続が終わったら、許していない状態に戻る。接続していないときの `allowSync` は何もしない。接続し直したあとは、アプリが改めて許す。

#### Scenario: 許す前の配布

- **WHEN** 端末 A が接続して同期を許し、端末 B が接続して同期を許す前に、A が operator を呼ぶ
- **THEN** B のログに A の operation は無く、B が同期を許したあとで、B は A の operation を受信して consume する

#### Scenario: 許す前の問い合わせ

- **WHEN** 端末 A が接続して同期を許し、端末 B が接続して同期を許さずにいる
- **THEN** A は B からプラグインの一覧の問い合わせも取り寄せの要求も受け取らず、B は A からの取り寄せの要求に応答する

#### Scenario: 接続していないときに許す

- **WHEN** 端末 B が接続の終わったあとで `allowSync` を呼び、そのあとで接続し直して、許さずにいる間に ally の端末 A が operator を呼ぶ
- **THEN** B のログに A の operation は無い
