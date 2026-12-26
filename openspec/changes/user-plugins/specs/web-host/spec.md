## ADDED Requirements

### Requirement: CSP

client-web の web 版のビルド (`vite build`) のページ (`index.html`) は、meta で CSP を付け SHALL る。dev サーバと、Tauri の CLI から呼ばれたビルド (`TAURI_ENV_PLATFORM` がある) には付けない。script は自身と blob: と wasm だけ、Worker は自身と blob:、style は自身と inline、object と frame は無し、接続は自身と https・wss・ws。
CSP の違反は、ページが受けて console.error に出す。CSP の下で、web-host と ui-shell の確かめのシナリオが通る。

#### Scenario: 違反しない

- **WHEN** browser-check のビルドしたもののシナリオを走らせる
- **THEN** CSP の違反の報告 (console のエラー) が出ない

#### Scenario: Tauri のビルドには付けない

- **WHEN** `TAURI_ENV_PLATFORM` を与えて client-web をビルドする
- **THEN** `dist/index.html` に CSP の meta が無い

### Requirement: プラグインの写しを OPFS に置く

client-web は、プラグインの写しを OPFS の `/nomie/plugins/<名前>/` に置 SHALL く (ワークスペースのフォルダの外)。本体は用意の前にそこから core を読み、ページは mount の前にそこから ui を読む。

#### Scenario: 再読み込みの後も残る

- **WHEN** ブラウザでプラグインを取り込み、ページを再読み込みする
- **THEN** プラグインの画面にそのプラグインがある
