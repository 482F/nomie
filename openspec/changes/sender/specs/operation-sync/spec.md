## ADDED Requirements

### Requirement: 投函口から取り込んだ operation の配布

同期の仕組みは、投函口から取り込んで applied になった operation (`origin: 'dropped'`) を、手元で作った operation と同じく、その operation のプラグインを読み込んでいる接続中の ally に配 SHALL る。
受け取った側は、ほかの経路で既に持っている operation を id で重複として除く。

#### Scenario: 取り込んだ operation が届く

- **WHEN** 端末 A が投函口から operation を取り込んだとき、端末 B が A と接続している
- **THEN** B は、接続し直さずに、その operation を受信して consume する

### Requirement: 空に終わった欠番の取り寄せ

同期の仕組みは、受信した operation の欠番による取り寄せが何も記録せずに終わったとき、その (plugin, actor) の欠番の位置を接続の間覚え、同じ欠番では取り寄せ直さな SHALL い。接続し直すと忘れる。

#### Scenario: 埋まらない欠番

- **WHEN** どの ally も持たない欠番のある送り手の operation が、接続中に 2 回配られる
- **THEN** 欠番による取り寄せは 1 回だけ行われる
