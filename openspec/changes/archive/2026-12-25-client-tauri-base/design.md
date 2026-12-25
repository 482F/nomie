# Design

## ユーザーが判断する点

2026-12-22 にユーザーが決めたこと: 1 は `net.f482.nomie` (`net.482f.nomie` は Tauri の CLI が数字で始まる区切りとして拒んだ。持っていないドメインでよいかを確かめたうえで選んだ)、`productName` は `nomie`。
4 は (b) (GitHub Actions の secret。控えはユーザーの PC)。5 は (a) (ユーザーの PC。試作は bundle で渡す)。
Actions は、ユーザーが用意する nomie 用のリポジトリで動かす。pnote では Actions を動かさず、workflow も置かない。
2・3・6・7 は伝えたが、返事は無い (どれも戻せるか、勧める案のまま進めた)。

1. **アプリの識別子** (戻せない)。Android のパッケージ名になり、Windows と Android で webview の保存場所 (= nomie の登録とワークスペース DB の置き場所) を決める。
   変えると別のアプリとして扱われ、前の識別子のデータは新しいアプリから見えない (その端末にしか無い operation は、前のアプリを開いて同期しない限り失う)。
   逆ドメインの形で、ユーザーが持つドメインを使うのが慣例 (例: `<持っているドメインの逆順>.nomie`)。Android のパッケージ名にもなるので、`.` で区切った各部分は英字で始め、`-` を使わない (Android の文書の記憶。未確認)。試作は `local.nomie.proto` を使ったが、これは採らない。
   あわせて `productName` (Windows のインストール先・スタートメニューの名前と、インストーラの upgrade code の元) も決める。後で変えると Windows で別の製品として 2 つ入りうる (データは識別子の場所なので消えない見込み)。
   scheme (`http://tauri.localhost`。`useHttpsScheme: false`) も同じく保存場所を決めて戻せないが、中継サーバに `ws://` でつなぐ限り https の scheme は mixed content で通信を止めるので、http に決まる
2. **Tauri 版も、当面はデータが消えうる** (前の判断の前提を覆す)。2026-12-14 に web 版の弱点 (保存領域が消されると、その端末にしか無い operation を失う) を受け入れたとき、
   backlog [4] には「Tauri 版はファイルなので起きない」と書いた。この change はデータを webview の OPFS に置くので、Tauri 版も、アンインストール・アプリのデータの消去で消える
   (webview が容量の不足で消すかは確かめていない)。端末 DB のパスワードも平文のまま (Android はアプリごとの領域で、ほかのアプリからは読めない。Windows は Chrome のプロファイルと同じくユーザーの AppData の下で、web 版と守りは変わらない)。
   ファイル (webview の外) と sqlcipher は次の change 以降で、そのときはその端末のデータを移す道具が無いので、ほかの端末から取り寄せ直す
3. **Android のバックアップと機種変更の移行から外す** (戻せる。外さないと戻せない形で害が出る)。端末固有の保存先は他の端末に複製しない (architecture.md の「端末固有の情報をワークスペース DB に持たない」。
   複製すると actorId が重なり seq が食い違う)。Android の既定ではアプリのデータがクラウドのバックアップと機種変更の移行に入りうる (webview のデータが入るかは未確認)。
   外すと、機種変更や入れ直しでデータは移らず、ほかの端末から取り寄せ直す。平文のパスワードがクラウドに載ることも防ぐ (Decision 8)
4. **Android の署名の鍵をどこで持つか** (戻せない)。Android は同じ鍵で署名した APK でしか上書きのインストールを許さず、鍵を替えるとアンインストール (データの消去) が要る。案:
   (a) ユーザーの PC で鍵を作って保管し、release のビルドと署名もそこで行う (ユーザーの PC に Rust・Android SDK・NDK・Java を入れ、更新のたびにユーザーがビルドする)。
   (b) 鍵をユーザーの PC で作って控えを持ち、GitHub Actions の secret にも入れ、Actions でビルドして署名する (5 で Actions を選ぶなら、Windows と同じ場所にまとまる。Linux の runner は Windows より安い)。
   secret は書き込みだけで読み出せない (GitHub の仕様の記憶) ので、控えが無いと、nomie を公開リポジトリに移すとき (backlog の「公開リポジトリへの切り替え」) に鍵を移せない。
   (c) 鍵を Claude の共有フォルダ (`/mnt/project-files`。コンテナを作り直しても残り、このプロジェクトのセッションだけが読める) に置き、Claude がビルドして署名する (鍵とパスワードが同じ場所にあり、漏れると誰でも上書きの APK を作れる)。
   (a)(b) では Claude の環境に鍵が無いので、Claude がビルドした APK は使っているアプリの上書きに使えない (debug の APK は識別子に `.debug` が付く別のアプリになる)。更新の APK は毎回 (a) ならユーザーの PC、(b) なら Actions でビルドする。
   勧める案: 5 で Actions を選ぶなら (b)、自分の PC を選ぶなら (a)。決まるまでの試作は使い捨ての鍵で、決まったら一度アンインストールして入れ直す (試作で作ったデータは捨てる)。
   参考 (推測): Google が国ごとに始めている Android の開発者の確認 (登録した開発者の APK だけを認証済みの端末に入れられる仕組み) が日本で始まると、パッケージ名と署名の証明書の登録が要りうる。開始時期と個人向けの例外は確かめていない。
   あわせて、versionCode (今は `tauri.conf.json` の `version` から作られる) を下げないこと。下げると上書きのインストールができない (守る仕組みは無い)
5. **Windows のビルドと確認をする場所** (戻せる)。Claude の環境では Windows の実行はできない。案: (a) ユーザーの Windows の PC で `pnpm tauri build` する。
   (b) GitHub Actions の Windows の runner でビルドし、成果物を落として試す (GitHub Free の枠は月 12 ドル分で、Windows 2 コアは 1 分 0.010 ドル。1 回 10〜20 分と見積もった。未計測)。
   pnote の nomie のブランチに workflow を置き、兄弟の tsutil・pinipi・vueutil を pnote の各ブランチから取る。手での起動 (`workflow_dispatch`) は既定のブランチにある workflow でしか使えない見込み (未確認) なので、push を契機にする。
   試作を確かめるにも、workflow と試作を pnote に push することになる (push のたびにビルドの分数を使う)。(a) なら、試作と兄弟のリポジトリを bundle にして渡す
   (c) Claude の環境で、Tauri の実験的な手順 (cargo-xwin) で Windows のインストーラを作る (Microsoft の SDK のライセンスへの同意が要る。実験的なので通るかは未確認)
6. **Android の release で平文の通信を許す** (戻せる)。LAN の中継サーバに `ws://` でつなぐため。代わりに、アプリはどの宛先にも平文で送れる
   (送るのは nomie のコードだけで、中継サーバとの通信の中身は pinipi が暗号化している)。中継サーバを VPS に移して TLS にしたら外す
7. **この change で確かめる範囲**: 1 つのウィンドウで、本体を web 版と同じくページの Worker に置く形だけを確かめる。architecture.md の前提 (複数のウィンドウのために、本体を隠したウィンドウか別のプロセスに置き、ウィンドウの間をつなぐ) は未確認のまま残る。
   次の change で「別のプロセス」か「Rust の側の sqlite」を選ぶと、データは webview の外に移り、この change で OPFS に置いたデータは取り寄せ直しになる
8. **確かめていない前提**: WebView2 (Windows) と Android System WebView の上で、web 版と同じ仕組み (module の Worker、入れ子の Worker、Tauri が配る資源を Worker の中から読むこと、opfs-sahpool、Web Locks の `steal`、`navigator.storage.persist()`) が動くこと。
   Windows の `http://tauri.localhost` から `ws://<LAN の IP>` につなげること (Chromium の Local Network Access)。どちらも Chromium 系なので動く見込みだが、端末の WebView の版による。
   試作で、Android と Windows の両方で一覧が出て、起動し直しても残ることを先に確かめる (tasks の 1)。
   参考: PC の Chromium で、client-web のビルドを COOP/COEP なしの `http://localhost` から開き、cross-origin isolation が無くても一覧が出ることを確かめた (2026-12-22、design の点検で)
   2026-12-25 に確かめたこと: WebView2 (ユーザーの Windows の PC) と Android System WebView (エミュレーター、API 36。debug の APK) で、module の Worker、opfs-sahpool、FTS5 の trigram が動き、
   一覧が出て、ワークスペースを作って投稿でき、web 版の端末と行き来し、起動し直しても残る (Windows は 2 回目の起動も)。`client-web/scripts/native-check.ts` で確かめた。
   入れ子の Worker は、そのままでは動かなかった (Decision 2)。実機の Android、LAN の IP の中継サーバ、Web Locks の `steal` (Android の Activity の作り直し) は確かめていない

## Context

- client-web は、ページ (`main.ts`・`terminal.ts`) が専用の Worker (`host.ts`) を作り、MessageChannel でつなぐ。本体の Worker は、tsutil が作る DB ごとの Worker で sqlite-wasm を動かし、
  保存先は OPFS の opfs-sahpool (SharedArrayBuffer も cross-origin isolation も要らない)。URL は hash (`createWebHashHistory`)。web 版は 1 つのタブだけが使う (Web Locks の `steal`)
- architecture.md の「画面と本体を分ける」は、Tauri 版のウィンドウを複数開けることを必須とし (2026-12-03)、本体の置き場所 (隠したウィンドウか別のプロセス) を client-tauri で決めるとしている
- Tauri 2 は、Windows と Android で画面を `http://<scheme>.localhost` から配る (`useHttpsScheme` の既定は false)。Tauri の文書によると、この設定を版の間で変えると IndexedDB・cookie・localStorage の保存場所が移り、
  アプリがそれらを読めなくなる。Chromium は `*.localhost` を secure context として扱う
- 試作 (2026-12-22、`/root/work/tauri-proto`。コミットしていない): `@tauri-apps/cli` 2.13.1、`tauri` 2.13.1、Android SDK (platforms android-36、build-tools 36.1.0、NDK 30.0.16248370)、Rust 1.97。
  `tauri android init` と `tauri android build --apk --target aarch64` が通った。雛形の Android の設定は、debug で平文を許し release で許さない (`usesCleartextTraffic`)。
  nix の node から Tauri の CLI を動かすと、CLI の native binding が `liblzma.so.5` を見つけられずに落ちた (nix の xz の lib を `LD_LIBRARY_PATH` に足して回避)

## Goals / Non-Goals

**Goals:**

- client-web の画面と本体を、変えずに Windows と Android のアプリとして動かす
- 「Tauri の webview の中で、1 つのウィンドウで web 版の本体が動く」ことを実機で確かめる (複数のウィンドウの前提は確かめない。「ユーザーが判断する点」の 7)
- ビルドの手順を、Claude の環境とユーザーの環境の両方で再現できるようにする

**Non-Goals:**

- 複数のウィンドウと、そのための本体の置き場所 (次の change。architecture.md の必須の要件はそこで満たす)
- sqlcipher、DB をファイル (webview の外) に置くこと、パスワードの暗号化
- iOS・macOS・Linux のアプリ
- ストアでの配布、自動更新
- スマホ向けの画面の作り (レイアウトはユーザーが後で触る)
- CSP の設定 (Decision 6)

## Decisions

### Decision 1: client-tauri は client-web のビルドしたものを読む (戻せる)

`client-tauri/src-tauri/tauri.conf.json` の `frontendDist` を `../../client-web/dist`、`beforeBuildCommand` を client-web の build にする。client-tauri は JavaScript のコードを持たない。

- 理由: 今は Tauri だけの処理が無い。client-tauri に入口を作ると、client-web の `main.ts` と `terminal.ts` を写すことになる (同じ定義を 2 か所に書かない)
- 別案: client-tauri に Vite の入口を置き、client-web の module を import する。Tauri だけの実装 (sqlcipher の保存先、D&D) を渡すときに要る。そのときに作る
- 撤回で変わる範囲: client-tauri の設定だけ

### Decision 2: データは webview の OPFS に置く (データの置き場所は戻せる。前提に乗る)

本体の Worker と保存先は web 版のまま (opfs-sahpool で、端末 DB は `/nomie/terminal`、ワークスペース DB は `/nomie/workspaces/<actorId>`)。

- 前提: WebView2 と Android System WebView で opfs-sahpool と入れ子の Worker が動くこと。
  2026-12-25 に確かめた結果: opfs-sahpool は動く。入れ子の Worker は、Worker の中から `http://tauri.localhost` の URL で Worker を作ると、script の読み込みが Tauri の配り方を通らずに失敗した
  (同じ URL の fetch と、blob: の Worker からの import は通る)。この change を止めずに、tsutil の `openSqliteWasm` が DB の Worker を、入口の URL を import するだけの blob: の入口で作るように直した
  (tsutil の change `sqlite-wasm-blob-entry`。2026-12-25 にユーザーが「Rust の側の sqlite に移す」案でなく、こちらを選んだ)。その前提として、client-web の Worker を ES module で出力する (`vite.config.ts` の `worker.format: 'es'`。
  既定の iife は、出力の中の資源の URL を blob: の入口を基にして作るので壊れる)
- 考え直す条件: どちらかで動かないと分かったとき (そのときは本体を Rust の側の sqlite に置く案に進み、境の通り道を Tauri の IPC にする。この change は止めて報告する)。
  sqlcipher を入れると決めたとき
- 撤回で変わる範囲: 保存先の口の実装 (`host.ts` の保存先) と、その端末のデータ (移すか取り寄せ直す)。operation と通信の形式は変わらない
- 守る仕組み: ネイティブのアプリの確認のスクリプト (`client-web/scripts/native-check.ts`。`check` に入らず、Windows か Android の SDK のある環境で手で走らせる)。
  blob: の入口が bundler に見落とされる壊れ方は、tsutil のブラウザの検査 (入口が `worker_file` の印付きの URL を import する) と、`browser-check.ts` の「ビルドした画面」でも分かる

### Decision 3: 識別子と scheme を固定する (戻せない)

識別子はユーザーが決める (「ユーザーが判断する点」の 1)。`useHttpsScheme` は既定の false のまま、明示して書く。

- 前提: Tauri の文書のとおり、scheme を変えると保存場所が移る。識別子が webview の保存場所を決めることは、Android ではアプリの領域がパッケージ名ごとであることから確か。Windows は Tauri の既定の data directory が識別子の名前になる (文書による。実機で未確認)
- 考え直す条件: なし (変えるならデータを移す手順と一緒に決める)
- 撤回で変わる範囲: 各端末の登録とワークスペース DB (取り寄せ直す)
- 守る仕組み: 固定のテスト。test に、`tauri.conf.json` の `identifier` と `useHttpsScheme: false`、`gen/android/app/build.gradle.kts` の `applicationId` と `namespace` が同じ値であることを確かめるテストを置く。
  保存場所を変えるほかの設定 (`app.androidTauriProtocolHostname`、ウィンドウの `dataDirectory`、`app.appDirectoriesOverride`。Tauri 2.13.1 の schema の説明による) が無いことも確かめる
  (Android のパッケージ名は build.gradle.kts から来て、Kotlin のパスにも入る。変えるときはテストを手で直すことになるので、気づかずに変わらない)

### Decision 4: 1 つのウィンドウだけを開く (戻せる)

web 版と同じく、本体はページが作る Worker に置き、ウィンドウは 1 つだけ。Windows では `tauri-plugin-single-instance` を入れ、2 回目の起動は前のウィンドウを前に出して終わる。
Android の Activity が作り直されたとき (戻るキーで閉じてから開き直す) は、新しいページの本体が web 版のタブの引き継ぎ (`nomie:host` のロックの `steal`) で引き継ぐ。前のページは破棄されている見込み (未確認)。

- 守る仕組み: Windows はプラグイン (実機で確かめる。tasks の 5)。Android は web 版の引き継ぎ (web-host の要件)

- 理由: 複数のウィンドウは本体の置き場所を変える大きな判断で、前提 (Decision 2) を確かめてから決める
- 撤回で変わる範囲: 次の change で、本体の置き場所と通り道を変える。architecture.md の境 (JSON の値、MessagePort の形) はそのための形なので、画面の側は変えない見込み

### Decision 5: Android の release でも平文の通信を許す (戻せる)

`gen/android/app/build.gradle.kts` の `usesCleartextTraffic` を、release でも true にする。

- 理由: 中継サーバは当面 LAN の中の 1 台で、`ws://` でつなぐ (backlog [4] の「中継サーバの配置」)
- 別案: network security config で LAN の IP だけを許す。IP は 1 つずつしか書けないので、中継サーバの IP が変わるたびにビルドし直すことになる
- 考え直す条件: 中継サーバを TLS にしたとき

### Decision 6: CSP は設定しない (戻せる)

`app.security.csp` は雛形のまま null。

- 理由: 画面はアプリに同梱したものだけで、外のページを読まない。プラグインは信頼するコード (architecture.md)。CSP を足すと、wasm と Worker と `ws:` の許可を両方の webview で確かめる作業が要る
- 考え直す条件: 描画用プラグインを外から読み込むとき (backlog の「client-web」)

### Decision 7: Rust の側は Tauri の既定のまま (戻せる)

`lib.rs` は `tauri::Builder` に Windows の単一のインスタンスのプラグイン (Decision 4) だけを足し、2 回目の起動のコールバックで前のウィンドウを前に出す (プラグインの雛形のコールバックは空で、何もしない)。コマンドは足さない。画面は Tauri の API を呼ばないので、capability を置かない (IPC の命令を何も許さない)。

### Decision 8: Android のバックアップと機種変更の移行から外す (戻せる)

`AndroidManifest.xml` の `application` に `android:allowBackup="false"` と、クラウドのバックアップと端末間の移行の両方からすべてを外す `android:dataExtractionRules` を書く
(targetSdk 31 以上では `allowBackup="false"` だけでは端末間の移行を止められない。Android の文書の記憶。未確認)。

- 理由: 端末固有の保存先を複製しない (architecture.md)。平文のパスワードをクラウドに載せない
- 守る仕組み: 固定のテスト (Decision 3 と同じテストで manifest と規則のファイルを確かめる)。実際に外れるかは確かめない (Android のバックアップの検査は adb が要る)

### Decision 9: Android は開発用の dev サーバをつながない (戻せる)

`tauri android dev` は、画面を開発機の LAN の IP の http から読むので secure context でなく、OPFS が使えない (web 版の LAN の IP と同じ理由。実機で未確認)。
Android は build したものを入れて確かめる。Windows の `tauri dev` は `localhost:35942` (client-web の dev サーバ) を読むので使える。

### Decision 10: Rust と Android SDK は既定の nix の devShell に入れない (戻せる)

- 理由: Android SDK は nixpkgs で unfree で、ライセンスへの同意と数 GB の取得が要る。今の devShell (node・pnpm など) を使う作業すべてにそれを負わせない
- 手順は readme に書く (rustup のターゲット、SDK・NDK の版、環境変数)。Claude の環境で使った版を記録する
- 2026-12-25 に、Android のビルドとエミュレーターでの確認のための別の devShell (`nix develop .#android`。SDK・NDK・JDK 21・Android のターゲットの Rust・エミュレーターのイメージ) を足した。既定の devShell は変えていない

## Risks / Trade-offs

- [端末の WebView が古い] → Android System WebView は Play で更新される。minSdk 24 (雛形の既定) のまま。動かない端末が出たら、その版を記録する
- [アンインストールでデータが消える] → 同期していない operation を失う。署名の鍵を保つ (「ユーザーが判断する点」の 2)
- [OPFS の容量の扱い] → webview の保存領域が容量の不足で消されるかは確かめていない。`navigator.storage.persist()` はページが今も求める
- [Tauri の CLI が nix の node で落ちる] → readme に回避を書く
- [Windows の `tauri dev` が、インストール済みのアプリに吸い込まれる] → 単一のインスタンスは識別子で区別する見込み (未確認) なので、インストール済みのアプリを閉じてから `tauri dev` する。readme に書く
- [ワークスペースを開くときに FTS5 の trigram が要る] → 本文の検索の change は FTS5 の trigram の索引を作るので、SQLite がそれを持たないとワークスペースを開けない。
  この change は web 版と同じ sqlite-wasm を使うので、web 版で使えれば Tauri 版でも使える。後で sqlite を Rust の側 (sqlcipher など) に移すときは、そのビルドに FTS5 と trigram の tokenizer (SQLite 3.34 以上) があることを確かめる
- [Rust の crate と Gradle の依存が、依存の検査の外にある] → 試作の `Cargo.lock` は 387 の crate。`scan:deps` を `src-tauri/Cargo.lock` にも掛ける (osv-scanner は Cargo.lock を読める。2026-12-22 の Cargo.lock は 412 の crate で、`MAL-` は無く、Linux でだけ使う zbus_names・zvariant・zvariant_derive に既知の脆弱性が 3 件)。
  Rust の crate には 7 日の待ちが無く、Gradle の依存 (androidx など) と `gradle-wrapper.jar` は lockfile が無いので検査できない (守る仕組みは無い)
- [Windows を確かめられない] → 「ユーザーが判断する点」の 5 で決める場所で、tasks の 1 で試作を確かめる

## Migration Plan

なし (新しいアプリ。web 版のデータは引き継がない。web 版の登録はブラウザの OPFS に残る)

## Open Questions

- いちばん自信の無い点: Android の実機の WebView で、opfs-sahpool と入れ子の Worker が動くか (Decision 2)。
  2026-12-25: エミュレーターの System WebView では、blob: の入口の直しで動いた。実機は確かめていない (ユーザーが後回しにした。backlog の「client-tauri」)
- Linux: Non-Goals だが、2026-12-23 に Claude の環境で Tauri を動かすために Linux 版を試し、WebKitGTK の OPFS と Storage API を `lib.rs` で入れるコードを足した。
  WebKitGTK 2.50 では `createSyncAccessHandle` が `NotSupportedError` で、opfs-sahpool が使えず保存できない。コードは残し、確かめ方は後回し (backlog の「client-tauri」)
