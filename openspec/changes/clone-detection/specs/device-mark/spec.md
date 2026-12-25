## ADDED Requirements

### Requirement: web 版の本体が印を作る

client-web のページは、本体の Worker を作る前に、Tauri の中で動いていれば OS の端末の ID を読み (「Tauri の PC 版は OS の端末の ID を渡す」)、Worker の名前に `{"machineId": <ID か null>}` の JSON を入れて Worker を作 SHALL る。
本体は Worker の名前を読み、端末の ID があれば、`nomie-device-mark-v1:` とその ID をつないだ UTF-8 の SHA-256 の 16 進を端末の印にする (OS の ID をそのまま保存しない)。
無いか、名前を読めなければ、端末の印は固定の値 `unknown` である。

#### Scenario: ブラウザ版の印

- **WHEN** ブラウザでページを開いてワークスペースを開く
- **THEN** 端末固有の DB の登録の行の端末の印は `unknown` で、ページを再読み込みしても actorId は変わらない

### Requirement: Tauri の PC 版は OS の端末の ID を渡す

client-tauri の Rust の側は、OS の端末の ID を返すコマンド `machine_id` を持 SHALL つ。Windows はレジストリの `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography` の `MachineGuid`、
Linux は `/etc/machine-id` か、無ければ `/var/lib/dbus/machine-id` の空白を除いた中身で、読めないか空なら、無いことを返す。Android では無いことを返す。
ページは、Tauri の中で動いているとき、このコマンドの結果を本体に渡す。コマンドが失敗したら、無いことにしてコンソールに出す。

#### Scenario: Linux の端末の ID

- **WHEN** `/etc/machine-id` に値のある Linux で、client-tauri の Rust の `machine_id` を呼ぶ
- **THEN** 結果は `/etc/machine-id` の空白を除いた中身である

#### Scenario: Linux の Tauri 版の印

- **WHEN** Linux で client-tauri を起動してワークスペースを開く
- **THEN** 端末固有の DB の登録の行の端末の印は、`nomie-device-mark-v1:` と `/etc/machine-id` の中身をつないだものの SHA-256 の 16 進である

#### Scenario: Windows の端末の ID

- **WHEN** Windows で client-tauri の Rust の `machine_id` を呼ぶ
- **THEN** 結果はレジストリの `MachineGuid` の値である
