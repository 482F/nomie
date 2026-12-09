## MODIFIED Requirements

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
