## MODIFIED Requirements

### Requirement: web 版のページが印を本体に渡す

client-web のページは、本体の Worker を作る前に端末の印を決め、起動の引数 (web-host の「本体は専用の Worker に置く」) で本体に渡 SHALL す。本体は起動の引数から印を読んで、端末の層に渡す。
Tauri の PC 版 (Tauri の中で動いていて Android でない) なら、印は Rust のコマンド `device_mark` の結果で、結果が無ければ固定の値 `unknown` である。それ以外 (ブラウザ版と Android 版) は `unknown` である。
`device_mark` の呼び出しが失敗したら、ページはつなぐ処理を `TerminalSetupFailedError` で失敗にする。
本体は、起動の引数の印が空か文字列でなければ、用意の失敗を通り道に知らせる。

#### Scenario: ブラウザ版の印

- **WHEN** ブラウザでページを開いてワークスペースを開く
- **THEN** 端末固有の DB の登録の行の端末の印は `unknown` で、ページを再読み込みしても actorId は変わらない

#### Scenario: 名前の往復

- **WHEN** 印と鍵から起動の引数を作り、その引数を本体の側の読む関数で読む (Worker の名前は使わなくなったが、シナリオの名前は残す)
- **THEN** 読んだ印と鍵は元のものと等しく、印が空か、形の違う引数を読むと例外を投げる
