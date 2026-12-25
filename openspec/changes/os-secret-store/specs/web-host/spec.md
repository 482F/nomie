## ADDED Requirements

### Requirement: 本体の Worker に登録のパスワードの扱いを渡す

client-web のページは、起動の引数の登録のパスワードの扱いを、client-core の `decideHostStart` で決め SHALL る。
Tauri の中では、保管庫のコマンド `secret_get_or_create('registration-passwords-v1')` で秘密を読み、長さ 32 の `ArrayBuffer` なら取り出せない AES-GCM の鍵にする。
コマンドが誤りか、長さ 32 の `ArrayBuffer` でなければ、扱いは「使えない」(誤りの名前と message) である。Tauri の外 (ブラウザ版) では、扱いは平文である。
ページは、扱いを起動の引数で本体に渡す (「本体は専用の Worker に置く」)。

#### Scenario: ブラウザ版

- **WHEN** 中継サーバを立て、ブラウザでページを開き、`#/` の開くフォームからワークスペースを開いてから、OPFS の端末固有の DB の登録の行を読む
- **THEN** 外枠の接続の状態は接続済みで、2 つの列は入れたパスワードそのものである

#### Scenario: 扱いを決める

- **WHEN** test が `decideHostStart` に、Tauri の外・保管庫が長さ 32 を返す Tauri の中・保管庫が reject する Tauri の中・保管庫が数の配列を返す Tauri の中、をそれぞれ渡す
- **THEN** 扱いは、平文・鍵 (取り出せない)・使えない (誤りの名前と message)・使えない、である

### Requirement: 保管庫の鍵を作り直す

ページは、保管庫のコマンド `secret_reset('registration-passwords-v1')` を呼び、成功したらページを読み込み直す口を、画面に出 SHALL す (ui-shell の「保管庫を使えないときの表示」)。
読み込み直したページは、新しい秘密で本体を用意する。`secret_reset` が失敗したら、読み込み直さずに理由を返す。

#### Scenario: 作り直す

- **WHEN** Android で、保管庫を読めない状態のアプリで「保管庫の鍵を作り直す」を押して確かめる
- **THEN** ページは読み込み直され、保管庫を読めないことは出ず、ワークスペースを作れる

## MODIFIED Requirements

### Requirement: 本体は専用の Worker に置く

client-web は、本体を、ページが作る専用の Worker に置き、画面の側の端末の層とは MessagePort でつな SHALL ぐ。
ワークスペース DB・端末固有の DB・中身の DB の接続は、本体の Worker の中で、DB ごとの Worker に置く。
client-web のファイルで本体の側 (client-core の本体の側の module、pinipi のクライアント、sql-store) を import するのは、本体の Worker の入口だけである。本体の Worker の入口はどこからも import されず、ページの module を import しない。
ページは、本体の Worker を作った直後に、通り道より前の最初のメッセージ (起動の引数) で、端末の印 (device-mark) と登録のパスワードの鍵 (「本体の Worker に登録のパスワードの鍵を渡す」) を渡す。本体は、起動の引数を受けるまで端末の層を用意せず、受けた値を端末の層に渡す。起動の引数が形に合わなければ、本体は用意の失敗を通り道に知らせる。Worker の名前に値を入れない。
画面の側のつなぐ処理が決着する前に本体の Worker が失敗 (module の読み込みの失敗など) を出したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にし、本体の Worker を終える。

#### Scenario: 画面の側から使う

- **WHEN** 中継サーバを立て、ページを開き、`#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページの外の Worker で端末の層が動き、ページのエラーは出ない

#### Scenario: ビルドした画面

- **WHEN** 中継サーバを立て、client-web をビルドし、ビルドしたものを開いて `#/` の開くフォームからそのサーバのワークスペースを開く
- **THEN** 外枠の接続の状態は接続済みになり、ページのエラーは出ない
