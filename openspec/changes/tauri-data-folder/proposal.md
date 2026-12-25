# Proposal

## Why

Tauri 版 (Windows・Android) は、client-web のビルドを webview で読み、DB を webview の OPFS に置いている。そのため:

- アプリを消すと (Android のアンインストール、Windows で webview のデータを消すとき)、その端末だけにある operation (まだ配っていないもの) が消える
- DB とその中のパスワード (端末固有の DB の接続の設定) が平文で、webview のデータのフォルダにある
- Linux の WebKitGTK は OPFS の同期の口 (`createSyncAccessHandle`) が無く、保存が通らない
- 本体 (端末の層) は 1 つのウィンドウの Worker にあり、ウィンドウを複数開けない (architecture.md の「画面と本体を分ける」は、Tauri 版でウィンドウを複数開けることを必須としている)

2026-12-25 にユーザーが、backlog の「client-tauri」のうち、OPFS から外へ出すこと・sqlcipher での暗号化・本体の置き場所とウィンドウの間の通り道を、一緒に進めるよう頼んだ。
同じ日に、リムーバブルディスクの中のフォルダを開く想定で、「この PC でどの位置のワークスペースを開いたか」を PC の中に残さないことを求めた。また、Windows 版で拡張子を nomie に割り当て、データのフォルダの目印のファイルをダブルクリックすると、その配下のワークスペースだけを見るインスタンスが起動する形を希望した
(例: `D:\nomie-workspaces\` を開くと `D:\nomie-workspaces\workspace-{a,b,c}\` が見え、`C:\nomie-workspaces` は関知しない。ファイル名と拡張子はこちらで決めてよい)。

## What Changes

- **データのフォルダ**: Tauri 版のデータを、使う人が選べるフォルダに置く。目印のファイル `workspaces.nomie` と、ワークスペースごとのフォルダ (今の OPFS と同じ 3 つの DB) を持つ。
  拡張子 `.nomie` を nomie に割り当て (Windows の NSIS のインストーラ)、目印を開くとそのフォルダを開く
- **DB を Rust に移す**: DB を Rust (rusqlite と、同梱の sqlcipher) で開き、tsutil の `SqlExecutor` を Tauri のコマンドで実装する。webview の OPFS と sqlite-wasm は Tauri 版では使わない
- **暗号化**: すべての DB (ワークスペース DB・端末固有の DB・中身の DB) を sqlcipher で暗号化する。鍵はデータのフォルダごとの乱数で、PC には置かず、
  目印のファイル (と、その写し) に、開いた端末ごとの鍵 (OS の保管庫の、端末に 1 つの秘密) で包んだものと、作るときに必ず決める合言葉で包んだものを置く
- **PC に位置を残さない**: 開いたデータのフォルダの場所を、アプリのデータ・保管庫・webview の保存領域・最近使ったファイルなどに残さない (使う人が既定に決めたものを除く)
- **本体のウィンドウ**: PC 版では、データのフォルダごとに 1 つの見えないウィンドウ (本体のウィンドウ) の Worker に本体を置く。画面のウィンドウはいくつでも開け、Rust のコマンドが中継する通り道で本体につなぐ (違うデータのフォルダのウィンドウとは仕組みで分ける)。
  本体が落ちるか読み直されたら、Rust が DB の接続を閉じ、画面は閉じた状態になって開き直すボタンを出す。
  Android は 1 つのウィンドウのままで、本体はそのウィンドウの Worker に置き、DB だけ Rust に移す
- **新しいウィンドウ**: PC 版で、同じデータのフォルダの画面のウィンドウを追加で開ける。最後の画面のウィンドウを閉じると、そのフォルダの本体を閉じる
- **複製の検出の印**: 端末の印に、データのフォルダの場所を含め、Android も端末の ID (`ANDROID_ID`) から作る (同じ PC でフォルダを写したとき、共有ストレージのフォルダを別の Android で開いたときに見分けるため)
- **戻した写しを見つける**: PC の側 (位置を含まない表) とデータのフォルダの両方に開いた回数を持ち、バックアップから同じ場所に戻したフォルダの actorId を振り直す
- **前の版のデータは移さない**: OPFS にある今のワークスペースは読まず、消さない
- web 版は変えない (OPFS・1 つのタブ・暗号化なし)

## backlog の未決事項をどう決めたか

`document/backlog.md` の「client-tauri」:

1. sqlcipher (https://github.com/tauri-apps/plugins-workspace/pull/2553): plugin-sql ではなく、rusqlite の同梱の sqlcipher を使う (design の Decision 2)。
   保存先の口 (`TerminalStorage`) と形式の記録は変えない (鍵は口の実装が持つ。`persist-terminal` の Decision 1 の見込みのとおり)
2. 本体の置き場所: 隠したウィンドウ (ユーザーが判断する点の 3)。見えない webview の timer の間引きは、Linux で確かめた (Worker は間引かれず、ページの main thread は間引かれる)。Windows は未確認 (tasks 0.1)
3. 通り道の開け閉めと、本体が落ちたことの検出: 画面のウィンドウが閉じたことを Rust が本体に知らせる。本体のページの世代が終わったことは Rust が画面に知らせる (Decision 6、ユーザーが判断する点の 7)
4. CSP: ユーザーがプラグインを読み込めるようにするときに考える (2026-12-25 のユーザーの判断)。この change では変えない
5. LAN の IP の中継サーバへの `ws://`: そのうち VPS の `wss://` でつなぐので、問題が起きるまで対応しない (2026-12-25 のユーザーの判断)

## Capabilities

### New Capabilities

- `tauri-data-folder`: データのフォルダ (目印のファイル・置き方・開き方・排他・鍵)
- `tauri-host`: 本体のウィンドウ・画面のウィンドウ・通り道・Rust の DB

### Modified Capabilities

- `tauri-app`: 1 つのウィンドウの前提をやめ、2 回目の起動と目印のファイルの扱い、関連付けを足す
- `terminal`: 画面の文脈が閉じたことの知らせ (本体が通り道ごとの後始末をする)
- `device-mark`: PC 版の印にデータのフォルダの場所を含める

## Impact

- `client-tauri/src-tauri/` (Rust: DB のコマンド、データのフォルダ、鍵、ウィンドウの管理、関連付け、capability)
- `client-tauri/src/` (新しい: 本体のウィンドウのページ、`SqlExecutor` の実装、画面のウィンドウの通り道)
- `client-web/src/host.ts` (保存先の口を外から受け取れる形に分ける)、`client-web/src/terminal.ts` (Tauri の通り道を選ぶ)、`src/shell/` (データのフォルダと合言葉の画面。汎用の部品は vueutil)
- `client-core/src/terminal-channel/` (画面の文脈が閉じたことの知らせ)
- 依存: rusqlite (bundled-sqlcipher-vendored-openssl)、OS の保管庫の端末の鍵 (パスワードのスレッドが作る)、Argon2・HKDF・AEAD の crate
- 並行する作業: パスワードを OS の保管庫に置く change (端末の鍵を使わせてもらう)、Android のバックグラウンド同期 (本体の置き場所)、file プラグイン (中身の DB の使い方。この change は中身の DB の場所だけを変える)
