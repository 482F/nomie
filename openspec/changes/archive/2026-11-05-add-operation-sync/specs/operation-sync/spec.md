# Spec Delta

## Purpose

同じワークスペースの端末間で operation を配布し、オフライン中の操作や取り逃した operation も含めて、
同じプラグインを読み込んだ端末どうしが同じ operation を持つようにする。

## ADDED Requirements

### Requirement: 接続はアプリが行う

同期は、c2c communicator の接続・ログイン・再接続を自身では行わず、アプリが接続したあとの ally の検知と受信に反応して行 SHALL う。
切断して再接続しても、同じ同期の仕組みがそのまま働く。
プラグインは接続より前に読み込んでおく (同期は、その時点で読み込まれているプラグインを自身のプラグインとして扱う)。

#### Scenario: 再接続後の同期

- **WHEN** 端末 A が切断したあとで再び接続してワークスペースにログインし、ally の端末 B が operation を生成する
- **THEN** A はその operation を受信して consume する

### Requirement: リアルタイムの配布

手元で operator を呼んで operation を生成・consume したら、接続中の各 ally に、その ally が読み込んでいるプラグインの operation だけを送 SHALL る。
対象のプラグインの operation が 1 つも無い ally には送らない。送信の失敗は operator の結果に影響しない。
`expose` を呼んだ時期にかかわらず、接続中のすべての ally が対象になる。

#### Scenario: 先に接続していた ally への配布

- **WHEN** 端末 B が接続したあとで、端末 A が `expose` して operator を呼ぶ
- **THEN** B は A の operation を受信して consume する

#### Scenario: 導入していないプラグインの operation を送らない

- **WHEN** 端末 A が tag の `saveTag` を呼び、ally の端末 B は searchable だけを読み込んでいる
- **THEN** B には searchable の operation だけが送られ、tag の operation は送られない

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
