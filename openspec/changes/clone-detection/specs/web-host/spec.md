## MODIFIED Requirements

### Requirement: 本体は専用の Worker に置く

client-web は、本体を、ページが作る専用の Worker に置き、画面の側の端末の層とは MessagePort でつな SHALL ぐ。
ワークスペース DB・端末固有の DB・中身の DB の接続は、本体の Worker の中で、DB ごとの Worker に置く。
client-web のファイルで本体の側 (client-core の本体の側の module、pinipi のクライアント、sql-store) を import するのは、本体の Worker の入口だけである。本体の Worker の入口はどこからも import されず、ページの module を import しない。
ページは、本体の Worker の名前に、Tauri の PC 版なら OS の端末の ID を、それ以外は無いことを入れて Worker を作る。本体はそれを読んで端末の印にする (device-mark)。
画面の側のつなぐ処理が決着する前に本体の Worker が失敗 (module の読み込みの失敗など) を出したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にし、本体の Worker を終える。

#### Scenario: 画面の側から使う

- **WHEN** 中継サーバを立て、ページを開き、`#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページの外の Worker で端末の層が動き、ページのエラーは出ない

#### Scenario: ビルドした画面

- **WHEN** 中継サーバを立て、client-web をビルドし、ビルドしたものを開いて `#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページのエラーは出ない

