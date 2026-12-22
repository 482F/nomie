# Proposal

## Why

nomie を Windows と Android のアプリとして使いたい (2026-12-22 にユーザーが依頼し、方式に Tauri 2 を選んだ)。
architecture.md の「画面と本体を分ける」は、Tauri で本体を置ける場所と通り道を用意できることを前提にしているが、client-tauri が無いので確かめていない。
境の上に画面と機能が積み上がるほど、この前提が崩れたときに作り直す範囲が広がるので、機能を足す前に土台を作る。
この change で確かめるのは、1 つのウィンドウで本体を web 版と同じくページの Worker に置く形までで、複数のウィンドウのための置き場所と通り道は次の change で確かめる。

Android 版は画面を `http://tauri.localhost` (secure context) から開くので、LAN の IP の http で開いた web 版で使えなかった Web Crypto・Web Locks・OPFS が使える見込み
(backlog [4] の「中継サーバの配置」の「スマホは使えない」を、証明書なしで避けられる)。

試作 (コミットしていない。`/root/work/tauri-proto`、Tauri 2.13.1、今の client-web のビルドをそのまま載せたもの) で、Claude の環境で Android の APK がビルドできることを確かめた
(debug 3 分 48 秒、release 2 分 50 秒、arm64 の release は 12 MB)。実機での動作は確かめていない。

## What Changes

- nomie に pnpm workspace の新しいパッケージ `client-tauri` (`@nomie/client-tauri`) を足す。中身は Tauri 2 のアプリの設定 (`src-tauri/`) とビルドのスクリプトで、JavaScript のコードを持たない
- アプリの画面は client-web のビルドしたもの (`client-web/dist`) をそのまま使う。ページ・本体の Worker・保存先 (sqlite-wasm の opfs-sahpool で webview の OPFS) は web 版と同じコード
- 1 つのウィンドウだけを開く。Windows は単一のインスタンスのプラグインで 2 回目の起動を前のウィンドウに渡す。Android は 1 つの Activity
- アプリの識別子 (Android のパッケージ名と、webview の保存場所を決める) と、画面の scheme (`http://tauri.localhost`、`useHttpsScheme` は既定の false) を固定する
- Android では、平文の通信 (LAN の中継サーバへの `ws://`) を release のビルドでも許す
- Android では、アプリのデータをクラウドのバックアップと機種変更の移行から外す (端末固有の保存先を複製しない)
- Android の release の署名の鍵の置き場所を決め、署名の設定を作る (design の「ユーザーが判断する点」の 4)
- Rust の側はコマンドを足さず、プラグインは Windows の単一のインスタンスのものだけ。雛形が足す `tauri-plugin-log` は外し、capability を置かない
- `scan:deps` を `src-tauri/Cargo.lock` にも掛ける
- ビルドの手順を readme と CLAUDE.md に書く。Android の APK は Claude の環境でもビルドでき、Windows はビルドする場所をユーザーが決める (design の「ユーザーが判断する点」の 5)

### 未決事項の決め方

backlog の「client-tauri」の項目の扱い:

- 本体 (端末の層) を置く場所と、ウィンドウの間の通り道: この change では 1 つのウィンドウに限り、web 版と同じくページが作る専用の Worker に置く。
  複数のウィンドウ (architecture.md では Tauri 版の必須の要件) と、そのための置き場所 (隠したウィンドウか別のプロセスか) は次の change で決める (design の Non-Goals)
- sqlcipher で DB を暗号化すること、DB をファイル (webview の外) に置くこと: この change では入れない。データは webview の OPFS に置く。
  入れるときはその端末のデータを移すか、ほかの端末から取り寄せ直す (design の Decision 2)
- D&D などの web と Tauri で違う実装 (「遅延読み込みと添付ファイル」): 使い手が無いので、この change では扱わない

## Capabilities

### New Capabilities

- `tauri-app`: client-web の画面と本体を Tauri 2 のアプリ (Windows と Android) に載せること。識別子と scheme の固定、1 つのウィンドウ、Android の平文の通信

### Modified Capabilities

なし (web-host の要件は、Tauri の webview の中でも同じコードで満たす)

## Impact

- backlog [4] で受け入れた弱点の前提 (「Tauri 版はファイルなので起きない」) は、この change の後もまだ成り立たない (design の「ユーザーが判断する点」の 2)
- 新しいパッケージ `client-tauri`。pnpm workspace と lockfile に `@tauri-apps/cli` が入る (devDependencies)。Rust の crate (`tauri`・`tauri-build`・`serde`・`serde_json`) が `src-tauri/Cargo.lock` に入る
- ビルドに Rust と、Android は Android SDK・NDK・Java が要る (nix の devShell に入れるかは tasks で決める)
- client-core・client-web・test のコードは変えない。type-check・test・lint の対象も変わらない (client-tauri は TypeScript を持たない)
- document: architecture.md の「画面と本体を分ける」の前提と状態、backlog の「client-tauri」、readme
