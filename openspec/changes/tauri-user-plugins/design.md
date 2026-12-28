# Design

## ユーザーが判断する点

後から変えられる点として暫定で決めて進めた (2026-12-26 のユーザーの「後から変更できそうな点であれば暫定で進めちゃって」)。戻すコードの量で並べる:

1. **写しの置き場所はデータのフォルダごと** (PC やアプリの側でなく)。写しはそのフォルダのワークスペースと一緒に別の端末へ写る。代わりに、同じ PC の別のデータのフォルダでは、同じ写しをもう一度取り込む。
   変えるときは置き場所の口 (`shelf_ui`・`shelf_host`) の中だけ (写しは入れ直せば戻る)
2. **置き場所は暗号化した 1 つの DB** (`plugins.db`、フォルダの鍵)。平文のファイルにしない (下の Decision 1)。データのフォルダの形に 1 つのファイルが増える
3. **土台の枝**: main に `music-base` (ユーザーのプラグイン・共有のライブラリ・file プラグイン)、`user-plugin-folder`、`background-sync-core` (Android の QuickJS の本体) を合わせた。
   Windows のトレイとタブ (`tab-ui-tray`)、端末ごとの設定とタイマー (`device-settings-timer`)、つながないワークスペースの接続 (`local-connect`) は合わせていない

## Context

- web 版の写しの置き場所は OPFS の `/nomie/plugins` (端末に 1 つ)。中の形 (`<名前>/<版>/`・`current.json`・`status.json`) は `client-core/src/user-plugin/shelf.ts` が決め、保存先は `ShelfStorage` (list・read・write・remove) で差し替えられる
- Tauri 版の DB は Rust のデータのフォルダの sqlcipher (change `tauri-data-folder`)。nomie の窓は incognito なので webview の保存は残らない
- 本体は、PC は見えない本体のウィンドウのページの Worker、Android は Rust の中の QuickJS (change `android-sync-engine`)。どちらも `client-web/src/host-side/rust-host.ts` で組み立てる
- 写しの読み込み (`load.ts`) は、共有のモジュールの再 export の module の URL を `import.meta.url` で受け取り、写しの指定子に書いていた。QuickJS の rquickjs は、宣言しただけの module に `import.meta` を付ける口を持たない

## Decisions

### 1. 写しの置き場所はデータのフォルダの暗号化した DB

- `nomie-store` の `shelf.rs`: 表 `shelf_files (path, data)` に、区間を `/` でつないだパスごとの中身を置く。区間は英数字と `.`・`_`・`-` だけ (`.`・`..` は断る)。ファイルの下・フォルダの上に書くことは断る。比べは `substr` (LIKE の `_` を避ける)
- 開くのはフォルダごとに 1 回 (初めて使うとき)。フォルダを落とすと閉じ、WAL を取り込む
- 理由: 写しは開いたデータを読めるコード。平文で置くと、フォルダに書ける人 (同期の道具・共有のフォルダ) がコードを差し込める。フォルダの DB と同じく sqlcipher で暗号化と認証をする
- 比べた案: 版のフォルダをファイルで置き、中身をフォルダの鍵の AEAD で包む (ファイルの数だけ包み、消す・並べるを自分で書く)

### 2. 画面と本体の口

- 画面のウィンドウは `shelf_ui` (そのウィンドウのフォルダだけ)、PC の本体のウィンドウは `shelf_host` (世代を確かめる)、QuickJS は `exec` の `shelf_host`。どれも `{ op, path, data }` の JSON で、中身は base64
- TS の `createRustShelfStorage` が base64 を自分で変換する (QuickJS に atob・btoa が無い)
- 理由: 3 つの呼び手が同じ形で呼べる。写しは小さく、読むのは用意のときだけ

### 3. 写しを読む関数は URL と名前空間を返す

- `ImportModule = (text) => Promise<{ url, module }>`。再 export の module は URL を自分で書かない (`__nomieSharedUrl` をやめた)
- ブラウザの Worker とページは blob: (`importBlobModule`)、Node のテストは data:、QuickJS は `nomie-module:<番号>` の名前で `Module::declare` して評価する (`__nomie.importModule(name, text)` が `{ done, ns }` を返す)。
  QuickJS は相対でない指定子をそのまま名前にし、宣言済みの module を名前で見つけるので、静的と動的な import が通る (loader を足さない)
- 比べた案: QuickJS の生の API で `import.meta.url` を宣言の後・評価の前に入れる (unsafe の FFI が要る)。写しのテキストの `import.meta.url` を文字で置き換える (写しの中身を変える)

### 4. 写しを読む時と、始め直し

- 画面のウィンドウは、データのフォルダを開いてから外枠を描く前に、フォルダの印 (`folder_state` の `safe`) を見て、写しの ui を 1 回だけ読む
- 本体は用意の前に読む (web 版と同じ)。PC の本体のページは `host_hello` の `safe`、QuickJS は `host_safe` で印を受ける
- 写しを変えたら、プラグインの画面が `folder_restart_host(safe)` を呼んでからページを読み直す。Rust は今の世代を終え (同じフォルダのほかの画面のウィンドウは閉じた状態になる)、
  PC は本体のウィンドウのページを読み直し、QuickJS は新しい世代で始める (裏の同期の持ち分は残る)。`safe` の印はフォルダを落とすまで残る
- 理由: web 版の再読み込み (本体を引き継いで作り直す) に当たる。PC の画面のウィンドウを読み直しても、本体は残るため

### 5. Tauri の CSP

- web 版の `contentSecurityPolicy` と同じ中身に、`connect-src` へ `ipc: http://ipc.localhost` を足す。`dangerousDisableAssetCspModification` で `style-src` に nonce を足させない (足すと `'unsafe-inline'` が効かず、Vue の style の束縛と写しの style が止まる)
- 守る仕組み: `test/src/client-tauri/config.spec.ts` が web 版の値と比べる
- 分かったこと: Tauri の CLI を通さずに画面をビルドすると web 版の meta が入り、IPC が postMessage に落ちて、生のバイト列の応答 (保管庫の鍵) が配列で届く。Linux の確かめの README に `TAURI_ENV_PLATFORM` を書いた

## Risks / Trade-offs

- 同じ画面のウィンドウで別のデータのフォルダを開き直すと、前のフォルダの写しの UI プラグインがページの登録に残る (読み直せば消える)
- 本体が用意を終えず外枠が出ないときに、写しを読まずに開き直す口はプラグインの画面にしか無い
- 写しを読むたびに中身を base64 で運ぶ (音楽の ui.js で 660 KB)

## 確かめたこと

- Linux の Tauri (WebKitGTK、tauri-driver、`plugins.mjs`): 本体のウィンドウと QuickJS (`NOMIE_ENGINE_HOST=1`) の両方で、取り込み・使うワークスペースに選んで始め直す・写しの画面で 3 曲を取り込む・評価が始め直しても残る・写しを読まずに開き直す・`plugins.db` に名前が平文で無い・閉じた後に `-wal` が残らない
- 前からの台本 (`full`・`close`・`two`・`passphrase`・`default`) が通る
- 確かめていない: Windows の WebView2 と Android の実機 (blob: の module、CSP、音の再生)
