# タイマー (f482.clock) の spec の下書き

482f/nomie-plugins に置く。Tauri でユーザーのプラグインを読む change の後に作る。

## ADDED Requirements

### Requirement: タイマーの定義を同期する

ユーザーのプラグイン `f482.clock` (`482f/nomie-plugins` の `plugins/clock/`) は、タイマーの定義 (ID・名前・長さ・作った user) を operation `addTimer`・`updateTimer`・`removeTimer` で持 SHALL つ。
長さ `durationMs` は 1000 以上 360000000 以下の整数、名前は 1〜100 文字。`updateTimer` と `removeTimer` は、その定義を作った user だけが許される。

#### Scenario: ほかの端末に届く

- **WHEN** 端末 A で 5 分のタイマーの定義を足す
- **THEN** 同期した端末 B の定義の一覧にも出る

#### Scenario: 名前の書き換えが重なる

- **WHEN** 同じ定義の名前を、端末 A と端末 B で同期せずに別の名前に書き換えてから同期する
- **THEN** 両方の端末で、(lamport, operation の ID) の大きい方の名前になる

#### Scenario: 消した後の書き換え

- **WHEN** 端末 A で定義を消し、それが届く前に端末 B で同じ定義の名前を書き換えて、同期する
- **THEN** 両方の端末で定義は消えたままで、waiting と broken の operation は残らない

#### Scenario: 同じ ID の追加が重なる

- **WHEN** 別の user の 2 つの端末が、同じ ID の `addTimer` を同期せずに作ってから同期する
- **THEN** 両方の端末で、(lamport, operation の ID) の小さい方の名前と作った user になる

#### Scenario: ほかの user は直せない

- **WHEN** user X の作った定義を、user Y が `updateTimer` する
- **THEN** その operation は ignored になり、定義は変わらない

### Requirement: タイマーを始めた端末だけで鳴らす

タイマーを始めると、その端末の端末固有の設定 `runs` に終わる時刻を書き、その端末だけで鳴ら SHALL す。始めたこと・止めたことは operation にしない。
画面は、本体の端末の層を開き直しても、`runs` から動いているタイマーと残り時間を戻す。1 つの定義に走りは 1 つ。

#### Scenario: ほかの端末では鳴らない

- **WHEN** 端末 A でタイマーを始める
- **THEN** 端末 A の保存先の口にだけ予約が渡り、端末 B のログも予約も変わらない

#### Scenario: アプリだけが再起動する

- **WHEN** 5 分のタイマーを始め、2 分後に本体の端末の層を閉じて開き直す
- **THEN** 画面は、そのタイマーが動いていて残りが約 3 分であると出す

#### Scenario: 一時停止

- **WHEN** 5 分のタイマーを始めて 1 分後に一時停止する
- **THEN** 予約は消え、`runs` には残り約 4 分が残る。再開すると、そこから 4 分後の予約ができる

#### Scenario: 画面の操作と片付けが重なる

- **WHEN** 鳴って止めたタイマーの `fired` が届くのと同時に、同じタイマーを画面から始める (`SQL_YIELD=1` でも)
- **THEN** 始めた走りが残り、その予約がある

### Requirement: 終わったタイマーの片付け

`fired`・`cancelled` の出来事の時刻が今の走りの終わる時刻と等しければ、その走りを `runs` から消 SHALL す。等しくなければ (始め直した後の古い出来事) 消さない。
`missed` なら、走りを「終わった時刻」に替え、画面はそれを出す (消すか、次に始めると消える)。定義が消えた走りは、鳴らさず画面にも出さず、次の操作か出来事のときに値から消す。

#### Scenario: 鳴らせなかった

- **WHEN** web 版でタイマーを始めてページを閉じ、終わる時刻の後に開く
- **THEN** 画面はそのタイマーが終わった時刻を出し、音は鳴らない

#### Scenario: 古い出来事

- **WHEN** 鳴って止めたタイマーを、その `fired` が端末の部分に届く前に始め直す
- **THEN** 始め直した走りは消えない

#### Scenario: ほかの端末で定義を消す

- **WHEN** 端末 A でタイマーを始めた後、端末 B でその定義を消し、端末 A が同期する
- **THEN** 端末 A の予約は消え、画面にそのタイマーは出ない。`runs` の値からは、次にタイマーを操作したときに消える
