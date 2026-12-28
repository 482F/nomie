## ADDED Requirements

### Requirement: 投函口から取り込んだ operation の配布

同期の仕組みは、投函口から取り込んで applied になった operation (`origin: 'dropped'`) を、手元で作った operation と同じく、その operation のプラグインを読み込んでいる接続中の ally に配 SHALL る。
受け取った側は、ほかの経路で既に持っている operation を id で重複として除く。

#### Scenario: 取り込んだ operation が届く

- **WHEN** 端末 A が投函口から operation を取り込んだとき、端末 B が A と接続している
- **THEN** B は、接続し直さずに、その operation を受信して consume する

## MODIFIED Requirements

### Requirement: 欠番の検知

ally から受信した operation を記録したあとで、その `seq` が、その (`plugin`, `actor`) について 1 から欠けずに持っている最大の `seq` より大きい場合 (それより前に欠番がある場合)、
接続中の ally から 1 台ずつ、持っていない operation を取り寄せ SHALL る。
ただし、actor が `sender` の一覧にある送り手のもので、同じ接続の間に、同じ欠番による取り寄せがすべての ally で成功して何も記録しなかったときは、取り寄せ直さない。
メンバーの actor の欠番と、失敗した取り寄せのあとの欠番は、今までどおり受信のたびに取り寄せる。接続し直すと覚えた欠番を忘れる。

#### Scenario: 取り逃した operation

- **WHEN** 端末 B が、端末 A の tag の operation の `seq` 1 を持たないまま `seq` 2 を受信する
- **THEN** B は接続中の ally から取り寄せ、`seq` 1 の operation も受信して consume する

#### Scenario: 埋まらない送り手の欠番

- **WHEN** どの ally も持たない欠番のある送り手の operation が、接続中に 2 回配られる
- **THEN** 欠番による取り寄せは 1 回だけ行われる

#### Scenario: 失敗した取り寄せのあとの欠番

- **WHEN** 欠番による取り寄せが ally の時間切れで失敗したあとで、同じ欠番の後ろの operation をもう 1 度受信する
- **THEN** もう 1 度取り寄せる
