## MODIFIED Requirements

### Requirement: Tauri の PC 版は OS の端末の ID から印を作る

client-tauri の Rust の側は、OS の端末の ID とデータのフォルダの場所のハッシュを返すコマンド `device_mark` を持 SHALL つ (PC 版と Android 版)。
Android の端末の ID は `Settings.Secure.ANDROID_ID` で、読めないか空なら、コマンドは無いことを返す。
OS の端末の ID は、Windows はレジストリの `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography` の `MachineGuid`、
Linux は `/etc/machine-id` か、無ければ `/var/lib/dbus/machine-id` の空白を除いた中身で、読めないか空なら、コマンドは無いことを返す。
データのフォルダの場所は、呼んだ本体のウィンドウのデータのフォルダの、正規化した絶対パスである。
返す値は、`nomie-device-mark-v2:`、ID、改行、データのフォルダの場所をつないだ UTF-8 の SHA-256 の 16 進で、生の ID とパスは返さない。

#### Scenario: 同じ PC でデータのフォルダを写す

- **WHEN** データのフォルダを同じ PC の別の場所に写し、両方を開く
- **THEN** 写した側のワークスペースは、用意で actorId を振り直す

#### Scenario: Linux の端末の ID

- **WHEN** 値のあるファイルを `/etc/machine-id` の代わりに渡し、データのフォルダの場所を `/data/a` として、Rust の印を作る関数を呼ぶ
- **THEN** 結果は `nomie-device-mark-v2:`、ファイルの空白を除いた中身、改行、`/data/a` をつないだものの SHA-256 の 16 進で、ファイルが無いか空なら無いことを返す

#### Scenario: Linux の Tauri 版で呼ぶ

- **WHEN** Linux で client-tauri を起動してデータのフォルダを開き、本体のウィンドウのページから `device_mark` を呼ぶ
- **THEN** 結果は `nomie-device-mark-v2:`、`/etc/machine-id` の中身、改行、データのフォルダの場所をつないだものの SHA-256 の 16 進で、ワークスペースを開ける

#### Scenario: Windows の端末の ID

- **WHEN** Windows で client-tauri を起動してデータのフォルダを開き、本体のウィンドウのページから `device_mark` を呼ぶ
- **THEN** 結果は `nomie-device-mark-v2:`、レジストリの `MachineGuid` の値、改行、データのフォルダの場所をつないだものの SHA-256 の 16 進である

### Requirement: web 版のページが印を本体に渡す

client-web のページは、本体の Worker を作る前に端末の印を決め、Worker の名前に入れて Worker を作 SHALL る。本体は Worker の名前から印を読んで、端末の層に渡す。
Tauri 版 (PC 版と Android 版) なら、印を決めるのは本体の Worker を作るページ (PC 版は本体のウィンドウのページ、Android 版は画面のページ) で、Rust のコマンド `device_mark` の結果、結果が無ければ固定の値 `unknown` である。ブラウザ版は `unknown` である。
`device_mark` の呼び出しが失敗したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にする。
本体は、読めない Worker の名前を例外にする (「起動した」の前なので、ページのつなぐ処理は `TerminalSetupFailedError` で失敗する)。

#### Scenario: ブラウザ版の印

- **WHEN** ブラウザでページを開いてワークスペースを開く
- **THEN** 端末固有の DB の登録の行の端末の印は `unknown` で、ページを再読み込みしても actorId は変わらない

#### Scenario: 名前の往復

- **WHEN** 印から Worker の名前を作り、その名前を読む
- **THEN** 読んだ印は元の印と等しく、印の形でない名前を読むと例外を投げる

#### Scenario: Android で別の端末に写す

- **WHEN** Android の共有ストレージのデータのフォルダを別の Android の端末に写し、合言葉で開く
- **THEN** 写した側のワークスペースは、用意で actorId を振り直す
