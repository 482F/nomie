# Review

## 結論

直してから進める。Windows の前提を確かめる tasks の 1.3 は、試作をユーザーの環境に届ける手段 (bundle か pnote への push と workflow) が無く、このままでは実行できない。また、署名の鍵の案 (b) を選ぶと鍵を取り出せなくなること、(a)(b) では Claude の環境でビルドした APK を端末の更新に使えないことが書かれていない。この 2 点を直してから、ユーザーに判断 (識別子・鍵・ビルドの場所) を求める。

## 指摘

### 署名の鍵の案 (b) は鍵を取り出せず、案 (a)(b) では Claude の環境の APK を更新に使えないことが書かれていない

- 根拠: design.md:71-75 (「ユーザーが判断する点」の 4)。(b) は鍵を GitHub Actions の secret に置くが、secret は書き込みだけで読み出せない (GitHub の仕様の記憶)。
  backlog.md:593-595 には、nomie を pnote から公開リポジトリ (482f/nomie の想定) に移す予定がある。secret にしか鍵が無いと、新しいリポジトリへ鍵を移せない。
  (b) で、鍵を誰がどこで作るか (Claude の環境で作って secret に入れるなら、一時的に (c) と同じ所に鍵がある) も書かれていない。
  また、proposal.md:27 は「Android の APK は Claude の環境でもビルドでき」と書くが、(a)(b) では Claude の環境に鍵が無い。
  そこでビルドした release の APK は鍵が違い、debug の APK は `debugApplicationIdSuffix = ".debug"` (試作の `tauri.conf.json`) で別のアプリになる。どちらも、使っているアプリの上書きには使えない
- 確かさ: 公開リポジトリへの移行の予定と、debug の識別子の接尾辞は確かめた。secret を読み出せないことは推測 (GitHub の仕様の記憶)
- 放置した場合: ユーザーは (b) を選んだ後、リポジトリを移すときに鍵を失い、アンインストール (その端末にしか無い operation の消失) が要る。
  Claude が変更のたびに APK を作って渡せると思って (a)(b) を選ぶと、実際は更新のたびに Actions かユーザーの PC でのビルドが要る。
  直し方: 各案に、鍵の控えの置き場所と、更新の APK を誰がビルドするかを書き足す

### tasks の 1.3 (Windows の試作) を実行する手段が tasks に無い

- 根拠: tasks.md:6。試作はリポジトリの外 (`/root/work/tauri-proto`) にあり、`tauri.conf.json` の `frontendDist` は `../../nomie.dev/nomie/client-web/dist` (この環境の配置に結びついた相対パス)。
  (a) ユーザーの PC でビルドするなら、試作と兄弟のリポジトリ (tsutil・pinipi・vueutil) をユーザーの PC に届けるタスクが要る。
  (b) Actions なら、workflow と試作を pnote のブランチにコミットして push する必要がある (design.md:79)。しかし workflow を作るタスクも、push のタスクも無い。push はユーザーの了承が要る外向きの操作でもある。
  (c) cargo-xwin はライセンスへの同意が要り、通るかが未確認
- 確かさ: 確かめた (tasks と試作の設定の突き合わせ)
- 放置した場合: 1.3 は実行できず、Windows で動くかを初めて確かめるのが 5.2 になる。そのときは識別子を固定し、パッケージを作り終えた後で、Decision 2 の「止めて報告する」の費用がいちばん大きい。
  直し方: 選んだ場所ごとに、試作を届ける手段 (bundle を渡す、または workflow を足して push する) を 1.3 の前にタスクとして置く

### 識別子の書き方の制約 (Android のパッケージ名) が「ユーザーが判断する点」の 1 に無い

- 根拠: Tauri 2.13.1 の `config.schema.json` の `identifier` の説明は、英数字・`-`・`.` を許すとだけ書く。Android のパッケージ名は、各区切りが英字で始まり、`-` を含められない (Android の文書の記憶)。
  design.md:62 は「<持っているドメインの逆順>.nomie」を勧め、ユーザーのパッケージの名前には `482f` (数字で始まる) が使われている (`@482f-utils/vue`、backlog.md:595)
- 確かさ: 推測 (Android の制約は記憶。Tauri が `-` や数字で始まる区切りを Android 向けに変換するかは確かめていない。ユーザーがどのドメインを使うかも分からない)
- 放置した場合: ユーザーが `xxx.482f.nomie` のような識別子を選ぶと、Android の初期化かビルドで失敗するか、Tauri が書き換えて Windows と Android で別の値になりうる。
  直し方: 1 に「各区切りは英字で始まり、`-` を使わない」と添える

### 固定のテストは、保存場所 (origin・データの場所) を決める設定の一部しか見ない

- 根拠: design.md:145 と tasks.md:21 は、`identifier`・`useHttpsScheme`・`applicationId`・`namespace` を確かめる。
  Tauri 2.13.1 の `config.schema.json` では、`app.androidTauriProtocolHostname` (設定すると Android の origin が `https://<値>` に変わり、前の IndexedDB などが見えなくなる、と説明にある)、
  ウィンドウの `dataDirectory` (Windows の webview のデータの場所)、`app.appDirectoriesOverride` も、データの見える場所を変える。
  また、雛形の `build.gradle.kts` は平文の許可を `defaultConfig` の `manifestPlaceholders` に書き、release のブロックには書かない (Tauri の CLI の雛形の文字列で確かめた)。
  spec の「release の `usesCleartextTraffic` は true」を文字列で調べるテストは、継承を解かないと実際の値と食い違いうる (実際の値は 2.3 の `aapt` だけが見て、`check` には入らない)
- 確かさ: 設定の項目と説明は確かめた。テストがどう書かれるかは推測
- 放置した場合: 識別子と scheme を守っても、別の設定を足すと保存場所が移り、テストは落ちない。
  直し方: 固定のテストで、これらの項目が無いことも確かめる

### Windows の単一のインスタンス: 「前のウィンドウを前に出す」はプラグインの既定ではなく、開発用の起動も吸い込まれる

- 根拠: Tauri の CLI が `tauri add single-instance` で書く雛形は `init(|app, args, cwd| {})` (CLI のバイナリの文字列で確かめた)。空のコールバックではウィンドウを前に出さない。
  Decision 7 (design.md:175) は「`tauri::Builder` にプラグインを足すだけ」と書き、spec の「2 回目の起動」は前に出すことを求める。
  また、Decision 9 の Windows の `tauri dev` は、release と同じ識別子で動く
- 確かさ: 雛形は確かめた。プラグインがインスタンスを識別子で区別し、インストール済みのアプリが動いている間は `tauri dev` の起動がそちらに渡されて終わる、は推測
- 放置した場合: 実装で前に出す処理が抜けても、5.2 (実機) まで気づかない。開発中に、インストール済みのアプリを閉じ忘れると `tauri dev` が開かない

## ユーザーが判断すべきなのに、design に載っていない点

- 署名の鍵の控えをどこに置くか。案 (a)(b) では、Android の更新の APK を毎回 Actions かユーザーの PC でビルドすること (Claude の環境の APK は上書きに使えない)
- Windows の試作を確かめる場所に届ける手段。Actions なら、pnote の nomie のブランチに workflow と試作を push すること (外向きの操作)、push のたびにビルドの分数を使うこと
- `productName` (Windows のインストール先・スタートメニュー・レジストリのキーと、MSI の upgrade code の既定の元。Tauri の schema の説明による)。
  後で変えると、Windows では別の製品として 2 つ入りうる (データは識別子の場所なので消えない見込み)
- (推測) Android の開発者の確認 (Google が 2026 年から国ごとに始めた、認証済みの端末で APK を入れるのに開発者の登録を求める仕組み) で、パッケージ名と署名の証明書を登録することになると、識別子と鍵の判断に重なる。日本での開始時期と、adb や個人向けの例外は確かめていない

## 確かめられなかったこと

- 実機 (Android の端末、Windows の PC) での動作すべて (design の 8 のとおり、tasks の 1 で確かめる前提)
- GitHub Actions の無料の枠と単価 (design.md:78 の数字)、pnote が private か public か (public なら標準の runner は無料)、`workflow_dispatch` が既定のブランチの workflow に限られるか
- Tauri が識別子の `-` や数字で始まる区切りを Android 向けにどう扱うか
- Android の Auto Backup と端末間の移行に `app_webview` が含まれるか、`dataExtractionRules` で外れるか
- 確かめたこと (参考): 試作の `src-tauri/Cargo.lock` (387 の crate) に `osv-scanner scan source --lockfile=...` を掛けると「No issues found」。
  `client-web/dist` を COOP/COEP なしの `http://localhost` (python の静的なサーバ) で配って headless の Chromium で開くと、`crossOriginIsolated` false・`isSecureContext` true で、ワークスペースの一覧 (空) が出た (design.md:88 の記述を再現)。
  試作の APK (`/mnt/project-files/nomie-tauri/nomie-proto-arm64.apk`) は `aapt dump xmltree` で `package="local.nomie.proto"`、`usesCleartextTraffic` true、`allowBackup` と `dataExtractionRules` は無し (試作では外していない。使い捨てなので害は無い見込み)
