# device-mark Specification

## Purpose

端末ごとの印を、アプリの組み立てが作って本体に渡す。端末の層は、登録の行の印の写しと今の印が違えば、用意で actorId を振り直す (terminal を参照)。
Tauri の PC 版は OS の端末の ID のハッシュで、データを別の PC に写したことを見つける。ブラウザ版と Android 版は固定の値で、何も見つけない。

## Requirements

### Requirement: web 版のページが印を本体に渡す

client-web のページは、本体の Worker を作る前に端末の印を決め、Worker の名前に入れて Worker を作 SHALL る。本体は Worker の名前から印を読んで、端末の層に渡す。
Tauri の PC 版 (Tauri の中で動いていて Android でない) なら、印は Rust のコマンド `device_mark` の結果で、結果が無ければ固定の値 `unknown` である。それ以外 (ブラウザ版と Android 版) は `unknown` である。
`device_mark` の呼び出しが失敗したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にする。
本体は、読めない Worker の名前を例外にする (「起動した」の前なので、ページのつなぐ処理は `TerminalSetupFailedError` で失敗する)。

#### Scenario: ブラウザ版の印

- **WHEN** ブラウザでページを開いてワークスペースを開く
- **THEN** 端末固有の DB の登録の行の端末の印は `unknown` で、ページを再読み込みしても actorId は変わらない

#### Scenario: 名前の往復

- **WHEN** 印から Worker の名前を作り、その名前を読む
- **THEN** 読んだ印は元の印と等しく、印の形でない名前を読むと例外を投げる

### Requirement: Tauri の PC 版は OS の端末の ID から印を作る

client-tauri の Rust の側は、PC 版で、OS の端末の ID のハッシュを返すコマンド `device_mark` を持 SHALL つ。
OS の端末の ID は、Windows はレジストリの `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography` の `MachineGuid`、
Linux は `/etc/machine-id` か、無ければ `/var/lib/dbus/machine-id` の空白を除いた中身で、読めないか空なら、コマンドは無いことを返す。
返す値は、`nomie-device-mark-v1:` と ID をつないだ UTF-8 の SHA-256 の 16 進で、生の ID は返さない。

#### Scenario: Linux の端末の ID

- **WHEN** 値のあるファイルを `/etc/machine-id` の代わりに渡して、Rust の印を作る関数を呼ぶ
- **THEN** 結果は `nomie-device-mark-v1:` とファイルの空白を除いた中身をつないだものの SHA-256 の 16 進で、ファイルが無いか空なら無いことを返す

#### Scenario: Linux の Tauri 版で呼ぶ

- **WHEN** Linux で client-tauri を起動し、ページから `device_mark` を呼ぶ
- **THEN** 結果は `nomie-device-mark-v1:` と `/etc/machine-id` の中身をつないだものの SHA-256 の 16 進で、ワークスペースを開ける

#### Scenario: Windows の端末の ID

- **WHEN** Windows で client-tauri を起動し、ページから `device_mark` を呼ぶ
- **THEN** 結果は `nomie-device-mark-v1:` とレジストリの `MachineGuid` の値をつないだものの SHA-256 の 16 進である
