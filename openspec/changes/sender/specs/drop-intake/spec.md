## ADDED Requirements

### Requirement: 投函口からの取り込み

端末は、接続して同期を許したあとと、投函の知らせを受けたときに、投函口から読んだ番号のあとの投函を取り出し、次をすべて満たす投函の operation を、受信した operation と同じ経路でログに入れ SHALL る。

- 本文が `{ version, coreVersion, plugin, operations }` で、`version` が 1、`operations` が `plugin` の operation の外枠の配列である。`coreVersion` が手元より新しければ保留し、古ければ今の外枠に変えてから確かめる
- 投函者の ID の送り手が `sender` の一覧にあり、取り消されておらず、登録の公開鍵が投函者の公開鍵と等しい
- 各 operation の actor が登録の actor、user が登録の handle、(plugin, type) が登録の `allowed` にあり、読み込んだ定義で送り手が送ってよいと宣言されている
- 各 operation の lamport が seq と等しく、2^32 以下である

満たさない投函と、pinipi が確かめられなかった投函 (`failed`) は、ログに入れずに `dropRejected` の event (理由・送り手の ID・番号) で知らせる。
ただし、一覧にまだ無い送り手の投函と、`allowed` にある (plugin, type) を読み込んでいないか読み込んだ定義が宣言していない投函は、保留する。
取り込んで applied になった operation は、手元で作った operation と同じく、接続中の ally に配る。
取り出しはログの列の外で行い、照らし合わせと記録と適用は 1 回のログの列の中で行う。1 つのハンドルで取り出しは同時に 1 つだけ走り、`lastSeq` に届くまで繰り返す。
取り込みを確定したあとで、読んだ番号を端末固有の DB に書く。

#### Scenario: 受け手のいない間の投函

- **WHEN** 端末がオフラインの間に、登録した送り手が operation を投函し、そのあとで端末が接続する
- **THEN** 端末はその operation を consume し、その後に接続したほかの端末にも、端末どうしの同期で届く

#### Scenario: 許していない type

- **WHEN** rss の記事の追加だけを許した送り手が、message の `edit` を投函する
- **THEN** 投函はログに入らず、`dropRejected` が出る

#### Scenario: ほかの actor や user を名乗る

- **WHEN** 送り手が、登録と違う actor か user の operation を投函する
- **THEN** 投函はログに入らず、`dropRejected` が出る

#### Scenario: 大きすぎる lamport

- **WHEN** 送り手が seq と lamport が 2^32 + 1 の operation を投函する
- **THEN** 投函はログに入らず、`dropRejected` が出て、そのあとの手元の operation の lamport は影響を受けない

#### Scenario: seq と違う lamport

- **WHEN** 送り手が、seq 4 で lamport 3 の operation を投函する
- **THEN** 投函はログに入らず、`dropRejected` が出る

#### Scenario: 古いコアの形式の投函

- **WHEN** コアの形式の版を上げた端末が、前の版の外枠の operation の投函を取り出す
- **THEN** 外枠を今の版に変えてから照らし合わせ、取り込む

#### Scenario: 宣言されていない type

- **WHEN** 登録の `allowed` に入っているが、この端末の定義では送ってよいと宣言されていない type の operation を投函し、そのあとで宣言した版の定義を読み込んで開き直す
- **THEN** 最初は投函がログに入らずに保留され、開き直したあとで取り込まれる

#### Scenario: 取り込みのリアルタイムの配布

- **WHEN** 投函口を使えない端末 B が、取り込める端末 A とつながっている間に、送り手が投函する
- **THEN** A が取り込んだ operation は、B が接続し直さなくても B に届く

#### Scenario: 照らし合わせと取り消しが並ぶ

- **WHEN** 取り出しの応答を待っている間に、その送り手の `revoke` を受信して適用する
- **THEN** 取り出した投函はログに入らない

#### Scenario: 取り消した送り手

- **WHEN** 送り手を取り消したあとで、取り消しの前に投函されたその送り手の投函を、端末が初めて取り出す
- **THEN** 投函はログに入らない

#### Scenario: 同じ投函を 2 度取り出す

- **WHEN** 取り込みを確定したあと、読んだ番号を書く前に端末が落ち、次に開いて同じ投函を取り出す
- **THEN** operation は 1 回だけログにある

### Requirement: 保留した投函

保留した投函は端末固有の DB に置き、開いたとき・取り出しのたび・`sender` のテーブルが変わったときに、取り出しと同じ 1 本の列で照らし直 SHALL す。保留の書き込みは、読んだ番号を進める前に同じ列の中で行う。
保留しても読んだ番号は進め、ほかの送り手の投函の取り込みを止めない。受けた時刻から 30 日を過ぎた保留は捨てる。

#### Scenario: 判定と保留の間に届く登録

- **WHEN** 端末が送り手の投函を「一覧に無い」と判定してから保留を書くまでの間に、その送り手の `register` を受信して適用する
- **THEN** その投函は、次の照らし直しで取り込まれる

#### Scenario: 登録があとから届く

- **WHEN** 端末 B が、送り手の登録を受信する前に、その送り手の投函を取り出し、そのあとで登録した端末 A と同期する
- **THEN** B は、登録を受信したあとで保留した投函の operation を consume する

### Requirement: 読めなかった投函の知らせ

読んだ番号を持つ端末が取り出したときに、残る最も古い番号 (残っていなければ、最後の番号 + 1) が、読んだ番号 + 1 より大きければ、端末は `dropsMissed` の event (読めなかった番号の範囲) で知らせ SHALL る。
読んだ番号を持たない端末は、残る最も古い番号の 1 つ前から読み始め、知らせない。

#### Scenario: 期限で消えた投函

- **WHEN** 端末が番号 3 まで読み、番号 4 から 6 が期限で消えたあとで取り出す
- **THEN** `dropsMissed` が番号 4 から 6 の範囲で出る

#### Scenario: 初めて取り出す端末

- **WHEN** 番号 1 から 3 が期限で消え、4 から 6 が残っている投函口から、初めて取り出す
- **THEN** 端末は 4 から 6 を取り込み、`dropsMissed` は出ない

#### Scenario: 番号の系列が変わる

- **WHEN** 端末が番号 10 まで読んだあとで、投函口の `lastSeq` が 4 になる
- **THEN** `dropsMissed` が出て、端末は残る最も古い番号から読み直す

### Requirement: 投函の暗号の無い端末

`dropSupported()` が false の端末は、取り出しを始めず、ハンドルの状態で `dropIntake` を `unsupported` に SHALL する。接続と端末どうしの同期は今までどおり行う。

#### Scenario: 暗号の無い端末

- **WHEN** X25519 と Ed25519 の無い実行環境の端末が接続し、ほかの端末が投函を取り込んでいる
- **THEN** その端末は投函口から取り出さず、取り込まれた operation を端末どうしの同期で受け取る
