## MODIFIED Requirements

### Requirement: 本体は専用の Worker に置く

client-web は、本体を、ページが作る専用の Worker に置き、画面の側の端末の層とは MessagePort の形の通り道でつな SHALL ぐ。
web 版は MessagePort そのものでつなぎ、Tauri 版は、メッセージを 1 つのテキストにして Rust の中継 (PC 版) かページの中の取り次ぎ (Android 版) で運ぶ (tauri-host)。
ワークスペース DB・端末固有の DB・中身の DB の接続は、本体の Worker の中で、DB ごとの Worker に置く。
client-web のファイルで本体の側 (client-core の本体の側の module、pinipi のクライアント、sql-store) を import するのは、本体の Worker の入口 (web 版の `host.ts` と Tauri 版の `host-side/tauri-host.ts`) と、
入口が共に使う組み立て (`host-side/` の中の module) だけである。`host.ts` が import するのは `host-side/` の module だけで、`host-side/` の module は `host-side/` の中だけを import する。
本体の Worker の入口はどこからも import されず、ページの module を import しない。
ページは、本体の Worker の名前に端末の印を入れて Worker を作り、本体はそれを読んで端末の層に渡す (device-mark)。
画面の側のつなぐ処理が決着する前に本体の Worker が失敗 (module の読み込みの失敗など) を出したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にし、本体の Worker を終える。

#### Scenario: 画面の側から使う

- **WHEN** 中継サーバを立て、ページを開き、`#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページの外の Worker で端末の層が動き、ページのエラーは出ない

#### Scenario: ビルドした画面

- **WHEN** 中継サーバを立て、client-web をビルドし、ビルドしたものを開いて `#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページのエラーは出ない
