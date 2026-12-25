## MODIFIED Requirements

### Requirement: web 版のページが印を本体に渡す

client-web のページは、本体の Worker を作る前に端末の印を決め、Worker の名前に入れて Worker を作 SHALL る。本体は Worker の名前から印を読んで、端末の層に渡す。
Tauri 版 (PC 版と Android 版) なら、印を決めるのは本体の Worker を作るページ (PC 版は本体のウィンドウのページ、Android 版は画面のページ) で、Rust のコマンド `device_mark` の結果、結果が無ければ固定の値 `unknown` である。ブラウザ版は `unknown` である。
(パスワードの change が、印を Worker の名前から起動の引数に移す。後に入れる方が、その形に合わせて書き直す)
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

## ADDED Requirements

### Requirement: Tauri の Android 版は ANDROID_ID から印を作る

client-tauri の Rust の側は、Android 版で、`Settings.Secure.ANDROID_ID` のハッシュを `device_mark` で返 SHALL す。返す値は、`nomie-device-mark-v1:` と ID をつないだ UTF-8 の SHA-256 の 16 進で、生の ID は返さない。読めないか空なら、コマンドは無いことを返す。

#### Scenario: Android の印

- **WHEN** Android のエミュレーターで client-tauri を起動し、本体を持つページから `device_mark` を呼ぶ
- **THEN** 結果は `nomie-device-mark-v1:` と `ANDROID_ID` をつないだものの SHA-256 の 16 進である
